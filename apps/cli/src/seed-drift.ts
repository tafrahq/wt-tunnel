import { X509Certificate } from 'node:crypto';

interface AllowList {
  readonly emailDomains?: readonly string[];
  readonly emails?: readonly string[];
}

/** What the deploy file says to seed a new server folder with; only text is compared. */
interface Seeds {
  readonly allow?: AllowList;
  readonly ca?: { readonly cert?: string; readonly name?: string };
  readonly domains?: readonly string[];
}

/** What the server folder's config serves. */
interface Served {
  readonly allow: AllowList;
  readonly ca: { readonly cert: string };
  readonly domains: readonly string[];
}

/** A deploy file field whose copy differs from the server folder's, and how. */
interface Drift {
  readonly field: 'allow' | 'ca' | 'domains';
  readonly message: string;
}

const listed = (values: readonly string[] | undefined) =>
  values === undefined || values.length === 0 ? '(none)' : values.join(', ');

/** The same values, in any order. */
const sameValues = (left: readonly string[] = [], right: readonly string[] = []) =>
  left.toSorted().join('\n') === right.toSorted().join('\n');

/** One field's difference, unless the deploy file leaves it out or it matches. */
const listDrift = (
  field: Drift['field'],
  name: string,
  values: {
    readonly seeded: readonly string[] | undefined;
    readonly served: readonly string[] | undefined;
  },
): readonly Drift[] =>
  values.seeded === undefined || sameValues(values.seeded, values.served)
    ? []
    : [
        {
          field,
          message: `${name}: ${listed(values.seeded)} in the deploy file, ${listed(values.served)} in the server folder`,
        },
      ];

const allowDrift = (seeds: Seeds, served: Served) =>
  seeds.allow === undefined
    ? []
    : [
        ...listDrift('allow', 'allow.emails', {
          seeded: seeds.allow.emails ?? [],
          served: served.allow.emails,
        }),
        ...listDrift('allow', 'allow.emailDomains', {
          seeded: seeds.allow.emailDomains ?? [],
          served: served.allow.emailDomains,
        }),
      ];

const fingerprint = (pem: string) => new X509Certificate(pem).fingerprint256;

/**
 * The root the deploy file names, against the one the server folder holds: `ca.cert` by
 * fingerprint, given the file's text (undefined when it cannot be read), and `ca.name` by the label
 * in the root's name.
 */
const rootDrift = (seeds: Seeds, served: Served, seededCert?: string) => {
  const { cert, name } = seeds.ca ?? {};
  const certDrift =
    cert === undefined ||
    (seededCert !== undefined && fingerprint(seededCert) === fingerprint(served.ca.cert))
      ? []
      : [
          {
            field: 'ca' as const,
            message: `ca.cert: ${cert} is not the root in the server folder`,
          },
        ];
  const label = `CN=wt-tunnel root (${name ?? ''})`;
  const nameDrift =
    name === undefined || new X509Certificate(served.ca.cert).subject.includes(label)
      ? []
      : [
          {
            field: 'ca' as const,
            message: `ca.name: ${name} is not the label of the root in the server folder`,
          },
        ];
  return [...certDrift, ...nameDrift];
};

/**
 * Where the deploy file's copies of what seeds a new server folder differ from the folder's config,
 * which decides what the server does. Fields the deploy file leaves out are not compared.
 */
const seedDrift = (seeds: Seeds, served: Served, seededCert?: string): readonly Drift[] => [
  ...listDrift('domains', 'domains', { seeded: seeds.domains, served: served.domains }),
  ...allowDrift(seeds, served),
  ...rootDrift(seeds, served, seededCert),
];

export { seedDrift };
export type { Drift };
