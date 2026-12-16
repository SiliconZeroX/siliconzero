import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

// Use the pinned examples lockfile and a public client. No transport for wallet requests.
const require = createRequire(new URL('../examples/package.json', import.meta.url));
export const viem = require('viem');
export const registry = '0x21f89cf1622a10e4795d689e81109b558118c09b';
export const quicknet = '0x192bd07159f7eadf83b49daae23285d50b67a6e0';
export const deployer = '0xb83e1b50d38e1eb310e32e382a735371ff48b8aa';
export const bem = '0x60e62efa9405d6873c5deabd4e6cc91c25363952';
export const router = '0x9af92cc6253de6ff6fdcd2a8b1050f5dc3e6c8f2';
export const eligibility = '0x522f5ccf6c8d16e840ad064b221972da56762053';
export const collection = '0x0e91460d6823c711643e650a9a4c0cc21de41614';
export const json = x => JSON.stringify(x, (_, v) => typeof v === 'bigint' ? v.toString() : v);
export const lower = s => s.toLowerCase();

export async function connect(url = 'https://rpc.xlayer.tech') {
  const endpoint = new URL(url);
  assert.equal(endpoint.protocol, 'https:');
  const c = viem.createPublicClient({ transport: viem.http(url, { timeout: 12000, retryCount: 1 }), cacheTime: 0 });
  assert.equal(await c.getChainId(), 196, 'X Layer mainnet required');
  return c;
}

export async function contractAddress(client, blockNumber, address, method) {
  return lower(await client.readContract({
    address, blockNumber, functionName: method,
    abi: viem.parseAbi(['function ' + method + '() view returns (address)']),
  }));
}
