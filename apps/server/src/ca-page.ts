import type { IncomingMessage } from 'node:http';

import { faviconLink } from './brand.ts';
import { escapeHtml, header, status } from './reply.ts';
import type { Reply } from './reply.ts';
import { mobileconfig } from './root-ca.ts';
import type { RootCa } from './root-ca.ts';

const caPath = '/ca';
/** Five minutes: long enough to spare the service, short enough to pick up a new root soon. */
const cacheControl = 'public, max-age=300';

type Platform = 'android' | 'firefox' | 'ios' | 'linux' | 'macos' | 'windows';

interface Guide {
  readonly html: (file: string) => string;
  readonly platform: Platform;
  readonly title: string;
}

const code = (text: string) => `<pre><code>${escapeHtml(text)}</code></pre>`;
const steps = (items: readonly string[]) =>
  `<ol>${items.map((item) => `<li>${item}</li>`).join('')}</ol>`;

/** One section per platform, in the order shown after the visitor's own. */
const guides: readonly Guide[] = [
  {
    html: (file) =>
      `<p>In Terminal, from the folder you downloaded it to:</p>${code(`sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain ${file}`)}<p>Or with Keychain Access:</p>${steps(['Double-click the downloaded file. Keychain Access adds it to a keychain.', 'Find the certificate in Keychain Access and open it.', 'Expand <b>Trust</b> and set <b>When using this certificate</b> to <b>Always Trust</b>.', 'Close the window and enter your password.'])}`,
    platform: 'macos',
    title: 'macOS',
  },
  {
    html: () =>
      steps([
        'In Safari, open <a href="/ca.mobileconfig">the configuration profile</a> and allow the download.',
        'Open <b>Settings</b> and tap <b>Profile Downloaded</b>, then <b>Install</b>.',
        'Go to <b>Settings</b> &gt; <b>General</b> &gt; <b>About</b> &gt; <b>Certificate Trust Settings</b> and turn on full trust for the wt-tunnel root.',
      ]),
    platform: 'ios',
    title: 'iPhone and iPad',
  },
  {
    html: () =>
      steps([
        'Download <a href="/ca.crt">the certificate</a>.',
        'Open <b>Settings</b> &gt; <b>Security</b> (on some phones <b>Security and privacy</b> &gt; <b>More security settings</b>) &gt; <b>Encryption &amp; credentials</b> &gt; <b>Install a certificate</b> &gt; <b>CA certificate</b>.',
        'Accept the warning and pick the downloaded file.',
      ]),
    platform: 'android',
    title: 'Android',
  },
  {
    html: (file) =>
      `<p>In an administrator Command Prompt, from the download folder:</p>${code(`certutil -addstore -f Root ${file}`)}<p>Without administrator rights, <code>certutil -user -addstore Root ${escapeHtml(file)}</code> trusts it for your account only. Or open the file, select <b>Install Certificate</b>, and place it in <b>Trusted Root Certification Authorities</b>.</p>`,
    platform: 'windows',
    title: 'Windows',
  },
  {
    html: (file) =>
      `<p>Debian and Ubuntu:</p>${code(`sudo cp ${file} /usr/local/share/ca-certificates/\nsudo update-ca-certificates`)}<p>Fedora and RHEL:</p>${code(`sudo cp ${file} /etc/pki/ca-trust/source/anchors/\nsudo update-ca-trust`)}<p>Chrome and Chromium on Linux read their own store. With <code>certutil</code> from libnss3-tools or nss-tools:</p>${code(`certutil -d sql:$HOME/.pki/nssdb -A -t C,, -n wt-tunnel -i ${file}`)}`,
    platform: 'linux',
    title: 'Linux',
  },
  {
    html: () =>
      `<p>Firefox keeps its own store. On Windows and macOS it also trusts the system's roots by default; on Linux, import the file:</p>${steps(['Open <b>Settings</b> &gt; <b>Privacy &amp; Security</b> &gt; <b>Certificates</b> &gt; <b>View Certificates</b>.', 'On <b>Authorities</b>, select <b>Import</b> and pick the downloaded file.', 'Tick <b>Trust this CA to identify websites</b>.'])}`,
    platform: 'firefox',
    title: 'Firefox',
  },
];

