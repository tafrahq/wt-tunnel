import { createRequire } from 'node:module';

import { Console, Effect, Schema } from 'effect';

const PackageJson = Schema.Struct({ version: Schema.String });

/** The version in the package.json one level above the built bin at `binUrl`. */
const packageVersion = (binUrl: string) => {
  const packageJson: unknown = createRequire(binUrl)('../package.json');
  return Schema.decodeUnknownEffect(PackageJson)(packageJson).pipe(
    Effect.map(({ version }) => version),
    Effect.orDie,
  );
};

/**
 * Runs the CLI at the version of the package whose bin is at `url`. `name` is the name it prints.
 * An `expected` failure carries a message written for the user, so it is printed as `<name>:
 * <message>` without a stack trace, and the bin exits 1.
 */
const binProgram = <
  Failure extends { readonly _tag: string },
  Requirements,
  Tag extends Extract<Failure, { readonly message: string }>['_tag'],
>(
  bin: { readonly expected: Tag; readonly name: string; readonly url: string },
  run: (version: string) => Effect.Effect<void, Failure, Requirements>,
) =>
  packageVersion(bin.url).pipe(
    Effect.flatMap(run),
    Effect.catchIf(
      (failure): failure is Extract<Failure, { readonly _tag: Tag; readonly message: string }> =>
        failure._tag === bin.expected,
      ({ message }) =>
        Console.error(`${bin.name}: ${message}`).pipe(
          Effect.andThen(
            Effect.sync(() => {
              process.exitCode = 1;
            }),
          ),
        ),
    ),
  );

export { binProgram };
