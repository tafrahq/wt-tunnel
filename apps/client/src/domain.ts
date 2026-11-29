import { isIP } from 'node:net';

import { Hostname } from '@tafrahq/wt-tunnel-contract';
import { Brand, Schema } from 'effect';

const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const portMin = 1;
const portMax = 65_535;

const DnsLabel = Schema.String.check(Schema.isPattern(dnsLabel));

const WorktreeName = DnsLabel.pipe(Schema.brand('WorktreeName'));
type WorktreeName = typeof WorktreeName.Type;

const ProjectName = DnsLabel.pipe(Schema.brand('ProjectName'));
type ProjectName = typeof ProjectName.Type;

const AppLabel = DnsLabel.pipe(Schema.brand('AppLabel'));
type AppLabel = typeof AppLabel.Type;

const Port = Schema.Int.check(Schema.isBetween({ maximum: portMax, minimum: portMin })).pipe(
  Schema.brand('Port'),
);
type Port = typeof Port.Type;

const isHostname = Schema.is(Hostname);
const isIpOrHostname = (value: string) =>
  isIP(value) !== 0 || isHostname(value) || 'expected an IP address or a host name';
const ServerHost = Schema.String.check(Schema.makeFilter(isIpOrHostname));

const EnvName = Schema.String.check(Schema.isPattern(/^[A-Z_][A-Z0-9_]*$/u));

/** Brands host names this module builds from already valid parts, without re-validating them. */
const trustedHostname = Brand.nominal<Hostname>();

const worktreeZone = (worktree: WorktreeName, domain: Hostname): Hostname =>
  trustedHostname(`${worktree}.${domain}`);

const hostnameFor = (app: AppLabel, worktree: WorktreeName, domain: Hostname): Hostname =>
  trustedHostname(`${app}.${worktreeZone(worktree, domain)}`);

export {
  AppLabel,
  EnvName,
  hostnameFor,
  Port,
  ProjectName,
  ServerHost,
  WorktreeName,
  worktreeZone,
};
