import { describe, expect, it } from 'vitest';

import { assets, productionHost, stageDeployment } from '../deployment.ts';

const production = { WT_SITE_PRODUCTION: '1' };

describe('the prod stage', () => {
  it('refuses to run unless WT_SITE_PRODUCTION=1 is set', () => {
    expect(() => stageDeployment('prod', {})).toThrow(/WT_SITE_PRODUCTION=1/u);
    expect(() => stageDeployment('prod', { WT_SITE_PRODUCTION: 'true' })).toThrow(
      /WT_SITE_PRODUCTION=1/u,
    );
  });

  it('serves the production host only, indexable', () => {
    const { build, worker } = stageDeployment('prod', production);
    expect(productionHost).toBe('wt.tafrahq.com');
    expect(worker).toStrictEqual({
      domain: 'wt.tafrahq.com',
      name: 'wt-tunnel-website-prod',
      workersDev: false,
    });
    expect(build.outdir).toBe('dist/prod');
    expect(build.env).toStrictEqual({
      WT_SITE_ORIGIN: 'https://wt.tafrahq.com/',
      WT_SITE_STAGE: 'prod',
    });
  });

  it('builds for the production origin even when WT_SITE_ORIGIN is set', () => {
    const { build } = stageDeployment('prod', {
      ...production,
      WT_SITE_ORIGIN: 'https://preview.example.com/',
    });
    expect(build.env.WT_SITE_ORIGIN).toBe('https://wt.tafrahq.com/');
  });
});

describe('the other stages', () => {
  it.each([
    ['preview', 'wt-tunnel-website'],
    ['pr-42', 'wt-tunnel-website-pr-42'],
    ['live_alice', 'wt-tunnel-website-live-alice'],
  ])('keep %s on workers.dev with no domain, as %s', (stage, name) => {
    const { build, worker } = stageDeployment(stage, production);
    expect(worker).toStrictEqual({ name, workersDev: true });
    expect(build.outdir).toBe('dist/preview');
    expect(build.env.WT_SITE_STAGE).toBe(stage);
  });

  it('pass a preview origin to the build', () => {
    const { build } = stageDeployment('preview', { WT_SITE_ORIGIN: 'https://preview.example.com' });
    expect(build.env.WT_SITE_ORIGIN).toBe('https://preview.example.com/');
  });

  it.each(['', 'Prod', "pr-1'; rm -rf /", 'a b', '-x', 'x'.repeat(41)])(
    'refuse the stage %j, which is not a valid Worker name',
    (stage) => {
      expect(() => stageDeployment(stage, {})).toThrow(/Stage/u);
    },
  );

  it('serve / from index.html and 404.html for every other path', () => {
    expect(assets).toStrictEqual({
      htmlHandling: 'auto-trailing-slash',
      notFoundHandling: '404-page',
    });
  });
});
