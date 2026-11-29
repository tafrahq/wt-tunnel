import { Console, Effect, Redacted } from 'effect';
import { Argument, Command, Flag, Prompt } from 'effect/cli';

import { runAlchemy, stackFile } from './alchemy.ts';
import { deployFileName, loadDeployConfig } from './config.ts';
import { createRoot } from './create-root.ts';
import type { Ask } from './create-server-dir.ts';
import { InfraError } from './errors.ts';
import { writeStarterConfig } from './init.ts';
import { decodeStackOutput, outputsReport } from './outputs.ts';
import { prepare, serverDirFor } from './prepare.ts';
import type { Missing, Prepared } from './prepare.ts';

const configFlag = Flag.String('config').pipe(
  Flag.withDescription('The deploy file'),
  Flag.withDefault(deployFileName),
);

const forceFlag = Flag.Boolean('force').pipe(
  Flag.withDescription(
    "Copy the deploy file's domains and allow into the existing server config, where they differ. Never replaces the root: use wt-tunnel ca create --force for that.",
  ),
  Flag.withDefault(false),
);

const yesFlag = Flag.Boolean('yes').pipe(
  Flag.withDescription('Apply without asking for approval of the plan'),
  Flag.withDefault(false),
);

const cancelled = () => new InfraError({ message: 'cancelled' });

/** Prompts in the terminal, when stdin is one. */
const terminalAsk: Ask = {
  interactive: process.stdin.isTTY,
  line: (message) => Prompt.run(Prompt.String({ message })).pipe(Effect.mapError(cancelled)),
  secret: (message) =>
    Prompt.run(Prompt.Hidden({ message })).pipe(
      Effect.map((value) => Redacted.value(value)),
      Effect.mapError(cancelled),
    ),
};

const prepareFor = (
  {
    config,
    force = false,
    version,
  }: { readonly config: string; readonly force?: boolean; readonly version: string },
  missing: Missing,
) => prepare({ ask: terminalAsk, config, env: process.env, force, missing, version });

type Operation = 'deploy' | 'destroy' | 'plan';

/**
 * Without a terminal, alchemy cannot ask for approval: it prints the plan and stops without
 * applying it, and exits 0. Fail instead, so a script never mistakes that for success.
 */
const checkApproval = (operation: Operation, yes: boolean, interactive: boolean) =>
  operation === 'plan' || yes || interactive
    ? Effect.void
    : Effect.fail(
        new InfraError({
          message: `${operation} asks for approval, but stdin is not a terminal: pass --yes to apply without a prompt`,
        }),
      );

const stackRun = ({ cwd, deployment, env }: Prepared, operation: Operation, yes: boolean) =>
  checkApproval(operation, yes, process.stdin.isTTY).pipe(
    Effect.andThen(
      runAlchemy({
        args: [operation, stackFile, '--stage', deployment.stage, ...(yes ? ['--yes'] : [])],
        cwd,
        env,
      }),
    ),
  );

const printOutputs = ({ cwd, deployment, env }: Prepared) =>
  runAlchemy({
    args: [
      'state',
      'read',
      `${deployment.stack}/${deployment.stage}/output`,
      '--config',
      stackFile,
      '--no-input',
      // Alchemy logs to stdout; below error level a log line would break the JSON.
      '--log-level',
      'error',
    ],
    capture: true,
    cwd,
    env,
  }).pipe(
    Effect.flatMap(decodeStackOutput),
    Effect.flatMap((output) => Console.log(outputsReport(deployment, output))),
  );

const alchemyCommand = (version: string) =>
  Command.make(
    'alchemy',
    {
      args: Argument.String('arg').pipe(
        Argument.withDescription('The alchemy command and its arguments, after --'),
        Argument.variadic(),
      ),
      config: configFlag,
    },
    ({ args, config }) =>
      prepareFor({ config, version }, 'require').pipe(
        Effect.flatMap(({ cwd, env }) =>
          runAlchemy({ args: [...args, '--config', stackFile], cwd, env }),
        ),
      ),
  ).pipe(
    Command.withDescription(
      "Run another alchemy command against this deployment's stack, such as: alchemy -- state ls <stack>/<stage>",
    ),
  );

