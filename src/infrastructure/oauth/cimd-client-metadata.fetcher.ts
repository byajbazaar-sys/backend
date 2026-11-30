import { Injectable } from '@nestjs/common';
import axios from 'axios';
import { lookup as dnsLookup, LookupAddress } from 'dns';
import { Agent } from 'https';
import { BlockList, isIP, LookupFunction } from 'net';

import { IOAuthClientMetadataFetcher } from '../../application';

const MAX_BYTES = 64 * 1024;
const TIMEOUT_MS = 5_000;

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
  ['::ffff:0:0', 96],
  ['64:ff9b::', 96],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  BLOCKED.addSubnet(net, prefix, 'ipv6');
}

const blocked = (address: string, family: number): boolean => BLOCKED.check(address, family === 6 ? 'ipv6' : 'ipv4');

/**
 * Resolves like dns.lookup, but refuses non-public addresses. It runs when the socket connects, so the address
 * checked is the address used (no DNS rebinding between a check and the request).
 */
const publicOnlyLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, '', 4);
    const list = addresses as unknown as LookupAddress[];
    if (!list.length || list.some((a) => blocked(a.address, a.family))) {
      return callback(new Error(`Refusing to fetch from a non-public address (${hostname})`), '', 4);
    }
    if ((options as { all?: boolean }).all) {
      return (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, list);
    }
    callback(null, list[0].address, list[0].family);
  });
};

const agent = new Agent({ lookup: publicOnlyLookup, keepAlive: false });

/**
 * Reads a Client ID Metadata Document from the client_id URL (draft-ietf-oauth-client-id-metadata-document; ChatGPT
 * publishes one at https://chatgpt.com/oauth/client.json). Guarded against server-side request forgery: https only,
 * host names only (no IP literals), public addresses only, no redirects, at most 64 KB, 5 seconds.
 */
@Injectable()
export class CimdClientMetadataFetcher implements IOAuthClientMetadataFetcher {
  async fetch(url: string): Promise<{ document: Record<string, unknown>; maxAgeSeconds: number | null }> {
    const target = new URL(url);
    if (target.protocol !== 'https:' || target.username || target.password || target.hash) {
      throw new Error('Client metadata documents must be plain https URLs');
    }
    if (isIP(target.hostname.replace(/^\[|\]$/g, ''))) throw new Error('Client metadata URLs must use a host name');

    const response = await axios.get<string>(target.toString(), {
      httpsAgent: agent,
      proxy: false,
      timeout: TIMEOUT_MS,
      maxRedirects: 0,
      maxContentLength: MAX_BYTES,
      maxBodyLength: MAX_BYTES,
      responseType: 'text',
      transformResponse: (data: string) => data,
      headers: { Accept: 'application/json', 'User-Agent': 'ByajBazaar-OAuth/1.0' },
      validateStatus: (status) => status === 200,
    });
    let document: unknown;
    try {
      document = JSON.parse(response.data);
    } catch {
      throw new Error('The client metadata document is not JSON');
    }
    if (!document || typeof document !== 'object' || Array.isArray(document)) {
      throw new Error('The client metadata document is not a JSON object');
    }
    const cacheControl = String(response.headers['cache-control'] ?? '');
    const maxAge = /(?:^|,)\s*max-age=(\d+)/i.exec(cacheControl)?.[1];
    return {
      document: document as Record<string, unknown>,
      maxAgeSeconds: /no-store|no-cache/i.test(cacheControl) ? 0 : maxAge ? Number(maxAge) : null,
    };
  }
}
