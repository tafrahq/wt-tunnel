import type { Pin } from './install.ts';

const frpVersion = '0.71.1';

/** Node's `process.arch` names to Go's, which frp's release names use. */
const goArch = { arm64: 'arm64', x64: 'amd64' } as const;

/** From the release's frp_sha256_checksums.txt. A tarball that does not match is never unpacked. */
const frpTarballs = [
  ['darwin', 'x64', '8acb59b6fb998cc8d209d1373d90bf70fa5ec3efeb4dfbc7bda6ce3abd78cb45'],
  ['darwin', 'arm64', 'd15d0324b99e14619c9aa46e37f6db588c06a09be4bc6f7948890b6b61077842'],
  ['linux', 'x64', '1d9875210972a5d1a62b2dc4c48df45ab0af05d3ca1b5e494a014428259df803'],
  ['linux', 'arm64', '8edf590b0c396fa42f9c147121a76af83cfc2002b08f5aef0ea1008c43482019'],
] as const;

/**
 * One frp tarball holds both frpc and frps, so the client's frpc and the server's frps come from
 * one pinned release.
 */
const frpPin = (name: 'frpc' | 'frps'): Pin => ({
  name,
  tarballs: Object.fromEntries(
    frpTarballs.map(([platform, arch, sha256]) => [
      `${platform}-${arch}`,
      {
        sha256,
        url: `https://github.com/fatedier/frp/releases/download/v${frpVersion}/frp_${frpVersion}_${platform}_${goArch[arch]}.tar.gz`,
      },
    ]),
  ),
  version: frpVersion,
});

export { frpPin };
