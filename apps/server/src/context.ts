import type { ServerConfig } from '@tafrahq/wt-tunnel-contract/server-config';

import type { SignIn } from './auth.ts';
import type { RootCa } from './root-ca.ts';
import type { CodeStore } from './session.ts';

/** Everything a route reads besides the request itself. */
interface ServiceContext {
  readonly codes: CodeStore;
  readonly config: ServerConfig;
  readonly now: () => number;
  readonly rootCa: RootCa;
  readonly signIn: SignIn;
}

/** The request's query string, parsed once. */
type Query = Readonly<Record<string, string>>;

const loginUrl = (context: ServiceContext, returnUrl: string) =>
  `https://${context.config.authHost}/login?rd=${encodeURIComponent(returnUrl)}`;

export { loginUrl };
export type { Query, ServiceContext };
