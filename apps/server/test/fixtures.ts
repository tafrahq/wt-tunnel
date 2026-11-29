import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { Hostname } from '@tafrahq/wt-tunnel-contract';
import type { ServerConfig } from '@tafrahq/wt-tunnel-contract/server-config';
import { scopedTempDir } from '@tafrahq/wt-tunnel-contract/temp-dir';
import { Redacted } from 'effect';

/** A throwaway root from `wt-tunnel ca create`, constrained to the two test domains. */
const cert = [
  '-----BEGIN CERTIFICATE-----',
  'MIICADCCAaegAwIBAgIUTKEAN/h1fQKk944e6JjpgTHZHOUwCgYIKoZIzj0EAwIw',
  'QDESMBAGA1UECgwJd3QtdHVubmVsMSowKAYDVQQDDCF3dC10dW5uZWwgcm9vdCAo',
  'ZGV2LmV4YW1wbGUudGVzdCkwHhcNMjYxMDI4MTIzMjAyWhcNMzYxMDI1MTIzMjAy',
  'WjBAMRIwEAYDVQQKDAl3dC10dW5uZWwxKjAoBgNVBAMMIXd0LXR1bm5lbCByb290',
  'IChkZXYuZXhhbXBsZS50ZXN0KTBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABBIa',
  '/00xvuhSqheYB52GZqyaVfXps8Nrco3ot2XFV0bHcOnkVItTlDAbzswAyOuRZOAX',
  'qWCAA+DvZGstCfimD2KjfzB9MBIGA1UdEwEB/wQIMAYBAf8CAQEwDgYDVR0PAQH/',
  'BAQDAgEGMDgGA1UdHgEB/wQuMCygKjASghBkZXYuZXhhbXBsZS50ZXN0MBSCEm90',
  'aGVyLmV4YW1wbGUudGVzdDAdBgNVHQ4EFgQULyejsXuqux9opv9xcW/m2o3vAMYw',
  'CgYIKoZIzj0EAwIDRwAwRAIgdUgoRaIRkLvGgsILzi3pqvVzigM05DnC9KFnkJGO',
  '01YCIHvuX44zVdChcLnhJox5WVXw1TgBZmc9gozpJGqMrEIv',
  '-----END CERTIFICATE-----',
  '',
].join('\n');
/** Not a real key: tests look for its body in responses. */
const key =
  '-----BEGIN PRIVATE KEY-----\nTESTKEYMATERIALthatMustNeverBeServed\n-----END PRIVATE KEY-----\n';

/** A server config as written in the JSON file, next to ca.crt and ca.key. */
const testConfigJson = {
  allow: { emailDomains: ['team.example.test'], emails: ['Someone@Example.com'] },
  authHost: 'wt-auth.example.test',
  authSecret: 'test-auth-secret-0123456789abcdefghijklmnop',
  ca: { cert: 'ca.crt', key: 'ca.key' },
  domains: ['dev.example.test', 'other.example.test'],
  providers: { google: { clientId: 'client-id', clientSecret: 'client-secret' } },
  tunnelToken: 'tunnel-token-0123456789',
};

/** The same config as the server holds it after decoding. */
const testConfig: ServerConfig = {
  allow: { emailDomains: [Hostname.make('team.example.test')], emails: ['Someone@Example.com'] },
  authHost: Hostname.make('wt-auth.example.test'),
  authSecret: Redacted.make(testConfigJson.authSecret),
  ca: { cert, key: Redacted.make(key) },
  domains: [Hostname.make('dev.example.test'), Hostname.make('other.example.test')],
  providers: { google: { clientId: 'client-id', clientSecret: Redacted.make('client-secret') } },
  tunnelToken: Redacted.make(testConfigJson.tunnelToken),
};

/** A fresh directory, deleted when the test's scope closes. */
const tmpDir = (prefix: string) => scopedTempDir(process.env.TMPDIR ?? '/var/tmp', prefix);

/** Writes the config as wt-tunnel-server.json in `dir`, with the root's files, and returns its path. */
const writeConfigDir = async (dir: string, config: object = testConfigJson) => {
  await writeFile(join(dir, 'ca.crt'), cert);
  await writeFile(join(dir, 'ca.key'), key, { mode: 0o600 });
  const file = join(dir, 'wt-tunnel-server.json');
  await writeFile(file, JSON.stringify(config));
  return file;
};

export { testConfig, testConfigJson, tmpDir, writeConfigDir };
