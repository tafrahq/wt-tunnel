import { defineConfig } from 'tsdown';

/**
 * Builds the CLI entry into dist/bin.js; dependencies stay external and are installed with the
 * package.
 */
const config = defineConfig({
  clean: true,
  // The workspace packages are never published, so they are compiled in; third-party deps stay external.
  deps: { alwaysBundle: ['@tafrahq/wt-tunnel-binaries', '@tafrahq/wt-tunnel-contract'] },
  entry: ['./src/bin.ts'],
  fixedExtension: false,
  format: 'esm',
  outDir: 'dist',
  platform: 'node',
  sourcemap: true,
  target: 'node26',
  unbundle: true,
});

export default config;
