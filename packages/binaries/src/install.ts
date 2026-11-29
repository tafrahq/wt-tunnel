import { createHash } from 'node:crypto';
import { access, chmod, mkdir, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';

import { Console, Effect, Schema } from 'effect';

/*
 * The alias stops `unicorn/throw-new-error` from reading this class factory, whose name ends in
 * `Error`, as an error thrown without `new`.
 */
const { TaggedError: taggedErrorClass } = Schema;

class InstallError extends taggedErrorClass<InstallError>()('InstallError', {
  message: Schema.String,
}) {}

/** A release tarball and the SHA-256 it must have. */
interface Tarball {
  readonly sha256: string;
  readonly url: string;
}

/** One executable at one version, with a tarball per `<process.platform>-<process.arch>`. */
interface Pin {
  readonly name: string;
  readonly tarballs: Readonly<Partial<Record<string, Tarball>>>;
  readonly version: string;
}

const executableMode = 0o755;

const tarBlock = 512;
const tarName = { end: 100, start: 0 } as const;
const tarSize = { end: 136, start: 124 } as const;
const tarType = { end: 157, start: 156 } as const;
const octal = 8;
/** Old tar writes NUL, ustar writes '0', for a regular file. */
const regularFileTypes: ReadonlySet<string> = new Set(['0', '\0']);

/** A header block's fields; undefined for the zero block that ends the archive. */
const tarHeader = (
  block: Buffer,
): { readonly path: string; readonly regularFile: boolean; readonly size: number } | undefined => {
  const path = block.toString('utf8', tarName.start, tarName.end).replace(/\0.*$/su, '');
  const size = Number.parseInt(block.toString('ascii', tarSize.start, tarSize.end).trim(), octal);
  if (path === '' || Number.isNaN(size)) {
    return undefined;
  }
  const regularFile = regularFileTypes.has(block.toString('ascii', tarType.start, tarType.end));
  return { path, regularFile, size };
};

/**
 * The bytes of the regular file named `name` (in any directory) in a tar archive. Reading the one
 * entry in process means nothing in the archive decides which paths get written.
 */
const tarEntry = (archive: Buffer, name: string): Buffer | undefined => {
  let offset = 0;
  while (offset + tarBlock <= archive.length) {
    const header = tarHeader(archive.subarray(offset, offset + tarBlock));
    if (header === undefined) {
      return undefined;
    }
    const data = offset + tarBlock;
    if (header.regularFile && basename(header.path) === name) {
      return archive.subarray(data, data + header.size);
    }
    offset = data + Math.ceil(header.size / tarBlock) * tarBlock;
  }
  return undefined;
};

type FetchBytes = (url: string) => Promise<Uint8Array>;

const fetchBytes: FetchBytes = async (url) => {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return new Uint8Array(await response.arrayBuffer());
};

const installFailed = (pin: Pin, message: string) =>
  new InstallError({ message: `Could not install ${pin.name}: ${message}` });

/** The rename is atomic, so a concurrent install sees no file or a complete one. */
const placeExecutable = async (destination: string, bytes: Buffer) => {
  await mkdir(dirname(destination), { recursive: true });
  const temp = `${destination}.${process.pid}.tmp`;
  await writeFile(temp, bytes);
  await chmod(temp, executableMode);
  await rename(temp, destination);
};

const verifiedDownload = (pin: Pin, tarball: Tarball, download: FetchBytes) =>
  Effect.gen(function* downloadThenHash() {
    yield* Console.log(`Downloading ${pin.name} ${pin.version} from ${tarball.url}`);
    const bytes = yield* Effect.tryPromise({
      catch: (cause) => installFailed(pin, `${tarball.url}: ${String(cause)}`),
      try: () => download(tarball.url),
    });
    const actual = createHash('sha256').update(bytes).digest('hex');
    if (actual !== tarball.sha256) {
      return yield* installFailed(
        pin,
        `${tarball.url} has SHA-256 ${actual}, expected ${tarball.sha256}. Nothing was installed.`,
      );
    }
    return bytes;
  });

/** Where to install from and to. */
interface Install {
  readonly destination: string;
  readonly download: FetchBytes;
  readonly tarball: Tarball;
}

/** Downloads the tarball, checks its SHA-256, and moves only the pinned executable into place. */
const installTarballEntry = (pin: Pin, { destination, download, tarball }: Install) =>
  Effect.gen(function* downloadVerifyExtract() {
    const bytes = yield* verifiedDownload(pin, tarball, download);
    const archive = yield* Effect.promise(() => promisify(gunzip)(bytes));
    const executable = tarEntry(archive, pin.name);
    if (executable === undefined) {
      return yield* installFailed(pin, `${tarball.url} holds no ${pin.name}.`);
    }
    yield* Effect.promise(() => placeExecutable(destination, executable));
    return destination;
  });

const tarballFor = (pin: Pin, platform: string, arch: string) =>
  pin.tarballs[`${platform}-${arch}`];

/** The user's cache directory: `$XDG_CACHE_HOME`, else the platform's usual place. */
const cacheHome = () =>
  process.env.XDG_CACHE_HOME ??
  (process.platform === 'darwin'
    ? join(homedir(), 'Library', 'Caches')
    : join(homedir(), '.cache'));

const exists = (path: string) =>
  Effect.promise(async () => {
    try {
      await access(path);
      return true;
    } catch {
      return false;
    }
  });

/** The executable at `destination`, downloaded there on first use. */
const pinnedBinary = (pin: Pin, destination: string) =>
  Effect.gen(function* cachedOrDownload() {
    if (yield* exists(destination)) {
      return destination;
    }
    const tarball = tarballFor(pin, process.platform, process.arch);
    if (tarball === undefined) {
      return yield* installFailed(
        pin,
        `no pinned ${pin.version} build for ${process.platform} ${process.arch}.`,
      );
    }
    return yield* installTarballEntry(pin, { destination, download: fetchBytes, tarball });
  });

export { cacheHome, installTarballEntry, pinnedBinary, tarballFor };
export type { FetchBytes, Install, Pin, Tarball };
