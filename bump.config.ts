// fallow-ignore-file coverage-gaps -- bumpp loads it for nub run release; nothing imports it
import { readFile, writeFile } from 'node:fs/promises';

import { defineConfig } from 'bumpp';

const changelog = 'CHANGELOG.md';
const unreleased = '\n## Unreleased\n';

// Checked as the config loads, so a release without notes stops before bumpp changes any file.
const notes = await readFile(changelog, 'utf8');
if (!notes.includes(unreleased)) {
  throw new Error(`${changelog} has no "## Unreleased" section to release`);
}

/** Turns the `## Unreleased` heading into `## X.Y.Z - YYYY-MM-DD`. */
const datedChangelog = async (version: string) => {
  const [date] = new Date().toISOString().split('T');
  const text = await readFile(changelog, 'utf8');
  await writeFile(changelog, text.replace(unreleased, `\n## ${version} - ${date}\n`));
};

/**
 * `nub run release`: asks for the version, sets it in the three published packages, dates the
 * CHANGELOG's Unreleased section, then commits, tags `vX.Y.Z` and pushes, which starts the release
 * workflow.
 */
export default defineConfig({
  all: true,
  commit: 'Release %s',
  execute: async ({ state }) => {
    await datedChangelog(state.newVersion);
  },
  files: ['apps/client/package.json', 'apps/cli/package.json', 'apps/server/package.json'],
  push: true,
  tag: 'v%s',
});
