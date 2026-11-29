import { describe, expect, it } from '@effect/vitest';
import { Effect, Schema } from 'effect';

import { deployConfigJson, secretEnv, serverNames } from '../test/fixtures.ts';
import { decodeDeployConfig, resolveDeployment } from './config.ts';
import { DeploymentJson, deploymentEnv, serverFilesEnv } from './deployment.ts';
import { missingEnv, stackEnv } from './secrets.ts';
import { UploadsJson } from './uploads.ts';

const load = (overrides: object = {}) =>
  decodeDeployConfig(JSON.stringify({ ...deployConfigJson, ...overrides }), 'config.json').pipe(
    Effect.map((config) => resolveDeployment(config, serverNames, '1.2.3')),
  );

describe('the secrets in the environment', () => {
  it.effect('names every missing variable, and no longer asks for the server secrets', () =>
    Effect.gen(function* missing() {
      const deployment = yield* load();
      expect(missingEnv(deployment, {})).toStrictEqual(['FLY_API_TOKEN', 'CLOUDFLARE_API_TOKEN']);
      expect(missingEnv(deployment, { ...secretEnv, FLY_API_TOKEN: '' })).toStrictEqual([
        'FLY_API_TOKEN',
      ]);
      expect(missingEnv(deployment, secretEnv)).toStrictEqual([]);
    }),
  );

  it.effect('asks for Cloudflare only when a zone or the state uses it', () =>
    Effect.gen(function* cloudflareNeeds() {
      const { CLOUDFLARE_API_TOKEN: _token, ...withoutCloudflare } = secretEnv;
      const cloudflareZone = deployConfigJson.dns;
      const manualZone = [{ provider: 'manual', zone: 'example.test' }];
      const cloudflareState = deployConfigJson.state;
      const cases: readonly (readonly [unknown, unknown, readonly string[]])[] = [
        [manualZone, 'local', []],
        [manualZone, cloudflareState, ['CLOUDFLARE_API_TOKEN']],
        [cloudflareZone, cloudflareState, ['CLOUDFLARE_API_TOKEN']],
        // Alchemy's Cloudflare credentials need an account, and local state names none.
        [cloudflareZone, 'local', ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID']],
      ];
      for (const [dns, state, expected] of cases) {
        expect(missingEnv(yield* load({ dns, state }), withoutCloudflare)).toStrictEqual(expected);
      }
      const localCloudflare = yield* load({ dns: cloudflareZone, state: 'local' });
      expect(
        missingEnv(localCloudflare, {
          ...secretEnv,
          CLOUDFLARE_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
        }),
      ).toStrictEqual([]);
    }),
  );
});

describe('the environment handed to the stack', () => {
  it.effect('carries the deployment, the state account and every file as base64', () =>
    Effect.gen(function* handOver() {
      const deployment = yield* load();
      const base64 = Buffer.from('{"a":1}\n').toString('base64');
      const env = stackEnv(deployment, [{ base64, mode: 0o600, name: 'wt-tunnel-server.json' }], {
        ...secretEnv,
        // The deploy file's state account wins over one already in the environment.
        CLOUDFLARE_ACCOUNT_ID: 'ffffffffffffffffffffffffffffffff',
      });
      expect(env.CLOUDFLARE_ACCOUNT_ID).toBe(deployConfigJson.state.accountId);
      expect(yield* Schema.decodeUnknownEffect(DeploymentJson)(env[deploymentEnv])).toStrictEqual(
        deployment,
      );
      expect(yield* Schema.decodeUnknownEffect(UploadsJson)(env[serverFilesEnv])).toStrictEqual([
        { base64, name: 'wt-tunnel-server.json' },
      ]);
    }),
  );
});
