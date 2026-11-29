import { NodeServices } from '@effect/platform-node';
import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import { testRoot } from '../test/fixtures.ts';
import { seedDrift } from './seed-drift.ts';

const servedWith = (cert: string) => ({
  allow: { emailDomains: ['team.example.test'], emails: ['a@example.test', 'b@example.test'] },
  ca: { cert },
  domains: ['dev.example.test', 'more.example.test'],
});

const servedRoot = testRoot('tunnel.example.test');

describe('the deploy file against the server folder', () => {
  it.effect('agrees when the values match in any order, or the deploy file leaves them out', () =>
    Effect.gen(function* agree() {
      const served = servedWith((yield* servedRoot).cert);
      const seeds = {
        allow: {
          emailDomains: ['team.example.test'],
          emails: ['b@example.test', 'a@example.test'],
        },
        domains: ['more.example.test', 'dev.example.test'],
      };
      expect(seedDrift(seeds, served)).toStrictEqual([]);
      expect(seedDrift({}, served)).toStrictEqual([]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('names each list that differs, with both values', () =>
    Effect.gen(function* lists() {
      const served = servedWith((yield* servedRoot).cert);
      const drift = seedDrift(
        { allow: { emails: ['a@example.test'] }, domains: ['dev.example.test'] },
        served,
      );
      expect(drift).toStrictEqual([
        {
          field: 'domains',
          message:
            'domains: dev.example.test in the deploy file, dev.example.test, more.example.test in the server folder',
        },
        {
          field: 'allow',
          message:
            'allow.emails: a@example.test in the deploy file, a@example.test, b@example.test in the server folder',
        },
        {
          field: 'allow',
          message:
            'allow.emailDomains: (none) in the deploy file, team.example.test in the server folder',
        },
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

describe('the root the deploy file names', () => {
  it.effect('agrees with the same root and its label', () =>
    Effect.gen(function* same() {
      const { cert } = yield* servedRoot;
      const seeds = { ca: { cert: 'root.crt', name: 'tunnel.example.test' } };
      expect(seedDrift(seeds, servedWith(cert), cert)).toStrictEqual([]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('differs for another root, an unreadable file, or another label', () =>
    Effect.gen(function* other() {
      const served = servedWith((yield* servedRoot).cert);
      const another = (yield* testRoot('elsewhere')).cert;
      const fields = (cert?: string, name?: string) =>
        seedDrift(
          { ca: { cert: 'root.crt', ...(name === undefined ? {} : { name }) } },
          served,
          cert,
        ).map(({ message }) => message);
      expect(fields(another)).toStrictEqual([
        'ca.cert: root.crt is not the root in the server folder',
      ]);
      expect(fields()).toStrictEqual(['ca.cert: root.crt is not the root in the server folder']);
      expect(seedDrift({ ca: { name: 'Acme dev' } }, served)).toStrictEqual([
        {
          field: 'ca',
          message: 'ca.name: Acme dev is not the label of the root in the server folder',
        },
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
