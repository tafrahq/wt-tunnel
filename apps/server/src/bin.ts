#!/usr/bin/env node
// fallow-ignore-file coverage-gaps -- it runs the CLI on import, so cli.test.ts runs it as a subprocess, which fallow cannot follow; 'exits 0 when SIGTERM stops it' tests the teardown
import { NodeRuntime, NodeServices } from '@effect/platform-node';
import { binProgram } from '@tafrahq/wt-tunnel-contract/bin';
import { Cause, Effect, Exit, Runtime } from 'effect';

import { run } from './cli.ts';

const program = binProgram(
  { expected: 'ServerError', name: 'wt-tunnel-server', url: import.meta.url },
  run,
);

/**
 * SIGTERM and SIGINT interrupt the program, which stops Caddy and frps. That is a clean stop, so it
 * exits 0 rather than 130, unless a child had already died.
 */
const teardown: Runtime.Teardown = (exit, onExit) => {
  if (Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)) {
    onExit(Number(process.exitCode ?? 0));
    return;
  }
  Runtime.defaultTeardown(exit, onExit);
};

NodeRuntime.runMain(program.pipe(Effect.provide(NodeServices.layer)), { teardown });
