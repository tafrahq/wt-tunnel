import { execFile } from 'node:child_process';

import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import { cloudflareStateOptions } from './deployment.ts';

/**
 * The modules src/stack.ts imports from Alchemy. Node loads them in the Alchemy process that `plan`
 * and `deploy` start, and no other test does, so a version of effect that Alchemy cannot load would
 * otherwise pass every check and fail only at deploy time.
 */
const alchemyModules = ['alchemy', '@alchemy.run/cloudflare', '@alchemy.run/fly'];
const loadTimeoutMs = 30_000;

/** What Node prints to stderr while it imports each module, in a process of its own. */
const importErrors = (modules: readonly string[]) =>
  Effect.callback<string>((resume) => {
    const script = `for (const name of ${JSON.stringify(modules)}) await import(name);`;
    execFile(
      process.execPath,
      ['--input-type=module', '--eval', script],
      { cwd: import.meta.dirname },
      (_failure: unknown, _stdout, stderr) => {
        resume(Effect.succeed(stderr));
      },
    );
  });

describe('the Alchemy stack', () => {
  it.effect(
    'loads its Alchemy modules with the effect the CLI pins',
    () =>
      Effect.gen(function* loadAlchemy() {
        expect(yield* importErrors(alchemyModules)).toBe('');
      }),
    // Loading Alchemy takes seconds, more while other test files run.
    loadTimeoutMs,
  );
});

/**
 * Alchemy's Cloudflare state takes the store's name and runs it in the Worker
 * `alchemy-state-store-<name>`, or in `alchemy-state-store` without one.
 */
describe('the Cloudflare state store', () => {
  const state = { accountId: '0123456789abcdef0123456789abcdef', provider: 'cloudflare' } as const;

  it("is the account's default store without a name", () => {
    expect(cloudflareStateOptions(state)).toStrictEqual({});
  });

  it('is the named store with one', () => {
    expect(cloudflareStateOptions({ ...state, name: 'wt-tunnel' })).toStrictEqual({
      name: 'wt-tunnel',
    });
  });
});
