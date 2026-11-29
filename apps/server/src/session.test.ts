import { describe, expect, it } from '@effect/vitest';
import { Hostname } from '@tafrahq/wt-tunnel-contract';

import {
  createCodeStore,
  mintSession,
  sessionCookieValues,
  sessionSetCookie,
  verifySession,
} from './session.ts';

const secret = 'test-auth-secret-0123456789abcdefghijklmnop';
const domain = Hostname.make('dev.example.test');
const key = { domain, secret };
const now = Date.UTC(2026, 9, 28);
const week = 7 * 24 * 60 * 60 * 1000;

describe('the wt_session cookie', () => {
  it('verifies to the email it was minted for', () => {
    const value = mintSession(key, 'someone@example.com', now);
    expect(verifySession(key, value, now + week - 1000)).toBe('someone@example.com');
  });

  it('expires after seven days', () => {
    const value = mintSession(key, 'someone@example.com', now);
    expect(verifySession(key, value, now + week)).toBeUndefined();
  });

  it('rejects a changed email, expiry or signature', () => {
    const [emailPart, expiry, signature] = mintSession(key, 'a@example.com', now).split('.');
    const otherEmail = Buffer.from('b@example.com').toString('base64url');
    const variants = [
      `${otherEmail}.${expiry}.${signature}`,
      `${emailPart}.${Number(expiry) + week}.${signature}`,
      `${emailPart}.${expiry}.${signature?.slice(0, -2)}AA`,
      `${emailPart}.${expiry}`,
      '',
    ];
    for (const variant of variants) {
      expect(verifySession(key, variant, now)).toBeUndefined();
    }
  });

  it('does not verify on another dev domain or under another secret', () => {
    const value = mintSession(key, 'someone@example.com', now);
    expect(
      verifySession({ domain: Hostname.make('other.example.test'), secret }, value, now),
    ).toBeUndefined();
    expect(verifySession({ domain, secret: `${secret}x` }, value, now)).toBeUndefined();
  });

  it('is set on the dev domain for seven days, HttpOnly, Secure and SameSite=Lax', () => {
    expect(sessionSetCookie('v', domain)).toBe(
      'wt_session=v; Max-Age=604800; Domain=dev.example.test; Path=/; HttpOnly; Secure; SameSite=Lax',
    );
  });

  it('reads every wt_session value from a Cookie header', () => {
    expect(sessionCookieValues('a=1; wt_session=old; wt_session=new;x=2')).toStrictEqual([
      'old',
      'new',
    ]);
    expect(sessionCookieValues('a=1')).toStrictEqual([]);
  });
});

describe('one-time codes', () => {
  const grant = {
    domain,
    email: 'someone@example.com',
    host: Hostname.make('app.feat-x.dev.example.test'),
    url: 'https://app.feat-x.dev.example.test/',
  };

  it('redeem once', () => {
    const codes = createCodeStore();
    const code = codes.issue(grant, now);
    expect(codes.redeem(code, now + 1000)).toMatchObject(grant);
    expect(codes.redeem(code, now + 1000)).toBeUndefined();
  });

  it('expire after 60 seconds', () => {
    const codes = createCodeStore();
    const code = codes.issue(grant, now);
    expect(codes.redeem(code, now + 60_000)).toBeUndefined();
  });

  it('are unguessable and distinct', () => {
    const codes = createCodeStore();
    const first = codes.issue(grant, now);
    expect(first).toMatch(/^[\w-]{43}$/u);
    expect(codes.issue(grant, now)).not.toBe(first);
  });
});
