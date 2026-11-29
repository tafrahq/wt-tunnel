import { describe, expect, it } from '@effect/vitest';
import { Hostname } from '@tafrahq/wt-tunnel-contract';
import { Effect } from 'effect';

import { deployConfigJson, serverNames } from '../test/fixtures.ts';
import { decodeDeployConfig, resolveDeployment } from './config.ts';
import { decodeStackOutput, outputsReport } from './outputs.ts';

const output = {
  app: 'wt-tunnel-test',
  ipv4: '203.0.113.7',
  ipv6: '2001:db8::7',
  tunnelHost: 'tunnel.example.test',
};

const deploymentWith = (
  overrides: object,
  server: Parameters<typeof resolveDeployment>[1] = serverNames,
) =>
  decodeDeployConfig(JSON.stringify({ ...deployConfigJson, ...overrides }), 'config.json').pipe(
    Effect.map((config) => resolveDeployment(config, server, '1.2.3')),
  );

describe('the stack outputs', () => {
  it.effect('lists the records to create by hand in manual zones only', () =>
    Effect.gen(function* manual() {
      const deployment = yield* deploymentWith(
        {
          authHost: 'auth.other.test',
          dns: [...deployConfigJson.dns, { provider: 'manual', zone: 'other.test' }],
        },
        {
          domains: [Hostname.make('dev.example.test'), Hostname.make('dev.other.test')],
        },
      );
      const lines = outputsReport(deployment, output).split('\n');
      expect(lines.slice(lines.indexOf('') + 1)).toStrictEqual([
        'Cloudflare manages the DNS records in example.test: *.dev.example.test, tunnel.example.test',
        '',
        'Create these DNS records in other.test:',
        '  *.dev.other.test A 203.0.113.7',
        '  *.dev.other.test AAAA 2001:db8::7',
        '  auth.other.test A 203.0.113.7',
        '  auth.other.test AAAA 2001:db8::7',
      ]);
    }),
  );

  it.effect('lists no records when Cloudflare manages every zone', () =>
    Effect.gen(function* managed() {
      const deployment = yield* deploymentWith({});
      const report = outputsReport(deployment, output);
      expect(report).toContain('Tunnel host  tunnel.example.test');
      expect(report).toContain('CA page      https://auth.example.test/ca');
      expect(report).not.toContain('203.0.113.7 ');
      expect(report).toContain(
        'Cloudflare manages the DNS records in example.test: *.dev.example.test, tunnel.example.test, auth.example.test',
      );
    }),
  );

  it.effect('reads the JSON alchemy prints, and explains an undeployed stack', () =>
    Effect.gen(function* decodeOutput() {
      expect(yield* decodeStackOutput(JSON.stringify(output))).toStrictEqual(output);
      const error = yield* Effect.flip(decodeStackOutput(''));
      expect(error.message).toContain('has this deployment been deployed yet?');
    }),
  );
});
