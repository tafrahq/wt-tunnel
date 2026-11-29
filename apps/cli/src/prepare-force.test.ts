import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { NodeServices } from '@effect/platform-node';
import { describe, expect, it } from '@effect/vitest';
import { Effect, Redacted, Schema } from 'effect';

import {
  deployConfigJson,
  deployDir,
  modesOf,
  prepareServerDir as run,
  readText,
} from '../test/fixtures.ts';

/** A server config's keys, as plain JSON. */
const jsonOf = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

/** A deployed folder, and the deploy file then edited with `overrides`. */
const editedAfterDeploy = (overrides: Readonly<Record<string, unknown>>) =>
  Effect.gen(function* edited() {
    const dir = yield* deployDir;
    const first = yield* run(dir);
    const file = join(dir, '.server', 'wt-tunnel-server.json');
    const before = yield* readText(file);
    yield* Effect.promise(() =>
      writeFile(
        join(dir, 'wt-tunnel.deploy.json'),
        JSON.stringify({ ...deployConfigJson, ...overrides }),
      ),
    );
    return { before, dir, file, first };
  });

describe('a later deploy with --force', () => {
  it.effect(
    "copies the deploy file's allow into the server config, and keeps everything else",
    () =>
      Effect.gen(function* copyAllow() {
        const allow = { emails: ['new@example.test'] };
        const { before, dir, file, first } = yield* editedAfterDeploy({ allow });
        const server = yield* run(dir, { force: true });
        expect(server.config.allow).toStrictEqual(allow);
        const { allow: _old, ...kept } = yield* jsonOf(before);
        const { allow: written, ...rest } = yield* jsonOf(yield* readText(file));
        expect(written).toStrictEqual(allow);
        expect(rest).toStrictEqual(kept);
        expect(Redacted.value(server.config.authSecret)).toBe(
          Redacted.value(first.config.authSecret),
        );
        expect(yield* modesOf([file])).toStrictEqual([0o600]);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect('refuses a domain the root cannot sign for, and writes nothing', () =>
    Effect.gen(function* uncovered() {
      const domains = ['dev.example.test', 'other.example.test'];
      const { before, dir, file } = yield* editedAfterDeploy({ domains });
      const error = yield* Effect.flip(run(dir, { force: true }));
      expect(error.message).toContain('do not cover other.example.test');
      expect(error.message).toContain(
        `set domains in ${join(dir, '.server', 'wt-tunnel-server.json')} to dev.example.test, other.example.test, run wt-tunnel ca create --force`,
      );
      expect(yield* readText(file)).toBe(before);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect('never replaces the root, whatever ca says', () =>
    Effect.gen(function* keepRoot() {
      const { dir, first } = yield* editedAfterDeploy({ ca: { name: 'Another root' } });
      const server = yield* run(dir, { force: true });
      expect(server.config.ca.cert).toBe(first.config.ca.cert);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe('a later deploy without --force', () => {
  it.effect('leaves the server config as it is when the deploy file differs', () =>
    Effect.gen(function* noForce() {
      const { before, dir, file } = yield* editedAfterDeploy({
        allow: { emails: ['new@example.test'] },
      });
      const server = yield* run(dir);
      expect(yield* readText(file)).toBe(before);
      expect(server.config.allow).toStrictEqual(deployConfigJson.allow);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
