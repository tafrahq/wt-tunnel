import { Effect } from 'effect';

import { deploymentEnv, providerEnv, serverFilesEnv } from './deployment.ts';
import type { Deployment } from './deployment.ts';
import { InfraError } from './errors.ts';
import type { ServerFile } from './server-dir.ts';

type Env = Readonly<Record<string, string | undefined>>;

/**
 * The variables every run needs. The server's own secrets live in the server folder; the
 * environment supplies them only when `deploy` creates it.
 */
const requiredEnv = (deployment: Pick<Deployment, 'dns' | 'state'>): readonly string[] => [
  'FLY_API_TOKEN',
  ...providerEnv(deployment),
];

/** Alchemy reads the state store's account from CLOUDFLARE_ACCOUNT_ID; the deploy file names it. */
const stateAccountEnv = ({ state }: Pick<Deployment, 'state'>): Env =>
  state === 'local' ? {} : { CLOUDFLARE_ACCOUNT_ID: state.accountId };

/** The variables `env` lacks, once the CLI has added what the deploy file supplies. */
const missingEnv = (deployment: Pick<Deployment, 'dns' | 'state'>, env: Env): readonly string[] => {
  const full = { ...env, ...stateAccountEnv(deployment) };
  return requiredEnv(deployment).filter((name) => (full[name] ?? '') === '');
};

const checkEnv = (deployment: Pick<Deployment, 'dns' | 'state'>, env: Env) => {
  const missing = missingEnv(deployment, env);
  return missing.length === 0
    ? Effect.void
    : Effect.fail(
        new InfraError({
          message: `set ${missing.join(', ')} in the environment (\`wt-tunnel init\` explains each)`,
        }),
      );
};

/**
 * The environment for the alchemy process: the caller's, plus the state account, the deployment and
 * the server folder's files.
 */
const stackEnv = (deployment: Deployment, files: readonly ServerFile[], env: Env): Env => ({
  ...env,
  ...stateAccountEnv(deployment),
  [deploymentEnv]: JSON.stringify(deployment),
  [serverFilesEnv]: JSON.stringify(files.map(({ base64, name }) => ({ base64, name }))),
});

export { checkEnv, missingEnv, stackEnv };
export type { Env };
