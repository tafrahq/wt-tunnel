import { rootProblems } from '@tafrahq/wt-tunnel-contract/root-ca';
import {
  ServerConfigFileJson,
  caFile,
  readServerConfig,
  serverConfigFileName,
} from '@tafrahq/wt-tunnel-contract/server-config';
import type { ServerConfig, ServerConfigFile } from '@tafrahq/wt-tunnel-contract/server-config';
import { Effect, FileSystem, Path, Redacted, Schema } from 'effect';

import type { DeployConfig } from './config.ts';
import { uncoveredNames } from './deployment.ts';
import { failWith, InfraError } from './errors.ts';
import { secretNameOf } from './uploads.ts';

const folderMode = 0o700;
const secretMode = 0o600;
const publicMode = 0o644;
const groupOrOther = 0o077;
const permissionBits = 0o777;

/** A file of the server folder: uploaded to the Machine as it is. */
interface ServerFile {
  /** The content, which may be any bytes. */
  readonly base64: string;
  /** Permission bits on disk. */
  readonly mode: number;
  /** The file's name in the folder, which holds no subfolders. */
  readonly name: string;
}

/** A checked server folder: its decoded config, and every file to upload. */
interface ServerDir {
  readonly config: ServerConfig;
  readonly dir: string;
  readonly files: readonly ServerFile[];
  /** Files no field of the config names. They are uploaded anyway. */
  readonly unreferenced: readonly string[];
}

const textOf = ({ base64 }: ServerFile) => Buffer.from(base64, 'base64').toString('utf8');

/** A file for the folder, from its text. */
const serverFile = (name: string, text: string, mode: number): ServerFile => ({
  base64: Buffer.from(text).toString('base64'),
  mode,
  name,
});

/** The folder's files by path, read the way the server reads them on the Machine. */
const reader = (dir: string, files: readonly ServerFile[]) => (file: string) => {
  const found = files.find((candidate) => `${dir}/${candidate.name}` === file);
  return found === undefined ? Effect.fail('missing') : Effect.succeed(textOf(found));
};

/** The domain `authHost` sits under, if any: dev hosts there belong to worktrees. */
const authHostProblems = (config: ServerConfig): readonly string[] =>
  config.domains
    .filter((domain) => config.authHost === domain || config.authHost.endsWith(`.${domain}`))
    .map(
      (domain) =>
        `authHost ${config.authHost} sits under the dev domain ${domain}, whose names belong to worktrees; pick a name outside every dev domain`,
    );

/** The server serves the sign-in host its config names; DNS points the deploy file's at it. */
const authHostMismatch = (config: ServerConfig, deploy: DeployConfig): readonly string[] =>
  config.authHost === deploy.authHost
    ? []
    : [
        `authHost is ${config.authHost} in the server folder but ${deploy.authHost} in the deploy file; make them the same`,
      ];

const nameProblem = (file: ServerFile) =>
  /^[A-Za-z0-9._-]+$/u.test(file.name)
    ? []
    : [`${file.name}: only letters, digits, ".", "_" and "-" may name a file`];

/** Problems with the files themselves: names the Machine cannot take, and readable secrets. */
const fileProblems = (keyName: string, files: readonly ServerFile[]): readonly string[] => {
  const secretFiles = new Set([serverConfigFileName, keyName]);
  const secrets = files.map((file) => secretNameOf(file.name));
  return files.flatMap((file, index) => [
    ...nameProblem(file),
    ...(secretFiles.has(file.name) && (file.mode & groupOrOther) !== 0
      ? [`${file.name} holds secrets but others may read it: chmod 600 it`]
      : []),
    ...(secrets.indexOf(secretNameOf(file.name)) === index
      ? []
      : [`${file.name} maps to the same Fly secret as another file; rename one`]),
  ]);
};

/** A `ca` path the Machine can follow names a file in the folder itself. */
const caPathProblems = (dir: string, ca: ServerConfigFile['ca']): readonly string[] =>
  (['cert', 'key'] as const).flatMap((field) => {
    const file = caFile(dir, ca[field]);
    return file.startsWith(`${dir}/`) && !file.slice(dir.length + 1).includes('/')
      ? []
      : [`ca.${field} must name a file in ${dir}, the folder uploaded to the Machine`];
  });

const invalidFolder = (dir: string, problems: readonly string[]) =>
  new InfraError({
    message: `${dir}/${serverConfigFileName} is not valid:\n  ${problems.join('\n  ')}`,
  });

/**
 * The root's file names, in the folder. When the config does not decode, readServerConfig says why,
 * so the defaults stand in until then.
 */
const caNames = (dir: string, text: string) =>
  Schema.decodeUnknownEffect(ServerConfigFileJson)(text).pipe(
    Effect.map((file): ServerConfigFile['ca'] => file.ca),
    Effect.orElseSucceed((): ServerConfigFile['ca'] => ({ cert: 'ca.crt', key: 'ca.key' })),
    Effect.filterOrFail(
      (ca) => caPathProblems(dir, ca).length === 0,
      (ca) => invalidFolder(dir, caPathProblems(dir, ca)),
    ),
    Effect.map((ca) => ({
      cert: caFile(dir, ca.cert).slice(dir.length + 1),
      key: caFile(dir, ca.key).slice(dir.length + 1),
    })),
  );

/**
 * The root's problems, and when its name constraints leave out a dev domain, how to make one that
 * covers them all: constraints are signed into the certificate, so the root cannot be extended.
 */
