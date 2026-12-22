const ends = (...suffixes) => (host) => suffixes.some((s) => host === s || host.endsWith(`.${s}`));
const server = (pattern) => (_, headers) => pattern.test(headers.server ?? '');
const either = (...tests) => (host, headers) => tests.some((t) => t(host, headers));

// Order matters: a named platform beats the generic server behind it.
export const detectors = [
  ['itch', ends('itch.io', 'itch.zone', 'hwcdn.net')],
  ['github-pages', either(ends('github.io'), server(/^GitHub\.com$/i))],
  ['netlify', either(ends('netlify.app'), server(/^Netlify/i), (_, h) => 'x-nf-request-id' in h)],
  ['vercel', either(ends('vercel.app'), server(/^Vercel$/i), (_, h) => 'x-vercel-id' in h)],
  ['cloudflare-pages', ends('pages.dev')],
  ['firebase', ends('web.app', 'firebaseapp.com')],
  ['nginx', server(/nginx|openresty/i)],
  ['apache', server(/apache|litespeed/i)],
  ['caddy', server(/^caddy/i)],
];