const prepareCommand = Command.make('prepare', { config: configFlag, force: forceFlag }, (flags) =>
  Effect.gen(function* prepareServerDir() {
    const loaded = yield* loadDeployConfig(flags.config);
    const server = yield* serverDirFor({
      ask: terminalAsk,
      env: process.env,
      force: flags.force,
      loaded,
      missing: 'create',
    });
    yield* Console.log(`${server.dir} is a valid server folder.`);
  }),
).pipe(
  Command.withDescription(
    'Create the server folder as deploy would, or check the existing one, without touching the cloud',
  ),
);

const commands = (version: string) => {
  const plan = Command.make('plan', { config: configFlag }, (flags) =>
    prepareFor({ config: flags.config, version }, 'preview').pipe(
      Effect.flatMap((prepared) => stackRun(prepared, 'plan', false)),
    ),
  ).pipe(
    Command.withDescription(
      'Show what deploy would create, change or delete. Without a server folder, preview the one deploy would create; write nothing.',
    ),
  );

  const deploy = Command.make(
    'deploy',
    { config: configFlag, force: forceFlag, yes: yesFlag },
    (flags) =>
      Effect.gen(function* deployStack() {
        const prepared = yield* prepareFor(
          { config: flags.config, force: flags.force, version },
          'create',
        );
        yield* stackRun(prepared, 'deploy', flags.yes);
        yield* printOutputs(prepared);
      }),
  ).pipe(
    Command.withDescription(
      'Create the server folder if it is missing, else check it; then create or update the Fly app, its IPs, one secret per server file, the Machine and the DNS records',
    ),
  );

  const destroy = Command.make('destroy', { config: configFlag, yes: yesFlag }, ({ config, yes }) =>
    prepareFor({ config, version }, 'require').pipe(
      Effect.flatMap((prepared) => stackRun(prepared, 'destroy', yes)),
    ),
  ).pipe(Command.withDescription('Delete everything deploy created'));

  const outputs = Command.make('outputs', { config: configFlag }, ({ config }) =>
    prepareFor({ config, version }, 'require').pipe(Effect.flatMap(printOutputs)),
  ).pipe(
    Command.withDescription(
      'Print the app, its IPs, the tunnel host and the CA page, and the DNS records to create in manual zones',
    ),
  );

  return [prepareCommand, plan, deploy, destroy, outputs, alchemyCommand(version)];
};

const init = Command.make('init', {}, () =>
  writeStarterConfig(process.cwd()).pipe(Effect.flatMap(Console.log)),
).pipe(
  Command.withDescription(
    `Write a commented starter ${deployFileName} and a .gitignore for the server folder here, and list the secrets to create`,
  ),
);

const caCreate = Command.make(
  'create',
  {
    config: configFlag,
    force: Flag.Boolean('force').pipe(
      Flag.withDescription(
        'Replace an existing root. Every device that trusts the old root must then trust the new one.',
      ),
      Flag.withDefault(false),
    ),
  },
  (input) =>
    createRoot({ deployFile: input.config, force: input.force }).pipe(
      Effect.flatMap(({ cert, domains, key, label }) =>
        Console.log(
          `Wrote ${cert} and ${key} (readable by you only): wt-tunnel root (${label}), name-constrained to ${domains.join(', ')}. wt-tunnel deploy uploads them with the server config. Keep the key secret, and back it up with the rest of the folder.`,
        ),
      ),
    ),
).pipe(
  Command.withDescription(
    'Create a root CA name-constrained to the dev domains, in the server folder',
  ),
);

const ca = Command.make('ca').pipe(
  Command.withDescription("Manage the deployment's root CA"),
  Command.withSubcommands([caCreate]),
);

const description =
  'Set up the wt-tunnel server on Fly.io: a deploy file says where it runs, the server folder what it does';

const run = (version: string) => {
  const cli = Command.make('wt-tunnel').pipe(
    Command.withDescription(description),
    Command.withSubcommands([init, ca, ...commands(version)]),
  );
  return Command.run(cli, { version });
};

export { checkApproval, run };
