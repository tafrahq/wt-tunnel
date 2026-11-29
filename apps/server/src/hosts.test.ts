import { describe, expect, it } from '@effect/vitest';
import { Hostname } from '@tafrahq/wt-tunnel-contract';

import { domainOf, parseReturnTarget } from './hosts.ts';

const domains = [Hostname.make('example.test'), Hostname.make('dev.example.test')];

describe('domainOf', () => {
  it('matches the domain itself and names under it, preferring the longest domain', () => {
    expect(domainOf('dev.example.test', domains)).toBe('dev.example.test');
    expect(domainOf('App.Feat-X.dev.example.test:443', domains)).toBe('dev.example.test');
    expect(domainOf('www.example.test', domains)).toBe('example.test');
  });

  it('does not match look-alike suffixes', () => {
    expect(domainOf('evilexample.test', domains)).toBeUndefined();
    expect(domainOf('example.test.evil.com', domains)).toBeUndefined();
  });
});

describe('the sign-in return URL (rd)', () => {
  it('accepts https URLs under a configured domain', () => {
    expect(parseReturnTarget('https://app.feat-x.dev.example.test/a?b=1#c', domains)).toStrictEqual(
      {
        domain: 'dev.example.test',
        host: 'app.feat-x.dev.example.test',
        url: 'https://app.feat-x.dev.example.test/a?b=1#c',
      },
    );
  });

  it('rejects other schemes, hosts, ports, credentials and junk', () => {
    const rejected = [
      'http://app.dev.example.test/',
      'https://evil.com/',
      'https://dev.example.test.evil.com/',
      'https://app.dev.example.test:8443/',
      'https://user:pass@app.dev.example.test/',
      'ftp://app.dev.example.test/',
      '//app.dev.example.test/',
      '/relative',
      '',
      undefined,
    ];
    for (const rd of rejected) {
      expect(parseReturnTarget(rd, domains)).toBeUndefined();
    }
  });
});
