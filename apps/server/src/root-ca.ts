import { X509Certificate, createHash } from 'node:crypto';

import { permittedDnsNames, rootLabel } from '@tafrahq/wt-tunnel-contract/root-ca';
import type { ServerConfig } from '@tafrahq/wt-tunnel-contract/server-config';

/** The public half of the deployment's root, as the trust page shows and serves it. */
interface RootCa {
  /** DER, base64, for the Apple profile. */
  readonly derBase64: string;
  /** Domains the deployment serves, for profile and page wording. */
  readonly domains: readonly string[];
  /**
   * Download name without extension, after the label in the root's common name (the tunnel host for
   * roots `wt-tunnel` makes), else after the first domain.
   */
  readonly fileName: string;
  /** SHA-256 over the DER, colon-separated uppercase hex. */
  readonly fingerprint: string;
  /** Re-encoded from the parsed certificate, so nothing else in `ca.cert` is ever served. */
  readonly pem: string;
  /** DNS names in the name constraints' permitted subtrees. */
  readonly permitted: readonly string[];
  readonly subject: string;
  /** Days as YYYY-MM-DD, in UTC. */
  readonly validFrom: string;
  readonly validTo: string;
}

const utcDay = (date: string) => new Date(date).toISOString().split('T')[0] ?? '';

/** Throws when `ca.cert` holds no readable certificate; the config check calls it at startup. */
const readRootCa = (config: Pick<ServerConfig, 'ca' | 'domains'>): RootCa => {
  const certificate = new X509Certificate(config.ca.cert);
  return {
    derBase64: certificate.raw.toString('base64'),
    domains: config.domains,
    fileName: `wt-tunnel-ca-${rootLabel(certificate) ?? config.domains[0]}`,
    fingerprint: certificate.fingerprint256,
    pem: certificate.toString(),
    permitted: permittedDnsNames(certificate.raw),
    subject: certificate.subject.split('\n').join(', '),
    validFrom: utcDay(certificate.validFrom),
    validTo: utcDay(certificate.validTo),
  };
};

/** RFC 4122 URL namespace, the base for the profile's name-based UUIDs. */
const urlNamespace = Buffer.from('6ba7b8119dad11d180b400c04fd430c8', 'hex');
const uuidBytes = 16;
/** Byte 6 carries the version in its high nibble, byte 8 the variant in its two high bits. */
const version = { byte: 6, keep: 0x10, set: 0x50 } as const;
const variant = { byte: 8, keep: 0x40, set: 0x80 } as const;

/** A version 5 UUID: the same name always gives the same UUID. */
const uuidV5 = (name: string) => {
  const hash = createHash('sha1').update(urlNamespace).update(name).digest();
  for (const field of [version, variant]) {
    hash.writeUInt8((hash.readUInt8(field.byte) % field.keep) + field.set, field.byte);
  }
  return hash
    .subarray(0, uuidBytes)
    .toString('hex')
    .toUpperCase()
    .replace(/^(?<a>.{8})(?<b>.{4})(?<c>.{4})(?<d>.{4})(?<e>.{12})$/u, '$<a>-$<b>-$<c>-$<d>-$<e>');
};

const escapeXml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const plistString = (key: string, value: string) =>
  `<key>${key}</key><string>${escapeXml(value)}</string>`;

/**
 * An unsigned Apple configuration profile with one root certificate payload. Its UUIDs come from
 * the fingerprint, so downloading it again gives the same profile, and iOS replaces rather than
 * duplicates it.
 */
const mobileconfig = (root: RootCa) => {
  const fingerprintHex = root.fingerprint.replaceAll(':', '').toLowerCase();
  const domains = root.domains.join(', ');
  const identifier = `wt-tunnel.ca.${fingerprintHex.slice(0, uuidBytes)}`;
  const description = `Lets this device open wt-tunnel dev URLs under ${domains}. The root can vouch only for names under those domains.`;
  const name = `wt-tunnel root for ${domains}`;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '<key>PayloadContent</key>',
    '<array>',
    '<dict>',
    plistString('PayloadCertificateFileName', `${root.fileName}.crt`),
    `<key>PayloadContent</key><data>${root.derBase64}</data>`,
    plistString('PayloadDescription', description),
    plistString('PayloadDisplayName', name),
    plistString('PayloadIdentifier', `${identifier}.root`),
    plistString('PayloadType', 'com.apple.security.root'),
    plistString('PayloadUUID', uuidV5(`wt-tunnel:ca:${fingerprintHex}:root`)),
    '<key>PayloadVersion</key><integer>1</integer>',
    '</dict>',
    '</array>',
    plistString('PayloadDescription', description),
    plistString('PayloadDisplayName', name),
    plistString('PayloadIdentifier', identifier),
    '<key>PayloadRemovalDisallowed</key><false/>',
    plistString('PayloadType', 'Configuration'),
    plistString('PayloadUUID', uuidV5(`wt-tunnel:ca:${fingerprintHex}:profile`)),
    '<key>PayloadVersion</key><integer>1</integer>',
    '</dict>',
    '</plist>',
    '',
  ].join('\n');
};

export { mobileconfig, readRootCa };
export type { RootCa };
