// Decides which addresses a request may go to. The page being checked is
// untrusted: it can name any URL as its "wasm file", including ones that only
// resolve inside your network.
import { BlockList, isIP } from 'node:net';
import dns from 'node:dns';

const blocked = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) blocked.addSubnet(net, bits, 'ipv4');

// Only 2000::/3 is public unicast. These ranges inside it are not, or they
// carry an IPv4 address that would need a second look (Teredo, 6to4).
const blocked6 = new BlockList();
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) {
  blocked6.addSubnet(net, bits, 'ipv6');
}
const public6 = new BlockList();
public6.addSubnet('2000::', 3, 'ipv6');

export function isPublicAddress(ip) {
  const family = isIP(ip);
  if (family === 4) return !blocked.check(ip, 'ipv4');
  if (family === 6) return public6.check(ip, 'ipv6') && !blocked6.check(ip, 'ipv6');
  return false;
}

export class BlockedAddressError extends Error {
  constructor(host) {
    super(`${host} is not a public internet address`);
    this.code = 'BLOCKED_ADDRESS';
  }
}

const bare = (host) => host.replace(/^\[|\]$/g, '').toLowerCase();

/**
 * @param {string[]} trustedHosts hosts the user typed themselves; these may be
 *   private, because checking your own dev server is a normal thing to do.
 */
export function createGuard(trustedHosts = []) {
  const trusted = new Set(trustedHosts.map(bare));

  function checkUrl(url) {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw Object.assign(new Error(`Unsupported protocol ${url.protocol}`), { code: 'BAD_PROTOCOL' });
    }
    const host = bare(url.hostname);
    if (trusted.has(host)) return;
    // A literal address never reaches the lookup below, so test it here.
    if (isIP(host) && !isPublicAddress(host)) throw new BlockedAddressError(host);
    if (host === 'localhost' || host.endsWith('.localhost')) throw new BlockedAddressError(host);
  }

  // Runs inside the socket connect, so the address that was tested is the
  // address that gets used. Resolving first and connecting later would leave
  // room for a DNS answer that changes in between.
  function lookup(hostname, options, callback) {
    dns.lookup(hostname, options, (error, address, family) => {
      if (error) return callback(error);
      if (!trusted.has(bare(hostname))) {
        const list = Array.isArray(address) ? address.map((a) => a.address) : [address];
        if (!list.every(isPublicAddress)) return callback(new BlockedAddressError(hostname));
      }
      callback(null, address, family);
    });
  }

  return { checkUrl, lookup };
}
