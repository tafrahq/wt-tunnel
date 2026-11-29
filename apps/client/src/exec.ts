import { execFile } from 'node:child_process';

import { Effect } from 'effect';

interface ExecFailure {
  readonly cause: unknown;
  readonly stderr: string;
}

/** Runs a program to completion and yields its stdout; a non-zero exit fails with its stderr. */
const execFileText = (file: string, args: readonly string[], cwd?: string) =>
  Effect.callback<string, ExecFailure>((resume) => {
    execFile(file, [...args], { cwd, encoding: 'utf8' }, (failure: unknown, stdout, stderr) => {
      resume(failure === null ? Effect.succeed(stdout) : Effect.fail({ cause: failure, stderr }));
    });
  });

export { execFileText };
