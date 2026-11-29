import { X509Certificate } from 'node:crypto';

import { describe, expect, it } from '@effect/vitest';
import { Effect, Redacted, Schema } from 'effect';
import { parse as parsePlist } from 'plist';

import { testConfig } from '../test/fixtures.ts';
import { appHost, forwarded, service, serviceWith } from '../test/service.ts';
import { faviconLink } from './brand.ts';

const authHost = 'wt-auth.example.test';
const fingerprint =
  '1E:BE:05:5D:4D:23:22:57:BD:DE:7B:19:C3:2D:56:51:C4:8C:31:2D:EF:DD:B2:5A:40:BA:C7:EB:39:EA:D5:24';
const caRoutes = ['/ca', '/ca.crt', '/ca.mobileconfig'] as const;
const keyBody = 'TESTKEYMATERIALthatMustNeverBeServed';
const everyPlatform = ['macos', 'ios', 'android', 'windows', 'linux', 'firefox'];

const userAgents = {
  android:
    'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36',
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  linuxFirefox: 'Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0',
  macSafari:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
  windowsEdge:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 Edg/130.0',
};

const sectionOrder = (html: string) => html.match(/(?<=<section id=")\w+/gu) ?? [];
const byName = (left: string, right: string) => left.localeCompare(right);

const ProfilePayload = Schema.Struct({
  PayloadContent: Schema.instanceOf(Uint8Array),
  PayloadType: Schema.String,
  PayloadUUID: Schema.String,
});
const Profile = Schema.Struct({
  PayloadContent: Schema.Tuple([ProfilePayload]),
  PayloadDescription: Schema.String,
  PayloadType: Schema.String,
  PayloadUUID: Schema.String,
});

describe('the certificate page', () => {
  it.effect('shows the fingerprint and the permitted names, publicly and briefly cached', () =>
    Effect.gen(function* page() {
      const { send } = yield* service;
      const reply = yield* send(authHost, '/ca');
      expect(reply).toMatchObject({
        headers: {
          'cache-control': 'public, max-age=300',
          'content-type': 'text/html; charset=utf-8',
        },
        status: 200,
      });
      expect(reply.headers['set-cookie']).toBeUndefined();
      for (const text of [
        `<code>${fingerprint}</code>`,
        '<dt>Permitted names</dt><dd><code>dev.example.test</code>, <code>other.example.test</code></dd><dd>This root can only vouch for names under these domains.',
        'href="/ca.crt"',
        'sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain wt-tunnel-ca-dev.example.test.crt',
      ]) {
        expect(reply.body).toContain(text);
      }
      expect(reply.body).not.toMatch(/<(?:script|img)\b|src=|https?:\/\//u);
      expect(reply.body?.match(/<link\b[^>]*>/gu)).toStrictEqual([faviconLink]);
      expect(faviconLink).toContain('href="data:image/svg+xml,');
    }).pipe(Effect.scoped),
  );

  it.effect('puts the visitor platform first and still shows every platform', () =>
    Effect.gen(function* ordering() {
      const { send } = yield* service;
      const cases = [
        [userAgents.iphone, ['ios']],
        [userAgents.android, ['android']],
        [userAgents.windowsEdge, ['windows']],
        [userAgents.macSafari, ['macos']],
        [userAgents.linuxFirefox, ['linux', 'firefox']],
        ['curl/8.0', everyPlatform],
      ] as const;
      for (const [userAgent, first] of cases) {
        const { body } = yield* send(authHost, '/ca', { headers: { 'user-agent': userAgent } });
        const order = sectionOrder(body);
        expect(order.slice(0, first.length)).toStrictEqual(first);
        expect(order.toSorted(byName)).toStrictEqual(everyPlatform.toSorted(byName));
      }
    }).pipe(Effect.scoped),
  );
});

describe('the certificate downloads', () => {
  it.effect('serves the configured root as a download', () =>
    Effect.gen(function* crt() {
      const { send } = yield* service;
      const reply = yield* send(authHost, '/ca.crt');
      expect(reply).toMatchObject({
        body: testConfig.ca.cert,
        headers: {
          'content-disposition': 'attachment; filename="wt-tunnel-ca-dev.example.test.crt"',
          'content-type': 'application/x-x509-ca-cert',
        },
        status: 200,
      });
    }).pipe(Effect.scoped),
  );

  it.effect('serves an Apple profile with the root DER and UUIDs fixed by the fingerprint', () =>
    Effect.gen(function* profile() {
      const { send } = yield* service;
      const reply = yield* send(authHost, '/ca.mobileconfig');
      expect(reply.headers).toMatchObject({
        'content-disposition': 'attachment; filename="wt-tunnel-ca-dev.example.test.mobileconfig"',
        'content-type': 'application/x-apple-aspen-config',
      });
      const parsed = yield* Schema.decodeUnknownEffect(Profile)(parsePlist(reply.body));
      const [root] = parsed.PayloadContent;
      expect(parsed.PayloadDescription).toContain('dev.example.test, other.example.test');
      expect(parsed).toMatchObject({
        PayloadType: 'Configuration',
        PayloadUUID: 'F16A29C2-1FA0-50FE-9E72-6B0DD05D29C1',
      });
      expect(root).toMatchObject({
        PayloadType: 'com.apple.security.root',
        PayloadUUID: 'BFC87B13-5224-58C3-B137-B614E4009430',
      });
      expect(Buffer.from(root.PayloadContent)).toStrictEqual(
        new X509Certificate(testConfig.ca.cert).raw,
      );
      expect((yield* send(authHost, '/ca.mobileconfig')).body).toBe(reply.body);
    }).pipe(Effect.scoped),
  );
});

describe('the certificate routes elsewhere', () => {
  it.effect('do not exist on dev hosts, where /ca is an ordinary signed-in path', () =>
    Effect.gen(function* devHosts() {
      const { send } = yield* service;
      for (const path of caRoutes) {
        const reply = yield* send(appHost, path);
        expect(reply.status).toBe(404);
        expect(reply.body).not.toContain('CERTIFICATE');
      }
      const verify = yield* send(
        appHost,
        '/_wt/verify',
        forwarded('GET', '/ca', { accept: 'text/html' }),
      );
      expect(verify.status).toBe(302);
      expect(verify.headers.location).toContain(
        `/login?rd=${encodeURIComponent(`https://${appHost}/ca`)}`,
      );
    }).pipe(Effect.scoped),
  );

  it.effect('never serve private key material, even when ca.cert carries a key', () =>
    Effect.gen(function* noKey() {
      const cert = `${testConfig.ca.cert}${Redacted.value(testConfig.ca.key)}`;
      const { send } = yield* serviceWith({ ...testConfig, ca: { ...testConfig.ca, cert } });
      for (const host of [authHost, appHost]) {
        for (const path of [...caRoutes, '/', '/logout', '/login', '/_wt/callback']) {
          const { body } = yield* send(host, path);
          expect(body).not.toContain('PRIVATE KEY');
          expect(body).not.toContain(keyBody);
        }
      }
      expect((yield* send(authHost, '/ca.crt')).body).toBe(testConfig.ca.cert);
    }).pipe(Effect.scoped),
  );
});

describe('sign-in host pages', () => {
  it.effect('link to the certificate page', () =>
    Effect.gen(function* footer() {
      const { send } = yield* service;
      const reply = yield* send(authHost, '/login?rd=https%3A%2F%2Fevil.com%2F');
      expect(reply.body).toContain('<a href="/ca">Trust this deployment\'s certificate</a>');
    }).pipe(Effect.scoped),
  );
});
