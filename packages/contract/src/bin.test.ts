import { afterEach, describe, expect, it } from '@effect/vitest';
import { Effect, Exit, Schema } from 'effect';
import { TestConsole } from 'effect/testing';

import { binProgram } from './bin.ts';

/*
 * The alias stops `unicorn/throw-new-error` from reading this class factory, whose name ends in
 * `Error`, as an error thrown without `new`.
 */
const { TaggedError: taggedErrorClass } = Schema;

class Expected extends taggedErrorClass<Expected>()('Expected', { message: Schema.String }) {}

/** As if this file were the package's built bin, so its package.json is packages/contract's. */
const bin = {
  expected: 'Expected' as const,
  name: 'demo',
  url: new URL('bin.ts', import.meta.url).href,
};

describe('binProgram', () => {
  afterEach(() => {
    process.exitCode = undefined;
  });

  it.effect('runs the CLI with the version from the package.json above the bin', () =>
    Effect.gen(function* passesVersion() {
      const versions: string[] = [];
      yield* binProgram(bin, (version: string): Effect.Effect<void, Expected> =>
        Effect.sync(() => {
          versions.push(version);
        }),
      );
      expect(versions).toStrictEqual(['0.0.0']);
    }),
  );

  it.effect('prints an expected failure as name: message and exits 1', () =>
    Effect.gen(function* reportsExpected() {
      const exit = yield* Effect.exit(
        binProgram(bin, () => Effect.fail(new Expected({ message: 'no wt-tunnel.json here' }))),
      );
      expect(Exit.isSuccess(exit)).toBe(true);
      expect(yield* TestConsole.errorLines).toStrictEqual(['demo: no wt-tunnel.json here']);
      expect(process.exitCode).toBe(1);
    }),
  );

  it.effect('leaves any other failure to the runtime', () =>
    Effect.gen(function* passesOthersOn() {
      const failure = { _tag: 'Unexpected', message: 'a bug' } as const;
      const exit = yield* Effect.exit(
        binProgram(bin, (): Effect.Effect<void, Expected | typeof failure> => Effect.fail(failure)),
      );
      expect(exit).toStrictEqual(Exit.fail(failure));
      expect(yield* TestConsole.errorLines).toStrictEqual([]);
      expect(process.exitCode).toBeUndefined();
    }),
  );
});
