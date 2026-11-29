import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

/*
 * Kept apart from vite.config.ts, so the unit tests load neither the prerender nor the Tailwind
 * plugin. test/build.test.ts runs the real build with both.
 */
export default defineConfig({
  resolve: {
    alias: {
      // The prerender plugin provides this module to the server entry; tests use a stand-in.
      'virtual:@effect/ui/document': fileURLToPath(new URL('test/document.ts', import.meta.url)),
    },
  },
  test: { include: ['test/**/*.test.ts'], testTimeout: 60_000 },
});
