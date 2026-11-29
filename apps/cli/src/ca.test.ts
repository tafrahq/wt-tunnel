import { execFile } from 'node:child_process';
import { X509Certificate, createPrivateKey } from 'node:crypto';

import { NodeServices } from '@effect/platform-node';
import { describe, expect, it } from '@effect/vitest';
import { Hostname } from '@tafrahq/wt-tunnel-contract';
import { Effect } from 'effect';

import { decodeDomains, generateRoot } from './ca.ts';

/** Runs openssl with `input` on stdin. */
const openssl = (input: string, ...args: readonly string[]) =>
  Effect.callback<string, string>((resume) => {
    const child = execFile(
      'openssl',
      [...args],
      { encoding: 'utf8' },
      (failure: unknown, stdout, stderr) => {
        resume(failure === null ? Effect.succeed(stdout) : Effect.fail(stderr));
      },
    );
    child.stdin?.end(input);
  });

const oneDay = 24 * 60 * 60;
const tenYearsOfSeconds = 3650 * oneDay;

const domains = [Hostname.make('dev.example.test'), Hostname.make('other.example.test')] as const;

describe('a generated root', () => {
  it.effect('is named after the label and constrained to exactly the domains', () =>
    Effect.gen(function* createRoot() {
      const { cert } = yield* generateRoot({ domains, label: 'tunnel.example.test' });
      const text = yield* openssl(cert, 'x509', '-noout', '-text');
      expect(text).toMatch(/Basic Constraints: critical\s+CA:TRUE, pathlen:1/u);
      expect(text).toMatch(/Key Usage: critical\s+Certificate Sign, CRL Sign/u);
      expect(text).toMatch(
        /Name Constraints: critical\s+Permitted:\s+DNS:dev\.example\.test\s+DNS:other\.example\.test\s+[A-Z]/u,
      );
      expect(new X509Certificate(cert).subject).toBe(
        'O=wt-tunnel\nCN=wt-tunnel root (tunnel.example.test)',
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('uses an EC P-256 key and lasts ten years', () =>
    Effect.gen(function* keyAndValidity() {
      const { cert, key } = yield* generateRoot({ domains, label: 'tunnel.example.test' });
      expect(createPrivateKey(key).asymmetricKeyDetails?.namedCurve).toBe('prime256v1');
      const validFor = (seconds: number) =>
        Effect.exit(openssl(cert, 'x509', '-noout', '-checkend', String(seconds)));
      expect((yield* validFor(tenYearsOfSeconds - oneDay))._tag).toBe('Success');
      expect((yield* validFor(tenYearsOfSeconds + oneDay))._tag).toBe('Failure');
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('takes only lowercase DNS names as domains', () =>
    Effect.gen(function* rejectBad() {
      const bad = yield* Effect.flip(decodeDomains(['Dev.Example.Test']));
      expect(bad.message).toContain('lowercase DNS name');
    }),
  );
});
