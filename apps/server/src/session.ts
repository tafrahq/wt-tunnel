import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

import type { Hostname } from '@tafrahq/wt-tunnel-contract';

const sessionCookieName = 'wt_session';
/** Seven days. */
const sessionSeconds = 604_800;
const codeMillis = 60_000;
const codeBytes = 32;
const cookieParts = 3;

/** What a cookie is bound to: the auth secret and one dev domain. */
interface SessionKey {
  readonly domain: Hostname;
  readonly secret: string;
}

const millisPerSecond = 1000;

/**
 * The MAC covers the dev domain too, so a cookie minted for one dev domain does not verify on
 * another even when a browser is tricked into sending it there.
 */
const mac = ({ domain, secret }: SessionKey, emailPart: string, expiry: string) =>
  createHmac('sha256', secret)
    .update(`${sessionCookieName}|${domain}|${emailPart}|${expiry}`)
    .digest('base64url');

/**
 * `wt_session` value: `base64url(email) "." expiry "." base64url(HMAC-SHA256(authSecret,
 * "wt_session|" domain "|" base64url(email) "|" expiry))`, expiry in Unix seconds.
 */
const mintSession = (key: SessionKey, email: string, nowMillis: number) => {
  const emailPart = Buffer.from(email, 'utf8').toString('base64url');
  const expiry = String(Math.floor(nowMillis / millisPerSecond) + sessionSeconds);
  return `${emailPart}.${expiry}.${mac(key, emailPart, expiry)}`;
};

const sameText = (left: string, right: string) => {
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
};

/** The email the cookie was minted for, when its MAC matches this key and it has not expired. */
const verifySession = (key: SessionKey, value: string, nowMillis: number) => {
  const parts = value.split('.');
  const [emailPart = '', expiry = '', signature = ''] = parts;
  const valid =
    parts.length === cookieParts &&
    /^\d+$/u.test(expiry) &&
    sameText(signature, mac(key, emailPart, expiry)) &&
    Number(expiry) * millisPerSecond > nowMillis;
  const email = valid ? Buffer.from(emailPart, 'base64url').toString('utf8') : '';
  return email === '' ? undefined : email;
};

const cookieAttributes = (domain: Hostname) =>
  `Domain=${domain}; Path=/; HttpOnly; Secure; SameSite=Lax`;

const sessionSetCookie = (value: string, domain: Hostname) =>
  `${sessionCookieName}=${value}; Max-Age=${sessionSeconds}; ${cookieAttributes(domain)}`;

const sessionClearCookie = (domain: Hostname) =>
  `${sessionCookieName}=; Max-Age=0; ${cookieAttributes(domain)}`;

const sessionPrefix = `${sessionCookieName}=`;

const cookiePairs = (cookieHeader: string | undefined) =>
  (cookieHeader ?? '').split(';').map((pair) => pair.trim());

/** A Cookie header's pairs other than `wt_session`, joined again; empty when none are left. */
const cookiesWithoutSession = (cookieHeader: string | undefined) =>
  cookiePairs(cookieHeader)
    .filter((pair) => pair !== '' && !pair.startsWith(sessionPrefix))
    .join('; ');

/** Every `wt_session` value in a Cookie header; a stale one may sit beside a fresh one. */
const sessionCookieValues = (cookieHeader: string | undefined) =>
  cookiePairs(cookieHeader)
    .filter((pair) => pair.startsWith(sessionPrefix))
    .map((pair) => pair.slice(sessionPrefix.length));

interface Grant {
  readonly domain: Hostname;
  readonly email: string;
  readonly host: Hostname;
  /** Where `/_wt/callback` sends the browser once the cookie is set. */
  readonly url: string;
}

interface CodeStore {
  readonly issue: (grant: Grant, nowMillis: number) => string;
  /** The grant behind an unexpired code; the code is gone afterwards either way. */
  readonly redeem: (code: string, nowMillis: number) => Grant | undefined;
}

/** One-time codes in memory: random, single use, valid for 60 seconds. */
const createCodeStore = (): CodeStore => {
  const codes = new Map<string, Grant & { readonly expiresAt: number }>();
  return {
    issue: (grant, nowMillis) => {
      for (const [code, entry] of codes) {
        if (entry.expiresAt <= nowMillis) {
          codes.delete(code);
        }
      }
      const code = randomBytes(codeBytes).toString('base64url');
      codes.set(code, { ...grant, expiresAt: nowMillis + codeMillis });
      return code;
    },
    redeem: (code, nowMillis) => {
      const entry = codes.get(code);
      codes.delete(code);
      return entry === undefined || entry.expiresAt <= nowMillis ? undefined : entry;
    },
  };
};

export {
  cookiesWithoutSession,
  createCodeStore,
  mintSession,
  sessionClearCookie,
  sessionCookieValues,
  sessionSeconds,
  sessionSetCookie,
  verifySession,
};
export type { CodeStore, Grant, SessionKey };
