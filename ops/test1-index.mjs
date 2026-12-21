#!/usr/bin/env node
// Node 24+. Read-only: node ops/test1-index.mjs [--block 80000000] [--rpc https://rpc.xlayer.tech]
// importBoards requires the three V2 pool links. Review the actual boardRules address
// and catalog separately before use. This output intentionally has no destination.
import { parseArgs } from 'node:util';
import { lookupTest1Profile } from '../frontend/src/data/test1Catalog.ts';
import { collection, connect, contractAddress, json, lower, registry, viem } from './chain.mjs';

const multicallAddress = '0xca11bde05977b3631167028862be2a173976ca11';
const abi = viem.parseAbi([
  'function registeredCount() view returns (uint256)',
  'function isKnown(uint256) view returns (bool)',
  'function activeHolder(uint256) view returns (address)',
  'function getBlockNumber() view returns (uint256)',
  'function importBoards(uint256[] ids)',
]);
const lastId = 10_000;
const readSize = 192; // one block sentinel plus two reads per ID, under 400 calls
const importSize = 64;

class ReviewError extends Error {}
function check(condition, message) {
  if (!condition) throw new ReviewError(message);
}

export function parseHeight(value) {
  if (value === undefined) return undefined;
  check(/^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)), 'Expected a positive decimal --block height');
  return BigInt(value);
}

export async function test1Index(client, requested) {
  check(await client.getChainId() === 196, 'X Layer mainnet required');
  const block = await client.getBlock(requested === undefined ? { blockTag: 'latest' } : { blockNumber: requested });
  const { number: blockNumber, hash } = block;
  check(typeof blockNumber === 'bigint' && blockNumber > 0n && Number.isSafeInteger(Number(blockNumber))
    && (requested === undefined || requested === blockNumber) && viem.isHash(hash) && hash !== viem.zeroHash,
    'Invalid snapshot block');
  check(await contractAddress(client, blockNumber, registry, 'collection') === collection, 'Unexpected Test1 collection');
  const readCount = () => client.readContract({ address: registry, abi, functionName: 'registeredCount', blockNumber });
  const count = await readCount();
  const ids = [], active = [], stale = [];
  let sum = 0, slots = 0;
  for (let start = 1; start <= lastId; start += readSize) {
    // Verify execution height inside every eth_call, including batches with no registrations.
    const contracts = [{ address: multicallAddress, abi, functionName: 'getBlockNumber' }];
    const stop = Math.min(start + readSize, lastId + 1);
    for (let id = start; id < stop; id++) {
      const item = { address: registry, abi, args: [BigInt(id)] };
      contracts.push({ ...item, functionName: 'isKnown' }, { ...item, functionName: 'activeHolder' });
    }
    const result = await client.multicall({ contracts, blockNumber, multicallAddress, batchSize: 0, allowFailure: false });
    check(result.length === contracts.length, 'Incomplete Registry batch');
    check(result[0] === blockNumber, 'Wrong Registry batch height');
    for (let id = start; id < stop; id++) {
      const offset = 1 + (id - start) * 2;
      const known = result[offset], holder = result[offset + 1];
      check(typeof known === 'boolean' && viem.isAddress(holder), 'Malformed Registry result');
      const valid = lower(holder) !== viem.zeroAddress;
      check(known || !valid, 'Unregistered active holder');
      if (!known) continue;
      ids.push(id);
      if (!valid) {
        stale.push(id);
        continue;
      }
      // The adapter must index even active excluded IDs, but they contribute zero.
      active.push(id);
      const profile = lookupTest1Profile(id);
      if (profile) {
        sum += profile.nand + profile.latch; // H/s, before 10,000x on-chain scaling
        slots += profile.slots;
      }
    }
  }
  check(BigInt(ids.length) === count && await readCount() === count, 'Registry count mismatch');
  const final = await client.getBlock({ blockNumber });
  check(final.number === blockNumber && final.hash === hash, 'Snapshot block changed');
  const batches = [];
  for (let i = 0; i < active.length; i += importSize) {
    const batch = active.slice(i, i + importSize);
    batches.push({ ids: batch, calldata: viem.encodeFunctionData({
      abi, functionName: 'importBoards', args: [batch.map(BigInt)],
    }) });
  }
  return { height: Number(blockNumber), ids, sum, slots, stale, batches };
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({ options: { block: { type: 'string' }, rpc: { type: 'string' } } });
    const requested = parseHeight(values.block);
    console.log(json(await test1Index(await connect(values.rpc), requested)));
  } catch (error) {
    // Never log RPC bodies, wallet addresses, URLs with credentials or partial results.
    console.error(error instanceof ReviewError ? error.message : 'Test1 review failed. Check --block, HTTPS --rpc and historical RPC access.');
    process.exitCode = 1;
  }
}
