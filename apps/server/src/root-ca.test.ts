import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import { testConfig, tmpDir } from '../test/fixtures.ts';
import { readRootCa } from './root-ca.ts';

/** A self-signed certificate with this subject, made by openssl. */
const certificateWith = (subject: string) =>
  Effect.gen(function* makeCertificate() {
    const dir = yield* tmpDir('wt-tunnel-server-root-');
    const cert = join(dir, 'ca.crt');
    yield* Effect.callback<void, string>((resume) => {
      execFile(
        'openssl',
        [
          'req',
          '-x509',
          '-newkey',
          'ec',
          '-pkeyopt',
          'ec_paramgen_curve:P-256',
          '-nodes',
          '-keyout',
          join(dir, 'ca.key'),
          '-subj',
          subject,
          '-days',
          '1',
          '-out',
          cert,
        ],
        { encoding: 'utf8' },
        (failure: unknown, _stdout, stderr) => {
          resume(failure === null ? Effect.void : Effect.fail(stderr));
        },
      );
    });
    return yield* Effect.promise(() => readFile(cert, 'utf8'));
  });

const fileNameFor = (subject: string) =>
  certificateWith(subject).pipe(
    Effect.map((cert) => readRootCa({ ...testConfig, ca: { ...testConfig.ca, cert } }).fileName),
  );

describe("the root's download name", () => {
  it.effect('follows the label in a wt-tunnel root, else the first domain', () =>
    Effect.gen(function* names() {
      expect(yield* fileNameFor('/O=wt-tunnel/CN=wt-tunnel root (tunnel.example.test)')).toBe(
        'wt-tunnel-ca-tunnel.example.test',
      );
      expect(yield* fileNameFor('/O=Elsewhere/CN=Some root')).toBe('wt-tunnel-ca-dev.example.test');
      // A label that is not a DNS name never reaches the Content-Disposition header.
      expect(yield* fileNameFor('/O=wt-tunnel/CN=wt-tunnel root (a"b)')).toBe(
        'wt-tunnel-ca-dev.example.test',
      );
    }).pipe(Effect.scoped),
  );
});