/** IPads asking for desktop sites say Macintosh; they find their section second. */
const platformOf = (userAgent: string): Platform | undefined => {
  if (/iPhone|iPad|iPod/u.test(userAgent)) {
    return 'ios';
  }
  if (/Android/u.test(userAgent)) {
    return 'android';
  }
  if (/Windows/u.test(userAgent)) {
    return 'windows';
  }
  if (/Macintosh|Mac OS X/u.test(userAgent)) {
    return 'macos';
  }
  return /Linux|X11|CrOS/u.test(userAgent) ? 'linux' : undefined;
};

/** The visitor's platform first, then Firefox if they use it on a desktop, then the rest. */
const guideOrder = (userAgent: string): readonly Guide[] => {
  const platform = platformOf(userAgent);
  const desktopFirefox =
    /Firefox\//u.test(userAgent) && platform !== 'ios' && platform !== 'android';
  const rank = (guide: Guide) => {
    if (guide.platform === platform) {
      return 0;
    }
    return guide.platform === 'firefox' && desktopFirefox
      ? 1
      : guides.indexOf(guide) + guides.length;
  };
  return guides.toSorted((left, right) => rank(left) - rank(right));
};

const style =
  'body{font:16px/1.5 system-ui,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem}pre{background:#f3f3f3;padding:.6rem;overflow-x:auto;white-space:pre-wrap;word-break:break-all}dt{font-weight:600}dd{margin:0 0 .6rem}.button{display:inline-block;padding:.6rem 1rem;background:#1f6feb;color:#fff;border-radius:6px;text-decoration:none;margin:0 .5rem .5rem 0}';

const constraintsHtml = (root: RootCa) =>
  root.permitted.length === 0
    ? '<dd>None. This root could vouch for any name; do not trust it.</dd>'
    : `<dd>${root.permitted.map((name) => `<code>${escapeHtml(name)}</code>`).join(', ')}</dd><dd>This root can only vouch for names under these domains. Trusting it does not let anyone impersonate any other site.</dd>`;

const caPage = (root: RootCa, userAgent: string) => {
  const file = `${root.fileName}.crt`;
  const sections = guideOrder(userAgent)
    .map(
      (guide) =>
        `<section id="${guide.platform}"><h3>${guide.title}</h3>${guide.html(file)}</section>`,
    )
    .join('');
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">${faviconLink}<title>Trust this deployment's certificate</title><style>${style}</style><h1>Trust this deployment's certificate</h1><p>Dev URLs under ${root.domains.map((domain) => `<code>${escapeHtml(domain)}</code>`).join(', ')} use certificates from this deployment's own root, so that no worktree name shows up in public Certificate Transparency logs. Install the root once on each device that opens them.</p><p><a class="button" href="/ca.crt" download="${escapeHtml(file)}">Download ${escapeHtml(file)}</a><a class="button" href="/ca.mobileconfig">iPhone and iPad profile</a></p><h2>The root</h2><dl><dt>Subject</dt><dd>${escapeHtml(root.subject)}</dd><dt>Valid</dt><dd>${root.validFrom} to ${root.validTo}</dd><dt>SHA-256 fingerprint</dt><dd><code>${root.fingerprint}</code></dd><dt>Permitted names</dt>${constraintsHtml(root)}</dl><p>Check that the fingerprint your device shows matches the one above before you trust it.</p><h2>Install it</h2>${sections}<h2>Then restart the browser</h2><p>Quit and reopen the browser so it reads the new root.</p>\n`;
};

const download = (body: string, contentType: string, fileName: string): Reply => ({
  body,
  headers: {
    'cache-control': cacheControl,
    'content-disposition': `attachment; filename="${fileName}"`,
    'content-type': contentType,
    'x-content-type-options': 'nosniff',
  },
  status: status.ok,
});

/** The public trust routes on the sign-in host, or undefined for any other path. */
const caRoute = (request: IncomingMessage, path: string, root: RootCa): Reply | undefined => {
  switch (path) {
    case caPath: {
      return {
        body: caPage(root, header(request, 'user-agent') ?? ''),
        headers: {
          'cache-control': cacheControl,
          'content-type': 'text/html; charset=utf-8',
          vary: 'User-Agent',
        },
        status: status.ok,
      };
    }
    case '/ca.crt': {
      return download(root.pem, 'application/x-x509-ca-cert', `${root.fileName}.crt`);
    }
    case '/ca.mobileconfig': {
      return download(
        mobileconfig(root),
        'application/x-apple-aspen-config',
        `${root.fileName}.mobileconfig`,
      );
    }
    default: {
      return undefined;
    }
  }
};

export { caPath, caRoute };
