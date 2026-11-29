import { X509Certificate, createPrivateKey, createPublicKey } from 'node:crypto';

import { Option } from 'effect';

/** A DER tag and its contents. Tags in an X.509 certificate fit in one byte. */
interface Tlv {
  readonly tag: number;
  readonly value: Buffer;
}

const der = {
  contextZero: 0xa0,
  dnsName: 0x82,
  extensions: 0xa3,
  longLengthFlag: 0x80,
  octetString: 0x04,
  oid: 0x06,
} as const;
const headerBytes = 2;
/** 2.5.29.30, id-ce-nameConstraints. */
const nameConstraintsOid = Buffer.from('551d1e', 'hex');

/** The TLV starting at `at`, and where the next one starts. */
const readTlv = (bytes: Buffer, at: number) => {
  const tag = bytes.readUInt8(at);
  const short = bytes.readUInt8(at + 1);
  const lengthBytes = short >= der.longLengthFlag ? short - der.longLengthFlag : 0;
  const length = lengthBytes === 0 ? short : bytes.readUIntBE(at + headerBytes, lengthBytes);
  const start = at + headerBytes + lengthBytes;
  return { next: start + length, tlv: { tag, value: bytes.subarray(start, start + length) } };
};

/** The TLVs packed one after another in `bytes`. */
const readTlvs = (bytes: Buffer): readonly Tlv[] => {
  const tlvs: Tlv[] = [];
  for (let at = 0; at + headerBytes <= bytes.length;) {
    const { next, tlv } = readTlv(bytes, at);
    tlvs.push(tlv);
    at = next;
  }
  return tlvs;
};

const firstValue = (bytes: Buffer) => readTlvs(bytes)[0]?.value ?? Buffer.alloc(0);

/** The name constraints extension's value, or undefined when the certificate has none. */
const nameConstraints = (certificate: Buffer) => {
  const tbs = firstValue(firstValue(certificate));
  const wrapper = readTlvs(tbs).find(({ tag }) => tag === der.extensions);
  const extensions = readTlvs(firstValue(wrapper?.value ?? Buffer.alloc(0)));
  const fields = extensions
    .map(({ value }) => readTlvs(value))
    .find(([id]) => id?.tag === der.oid && id.value.equals(nameConstraintsOid));
  return fields?.findLast(({ tag }) => tag === der.octetString)?.value;
};

/** `NameConstraints ::= SEQUENCE { permittedSubtrees [0] GeneralSubtrees OPTIONAL, ... }`. */
const permittedDnsNames = (certificate: Buffer): readonly string[] => {
  const constraints = nameConstraints(certificate);
  const permitted =
    constraints === undefined
      ? undefined
      : readTlvs(firstValue(constraints)).find(({ tag }) => tag === der.contextZero);
  return readTlvs(permitted?.value ?? Buffer.alloc(0))
    .map(({ value }) => readTlvs(value)[0])
    .filter((name) => name?.tag === der.dnsName)
    .map((name) => name?.value.toString('ascii') ?? '');
};

/**
 * The subject's common name a wt-tunnel root carries. The label is only a name; the constraints
 * decide what the root may sign.
 */
const rootCommonName = (label: string) => `wt-tunnel root (${label})`;

/**
 * The label in a wt-tunnel root's common name, or undefined for another subject. Only DNS-name
 * characters, since the trust page puts it in a download's file name.
 */
const rootLabel = (certificate: X509Certificate) =>
  /^CN=wt-tunnel root \((?<label>[a-z0-9.-]+)\)$/mu.exec(certificate.subject)?.groups?.label;

/**
 * Whether a DNS name constraint covers `name`. Without a leading dot it covers the name itself and
 * every name under it; with one, only the names under it.
 */
const constraintCovers = (constraint: string, name: string) =>
  constraint.startsWith('.')
    ? name.endsWith(constraint)
    : name === constraint || name.endsWith(`.${constraint}`);

const spki = (key: ReturnType<typeof createPublicKey>) =>
  key.export({ format: 'der', type: 'spki' });

const keyMatches = (certificate: X509Certificate, keyPem: string) => {
  try {
    return spki(createPublicKey(createPrivateKey(keyPem))).equals(spki(certificate.publicKey));
  } catch {
    return false;
  }
};

const parseCertificate = Option.liftThrowable((pem: string) => new X509Certificate(pem));

/**
 * What makes a root unusable for these domains: a certificate that does not parse, no name
 * constraints, a domain they do not cover, or a key that is not the certificate's. Empty when the
 * root is fine. It reads the constraints the way the trust page does.
 */
const rootProblems = (input: {
  readonly cert: string;
  readonly domains: readonly string[];
  readonly key: string;
}): readonly string[] => {
  const parsed = parseCertificate(input.cert);
  if (Option.isNone(parsed)) {
    return ['ca.cert is not a readable certificate'];
  }
  const certificate = parsed.value;
  const permitted = permittedDnsNames(certificate.raw);
  const uncovered = input.domains.filter(
    (domain) => !permitted.some((constraint) => constraintCovers(constraint, domain)),
  );
  return [
    ...(permitted.length === 0
      ? ['ca.cert has no DNS name constraints, so it could vouch for any site']
      : []),
    ...(permitted.length > 0 && uncovered.length > 0
      ? [
          `ca.cert's name constraints (${permitted.join(', ')}) do not cover ${uncovered.join(', ')}`,
        ]
      : []),
    ...(keyMatches(certificate, input.key) ? [] : ['ca.key is not the key of ca.cert']),
  ];
};

export { permittedDnsNames, rootCommonName, rootLabel, rootProblems };
