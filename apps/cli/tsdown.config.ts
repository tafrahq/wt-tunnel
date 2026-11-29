import { defineConfig } from 'tsdown';

/**
 * Builds the CLI into dist/bin.js and the Alchemy stack into dist/stack.js, which the CLI hands to
 * the bundled `alchemy` binary. Dependencies stay external and are installed with the package.
 */
const config = defineConfig({
  clean: true,
  // The contract package is workspace-only, so it is compiled in; third-party deps stay external.
  deps: { alwaysBundle: ['@tafrahq/wt-tunnel-contract'] },
  entry: ['./src/bin.ts', './src/stack.ts'],
  fixedExtension: false,
  format: 'esm',
  outDir: 'dist',
  platform: 'node',
  sourcemap: true,
  target: 'node26',
  unbundle: true,
});

export default config;