const rootCoverage = (config: ServerConfig, deploy: DeployConfig): readonly string[] => {
  const problems = rootProblems({
    cert: config.ca.cert,
    domains: config.domains,
    key: Redacted.value(config.ca.key),
  });
  return problems.some((problem) => problem.includes('do not cover'))
    ? [
        ...problems,
        `to sign for every domain in domains, make a new root with wt-tunnel ca create --force, deploy, then trust the new root on each device from https://${deploy.authHost}/ca`,
      ]
    : problems;
};

/** Everything wrong with a decoded config and its folder, beyond the schema. */
const folderProblems = (input: {
  readonly config: ServerConfig;
  readonly deploy: DeployConfig;
  readonly files: readonly ServerFile[];
  readonly keyName: string;
}) => [
  ...rootCoverage(input.config, input.deploy),
  // DNS records go to the deploy file's names, so its authHost is the one a zone must cover.
  ...uncoveredNames({ ...input.config, ...input.deploy }),
  ...authHostProblems(input.config),
  ...authHostMismatch(input.config, input.deploy),
  ...fileProblems(input.keyName, input.files),
];

/**
 * Checks a server folder, on disk or not yet written, before anything is deployed: the config
 * decodes with the server's own schema, its root files are in the folder and hold PEM, the root
 * covers every domain and matches its key, every DNS name sits in a zone, the sign-in host is
 * outside the dev domains, and the secret files are private. Every problem is reported at once.
 */
const checkServerFiles = (input: {
  readonly deploy: DeployConfig;
  readonly dir: string;
  readonly files: readonly ServerFile[];
}) =>
  Effect.gen(function* check() {
    const configFile = input.files.find((file) => file.name === serverConfigFileName);
    if (configFile === undefined) {
      return yield* invalidFolder(input.dir, ['it is missing']);
    }
    const names = yield* caNames(input.dir, textOf(configFile));
    const config = yield* readServerConfig({
      dir: input.dir,
      read: reader(input.dir, input.files),
      source: `${input.dir}/${serverConfigFileName}`,
      text: textOf(configFile),
    }).pipe(
      Effect.mapError(({ message }: { readonly message: string }) => new InfraError({ message })),
    );
    const problems = folderProblems({ ...input, config, keyName: names.key });
    if (problems.length > 0) {
      return yield* invalidFolder(input.dir, problems);
    }
    const checked: ServerDir = {
      config,
      dir: input.dir,
      files: input.files,
      unreferenced: input.files
        .map(({ name }) => name)
        .filter((name) => ![serverConfigFileName, names.cert, names.key].includes(name)),
    };
    return checked;
  });

/** Whether the folder holds a server config yet. */
const hasServerConfig = (dir: string) =>
  FileSystem.FileSystem.use((fs) => fs.exists(`${dir}/${serverConfigFileName}`)).pipe(
    Effect.orElseSucceed(() => false),
  );

/** One file of the folder. Anything that is not a file fails. */
const readServerFile = (dir: string, name: string) =>
  Effect.gen(function* readFile() {
    const fs = yield* FileSystem.FileSystem;
    const file = (yield* Path.Path).join(dir, name);
    const info = yield* fs.stat(file).pipe(failWith(`cannot read ${file}`));
    if (info.type !== 'File') {
      return yield* new InfraError({
        message: `${file} is not a file; the server folder holds only files, uploaded as they are`,
      });
    }
    const content = yield* fs.readFile(file).pipe(failWith(`cannot read ${file}`));
    const read: ServerFile = {
      base64: Buffer.from(content).toString('base64'),
      mode: info.mode & permissionBits,
      name,
    };
    return read;
  });

/** Reads and checks the server folder on disk. */
const readServerDir = (dir: string, deploy: DeployConfig) =>
  FileSystem.FileSystem.use((fs) => fs.readDirectory(dir)).pipe(
    failWith(`cannot read the server folder ${dir}`),
    Effect.flatMap((names: readonly string[]) =>
      Effect.forEach(names.toSorted(), (name) => readServerFile(dir, name)),
    ),
    Effect.flatMap((files: readonly ServerFile[]) => checkServerFiles({ deploy, dir, files })),
  );

/** The config sorts last, so a run that stops halfway leaves no config and the next drafts again. */
const configLast = (left: ServerFile, right: ServerFile) =>
  Number(left.name === serverConfigFileName) - Number(right.name === serverConfigFileName);

/** Writes a drafted folder: private, each file with its mode, the config last. Never overwrites. */
const writeServerDir = (dir: string, files: readonly ServerFile[]) =>
  Effect.gen(function* write() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fs.makeDirectory(dir, { mode: folderMode, recursive: true }).pipe(Effect.orDie);
    yield* fs.chmod(dir, folderMode).pipe(Effect.orDie);
    for (const file of files.toSorted(configLast)) {
      const target = path.join(dir, file.name);
      if (!(yield* fs.exists(target).pipe(Effect.orDie))) {
        yield* fs
          .writeFile(target, Buffer.from(file.base64, 'base64'), { flag: 'wx', mode: file.mode })
          .pipe(Effect.orDie);
      }
    }
  });

export {
  checkServerFiles,
  folderMode,
  hasServerConfig,
  publicMode,
  readServerDir,
  secretMode,
  serverFile,
  textOf,
  writeServerDir,
};
export type { ServerDir, ServerFile };
