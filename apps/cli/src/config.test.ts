import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import { deployConfigJson, serverNames } from '../test/fixtures.ts';
import { blankComments, decodeDeployConfig, releaseImage, resolveDeployment } from './config.ts';
import { placeHosts } from './deployment.ts';

const decode = (config: unknown) => decodeDeployConfig(JSON.stringify(config), 'config.json');

describe('decoding wt-tunnel.deploy.json', () => {
  it.effect('fills the defaults the file leaves out', () =>
    Effect.gen(function* decodeValid() {
      const config = yield* decode(deployConfigJson);
      const deployment = resolveDeployment(config, serverNames, '1.2.3');
      expect(deployment).toMatchObject({
        authHost: 'auth.example.test',
        domains: ['dev.example.test'],
        fly: { app: 'wt-tunnel-test', memoryMb: 512, org: 'example', region: 'ams' },
        image: 'ghcr.io/tafrahq/wt-tunnel-server:1.2.3',
        stack: 'wt-tunnel-server',
        stage: 'prod',
      });
      expect(releaseImage('1.2.3')).toBe(deployment.image);
    }),
  );

  it.effect('keeps a pinned image, stack, stage and memory size', () =>
    Effect.gen(function* decodePinned() {
      const config = yield* decode({
        ...deployConfigJson,
        image: 'registry.example.test/server:abc',
        server: { ...deployConfigJson.server, memoryMb: 1024 },
        stack: 'tunnel',
        stage: 'staging',
      });
      expect(resolveDeployment(config, serverNames, '1.2.3')).toMatchObject({
        fly: { memoryMb: 1024 },
        image: 'registry.example.test/server:abc',
        stack: 'tunnel',
        stage: 'staging',
      });
    }),
  );

  it.effect('accepts Cloudflare and manual zones, and local or Cloudflare state', () =>
    Effect.gen(function* decodeZones() {
      const dns = [...deployConfigJson.dns, { provider: 'manual', zone: 'other.test' }];
      const local = yield* decode({
        ...deployConfigJson,
        dns,
        state: 'local',
      });
      expect(local.dns).toStrictEqual(dns);
      expect(local.state).toBe('local');
      const cloudflare = yield* decode(deployConfigJson);
      expect(cloudflare.state).toStrictEqual(deployConfigJson.state);
    }),
  );
});

describe('the server provider', () => {
  it.effect('is flyio, the only one for now', () =>
    Effect.gen(function* decodeProvider() {
      const server = { ...deployConfigJson.server, provider: 'aws' };
      const error = yield* Effect.flip(decode({ ...deployConfigJson, server }));
      expect(error.message).toContain('provider');
    }),
  );
});

describe('the sign-in host', () => {
  it.effect('is required, like the tunnel host', () =>
    Effect.gen(function* decodeWithoutAuthHost() {
      const { authHost: _absent, ...withoutAuthHost } = deployConfigJson;
      const error = yield* Effect.flip(decode(withoutAuthHost));
      expect(error.message).toContain('["authHost"]');
    }),
  );
});

describe('the Cloudflare state store name', () => {
  it.effect('is optional, and kept when given', () =>
    Effect.gen(function* decodeNamed() {
      const named = { ...deployConfigJson.state, name: 'wt-tunnel' };
      expect((yield* decode({ ...deployConfigJson, state: named })).state).toStrictEqual(named);
    }),
  );

  it.effect('must fit a Worker name after the alchemy-state-store- prefix', () =>
    Effect.gen(function* decodeBadNames() {
      for (const name of ['Wt_Tunnel', '-wt', 'a'.repeat(44)]) {
        const state = { ...deployConfigJson.state, name };
        const error = yield* Effect.flip(decode({ ...deployConfigJson, state }));
        expect(error.message).toContain('name');
      }
    }),
  );
});

describe('rejecting a bad wt-tunnel.deploy.json', () => {
  it.effect('names the missing or invalid field', () =>
    Effect.gen(function* decodeInvalid() {
      const { tunnelHost: _omitted, ...withoutTunnelHost } = deployConfigJson;
      const { server } = deployConfigJson;
      const cases: readonly (readonly [unknown, string])[] = [
        [withoutTunnelHost, 'tunnelHost'],
        [{ ...deployConfigJson, server: { ...server, region: undefined } }, 'region'],
        [{ ...deployConfigJson, tunnelHost: 'Not A Host' }, 'tunnelHost'],
        [{ ...deployConfigJson, serverDir: '' }, 'serverDir'],
        [{ ...deployConfigJson, state: 's3' }, 'state'],
        [{ ...deployConfigJson, state: 'cloudflare' }, 'state'],
        [{ ...deployConfigJson, dns: [] }, 'dns'],
        [{ ...deployConfigJson, dns: false }, 'dns'],
        [
          { ...deployConfigJson, dns: [{ provider: 'cloudflare', zone: 'example.test' }] },
          'zoneId',
        ],
        [{ ...deployConfigJson, dns: [{ provider: 'route53', zone: 'example.test' }] }, 'provider'],
      ];
      for (const [config, field] of cases) {
        const error = yield* Effect.flip(decode(config));
        expect(error.message).toContain('config.json is not a valid config');
        expect(error.message).toContain(field);
      }
    }),
  );

  it.effect('reports every problem at once', () =>
    Effect.gen(function* decodeSeveral() {
      const { server: _server, tunnelHost: _tunnel, ...withoutBoth } = deployConfigJson;
      const error = yield* Effect.flip(decode(withoutBoth));
      expect(error.message).toContain('["server"]');
      expect(error.message).toContain('["tunnelHost"]');
    }),
  );

  it.effect('allows comments, but not inside strings', () =>
    Effect.gen(function* decodeCommented() {
      const text = `// header\n{\n  /* block */ "image": "https://example.test/a//b", // trailing\n  "count": 1\n}`;
      expect(JSON.parse(blankComments(text))).toStrictEqual({
        count: 1,
        image: 'https://example.test/a//b',
      });
      const commented = `// A comment\n${JSON.stringify(deployConfigJson, undefined, 2)}`;
      const config = yield* decodeDeployConfig(commented, 'config.json');
      expect(config.server.app).toBe('wt-tunnel-test');
    }),
  );
});

describe('the dns zones', () => {
  it.effect('rejects a zone listed twice, whatever its provider', () =>
    Effect.gen(function* rejectDuplicate() {
      const error = yield* Effect.flip(
        decode({
          ...deployConfigJson,
          dns: [...deployConfigJson.dns, { provider: 'manual', zone: 'example.test' }],
        }),
      );
      expect(error.message).toContain('dns lists the zone example.test more than once');
    }),
  );

  it.effect('puts each record in the most specific zone it sits in', () =>
    Effect.gen(function* mostSpecific() {
      const config = yield* decode({
        ...deployConfigJson,
        dns: [...deployConfigJson.dns, { provider: 'manual', zone: 'dev.example.test' }],
      });
      const zones = placeHosts(resolveDeployment(config, serverNames, '1.2.3')).placed.map(
        (host) => [host.name, host.zone.zone],
      );
      expect(zones).toStrictEqual([
        ['*.dev.example.test', 'dev.example.test'],
        ['tunnel.example.test', 'example.test'],
        ['auth.example.test', 'example.test'],
      ]);
      const apex = yield* decode({ ...deployConfigJson, tunnelHost: 'example.test' });
      expect(placeHosts(resolveDeployment(apex, serverNames, '1.2.3')).placed[1]?.zone.zone).toBe(
        'example.test',
      );
    }),
  );
});
