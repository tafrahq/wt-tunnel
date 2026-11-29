import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { delimiter, join, resolve } from 'node:path';

import { cacheHome, pinnedBinary } from '@tafrahq/wt-tunnel-binaries';
import { caddyPin } from '@tafrahq/wt-tunnel-binaries/caddy';
import { frpPin } from '@tafrahq/wt-tunnel-binaries/frp';
import { Effect } from 'effect';

import { ServerError } from './errors.ts';

const pins = { caddy: caddyPin, frps: frpPin('frps') } as const;

type BinaryName = keyof typeof pins;

/** The Caddy and frps executables the server runs. */
type Binaries = Readonly<Record<BinaryName, string>>;

/** Where to look for a binary that no flag names. */
interface Search {
  /** The cache directory pinned downloads go under. */
  readonly cacheDir: string;
  /** A PATH-style list of directories. */
  readonly path: string;
}

const isExecutableFile = (file: string) =>
  Effect.promise(async () => {
    try {
      await access(file, constants.X_OK);
      const stats = await stat(file);
      return stats.isFile();
    } catch {
      return false;
    }
  });

const firstOnPath = (name: string, path: string) =>
  Effect.gen(function* searchPath() {
    const candidates = path
      .split(delimiter)
      .filter(Boolean)
      .map((dir) => join(dir, name));
    const executable = yield* Effect.all(candidates.map((file) => isExecutableFile(file)));
    return candidates.find((_file, index) => executable[index] === true);
  });

/** The flag's path, else the first on PATH, else the pinned release in the cache. */
const resolveBinary = (name: BinaryName, flag: string | undefined, search: Search) =>
  Effect.gen(function* flagPathOrDownload() {
    if (flag !== undefined) {
      const file = resolve(flag);
      if (!(yield* isExecutableFile(file))) {
        return yield* new ServerError({ message: `--${name} ${flag} is not an executable file` });
      }
      return file;
    }
    const found = yield* firstOnPath(name, search.path);
    if (found !== undefined) {
      return found;
    }
    const pin = pins[name];
    return yield* pinnedBinary(pin, join(search.cacheDir, name, pin.version, name)).pipe(
      Effect.mapError(
        ({ message }: { readonly message: string }) =>
          new ServerError({
            message: `${message} Pass --${name} <path> to use one you installed.`,
          }),
      ),
    );
  });

const resolveBinaries = (flags: Readonly<Record<BinaryName, string | undefined>>) => {
  const search = { cacheDir: join(cacheHome(), 'wt-tunnel-server'), path: process.env.PATH ?? '' };
  return Effect.all({
    caddy: resolveBinary('caddy', flags.caddy, search),
    frps: resolveBinary('frps', flags.frps, search),
  });
};

export { resolveBinaries, resolveBinary };
export type { Binaries };
