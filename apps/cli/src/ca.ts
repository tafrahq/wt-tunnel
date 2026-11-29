import { execFile } from 'node:child_process';
import { generateKeyPair } from 'node:crypto';
import { promisify } from 'node:util';

import { Hostname } from '@tafrahq/wt-tunnel-contract';
import { rootCommonName } from '@tafrahq/wt-tunnel-contract/root-ca';
import { Effect, FileSystem, Path, Schema } from 'effect';

import { InfraError } from './errors.ts';

const validDays = 3650;
const ownerOnly = 0o600;

/** What a root is made from: the domains it may sign for, and the label in its name. */
interface RootSpec {
  readonly domains: readonly [Hostname, ...Hostname[]];
  /** Only a name, the deployment's tunnel host; the constraints alone decide what it may sign. */
  readonly label: string;
}

/**
 * The root's OpenSSL config. A config file rather than `-addext` flags, because LibreSSL (macOS's
 * `openssl`) reads the same file. No leading dot on a permitted name: the constraint then covers
 * the domain and every name under it. pathlen:1 leaves room for the intermediate Caddy signs.
 */
const opensslConfig = ({ domains, label }: RootSpec) =>
  [
    '[req]',
    'distinguished_name = dn',
    'prompt = no',
    'x509_extensions = root',
    '[dn]',
    'O = wt-tunnel',
    `CN = ${rootCommonName(label)}`,
    '[root]',
    'basicConstraints = critical,CA:TRUE,pathlen:1',
    'keyUsage = critical,keyCertSign,cRLSign',
    `nameConstraints = critical,${domains.map((domain) => `permitted;DNS:${domain}`).join(',')}`,
    'subjectKeyIdentifier = hash',
    '',
  ].join('\n');

const decodeDomains = (domains: readonly string[]) =>
  Schema.decodeUnknownEffect(Schema.NonEmptyArray(Hostname))(domains).pipe(
    Effect.mapError(
      () =>
        new InfraError({
          message: `every domain must be a lowercase DNS name with at least two labels, got ${domains.join(' ')}`,
        }),
    ),
  );

const openssl = (args: readonly string[]) =>
  Effect.callback<void, InfraError>((resume) => {
    execFile('openssl', [...args], { encoding: 'utf8' }, (failure: unknown, _stdout, stderr) => {
      const error = new InfraError({ message: `openssl failed: ${stderr || String(failure)}` });
      resume(failure === null ? Effect.void : Effect.fail(error));
    });
  });

const generateKeyPairAsync = promisify(generateKeyPair);

const ecKeyPem = Effect.tryPromise({
  catch: (cause) => new InfraError({ message: `cannot make the CA key: ${String(cause)}` }),
  try: async () => {
    const { privateKey } = await generateKeyPairAsync('ec', { namedCurve: 'P-256' });
    return privateKey.export({ format: 'pem', type: 'pkcs8' });
  },
});

const refuseExisting = (file: string, advice: string) =>
  FileSystem.FileSystem.use((fs) => fs.exists(file)).pipe(
    Effect.orDie,
    Effect.filterOrFail(
      (exists) => !exists,
      () => new InfraError({ message: `${file} already exists; ${advice}` }),
    ),
  );

/**
 * A new root CA as PEM text: an EC P-256 root valid for 10 years, name-constrained to the domains,
 * so a device that trusts it trusts nothing else. Node makes the key; openssl signs the
 * certificate, since Node has no certificate builder. The key touches disk only in a private
 * scratch directory that is removed afterwards.
 */
const generateRoot = (spec: RootSpec) =>
  Effect.scoped(
    Effect.gen(function* makeRoot() {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const scratch = yield* fs.makeTempDirectoryScoped().pipe(Effect.orDie);
      const files = {
        cert: path.join(scratch, 'ca.crt'),
        config: path.join(scratch, 'openssl.cnf'),
        key: path.join(scratch, 'ca.key'),
      };
      const key = yield* ecKeyPem;
      yield* Effect.all([
        fs.writeFileString(files.config, opensslConfig(spec)),
        fs.writeFileString(files.key, key, { mode: ownerOnly }),
      ]).pipe(Effect.orDie);
      yield* openssl([
        'req',
        '-x509',
        '-new',
        '-key',
        files.key,
        '-sha256',
        '-days',
        String(validDays),
        '-config',
        files.config,
        '-out',
        files.cert,
      ]);
      const cert = yield* fs.readFileString(files.cert).pipe(Effect.orDie);
      return { cert, key } as const;
    }),
  );

export { decodeDomains, generateRoot, refuseExisting };
export type { RootSpec };
