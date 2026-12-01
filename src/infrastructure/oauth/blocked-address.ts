import { BlockList } from 'net';

/** Addresses a metadata document must never be fetched from (loopback, private, link-local / cloud metadata …). */
const BLOCKED = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const) {
  BLOCKED.addSubnet(net, prefix, 'ipv4');
}
for (const [net, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  BLOCKED.addSubnet(net, prefix, 'ipv6');
}

/**
 * IPv4-mapped IPv6 addresses (::ffff:a.b.c.d) are refused outright. They are not in BLOCKED as ::ffff:0:0/96 because
 * Node's BlockList also matches plain IPv4 addresses against such a rule — that refused every IPv4 host.
 */
const IPV4_MAPPED = /^::ffff:/i;

export const isBlockedAddress = (address: string, family: number): boolean =>
  family === 6 ? IPV4_MAPPED.test(address) || BLOCKED.check(address, 'ipv6') : BLOCKED.check(address, 'ipv4');
