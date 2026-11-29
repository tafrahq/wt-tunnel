#!/usr/bin/env node
// fallow-ignore-file coverage-gaps -- only hands cli.ts's run to NodeRuntime; cli.test.ts runs run in-process, and packages/contract/src/bin.test.ts tests binProgram
import { NodeRuntime, NodeServices } from '@effect/platform-node';
import { binProgram } from '@tafrahq/wt-tunnel-contract/bin';
import { Effect } from 'effect';

import { run } from './cli.ts';

const program = binProgram(
  { expected: 'WtTunnelError', name: 'wt-tunnel-client', url: import.meta.url },
  run,
);

NodeRuntime.runMain(program.pipe(Effect.provide(NodeServices.layer)));
