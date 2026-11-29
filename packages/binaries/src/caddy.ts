import type { Pin } from './install.ts';

const caddyVersion = '2.11.7';

const caddyTarball = (target: string, sha256: string) => ({
  sha256,
  url: `https://github.com/caddyserver/caddy/releases/download/v${caddyVersion}/caddy_${caddyVersion}_${target}.tar.gz`,
});

/**
 * SHA-256 of each tarball, computed after it matched the SHA-512 in the release's
 * caddy_2.11.7_checksums.txt. The image's Dockerfile (docker/Dockerfile) copies Caddy from the
 * image of the same version.
 */
const caddyPin: Pin = {
  name: 'caddy',
  tarballs: {
    'darwin-arm64': caddyTarball(
      'mac_arm64',
      'cda3030e5d5b13eb9f0b6fb541037f633bddd958c070c5f561d7a5cccb581665',
    ),
    'darwin-x64': caddyTarball(
      'mac_amd64',
      '110c53e5c093e4cfce6eda787f94f23bef913c309f620fab26b4f678031841ad',
    ),
    'linux-arm64': caddyTarball(
      'linux_arm64',
      'd8fc6d179a5d283028a472a5618564f6ad8a86fed513e64f032b3b0b7cc45e42',
    ),
    'linux-x64': caddyTarball(
      'linux_amd64',
      '727b91701a392de6ebc5027509f548bf39979e5216340d0faed8fa5e69c84f8b',
    ),
  },
  version: caddyVersion,
};

export { caddyPin };
