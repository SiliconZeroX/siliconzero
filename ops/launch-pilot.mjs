// X Layer 196 only. No wallet, signer, transport for writes, holder list or imported calldata.
import assert from 'node:assert/strict';
import { TEST1_DIRECTORY_HASH, lookupTest1Profile } from '../frontend/src/data/test1Catalog.ts';
import { contractAddress, deployer, quicknet, registry, viem } from './chain.mjs';
import { test1Index } from './test1-index.mjs';

const cap = 21_000_000n * 10n ** 18n;
const abi = viem.parseAbi([
  'function DIRECTORY_HASH() view returns (bytes32)',
  'function totals() view returns (uint256,uint256,uint256)',
  'function CAP() view returns (uint256)',
  'function totalSupply() view returns (uint256)',
  'function balanceOf(address) view returns (uint256)',
  'function nextChipId() view returns (uint256)',
  'function nextListingId() view returns (uint256)',
  'function nextOrderId() view returns (uint256)',
  'function escrowed() view returns (uint256)',
  'function streamActive() view returns (bool)',
]);

export function pilotSummary(index) {
  const stale = new Set(index.stale);
  const active = index.ids.filter(id => !stale.has(id));
  const eligible = active.filter(id => lookupTest1Profile(id)).length;
  return {
    recorded: index.ids.length, stale: stale.size, active: active.length, eligible,
    catalogHs: index.sum, catalogSlots: index.slots,
    importBatchesAt64: index.batches.length,
  };
}

// The caller already audited the exact dry-run bytes, pinned Registry, both unbound
// Quicknet links and phase-one verifier contracts. Never infer that Step 1 is signed.
export async function pilotPreflight(client, block, review, governanceCheck) {
  assert.equal(await client.getChainId(), 196);
  const blockNumber = block.number;
  assert.equal(await contractAddress(client, blockNumber, quicknet, 'deployer'), deployer);
  assert.equal(await client.readContract({ address: quicknet, abi, blockNumber, functionName:'streamActive' }), false);
  const nonce = review.steps[0].nonce;
  const boards = pilotSummary(await test1Index(client, blockNumber));
  const [balance, gasPrice, latest, pending] = await Promise.all([
    client.getBalance({ address:deployer, blockNumber }), client.getGasPrice(),
    ...['latest','pending'].map(blockTag => client.getTransactionCount({ address:deployer, blockTag })),
  ]);
  assert.ok(BigInt(latest) === nonce && BigInt(pending) === nonce, 'Candidate nonce no longer current');
  assert.ok(review.gas > 0n && gasPrice > 0n, 'Missing gas estimate');
  assert.equal((await client.getBlock({blockNumber})).hash, block.hash, 'Reorg during preflight');
  const estimate = gasPrice * review.gas;
  const blockers = [];
  if (!governanceCheck) blockers.push('missing-independent-multisig');
  if (estimate > balance) blockers.push('insufficient-estimated-gas-balance');
  return {
    chain:196, height:blockNumber, blockHash:block.hash, phase:'unbound-preflight', boards,
    step1: { nonce, gas:review.gas, currentGasPriceWei:gasPrice, estimatedOkb:viem.formatEther(estimate),
      deployerOkb:viem.formatEther(balance), governanceCheck, blockers },
    genesis: { adminChoosesTime:true, optionalNotice:true, pending:['core-receipts','registry-bindings',
      ...(boards.stale ? ['ownership-sync'] : []), 'v2-import',
      ...(!boards.eligible ? ['no-active-eligible-board'] : []), 'separate-time-lock'] },
  };
}

// Run after all receipts, reciprocal links, unscheduled clock and V2 ready() were
// checked, before publishing any live addresses. This is not a Genesis authorization.
export async function verifyPilotHandoff(client, block, addresses) {
  const blockNumber = block.number;
  const boards = pilotSummary(await test1Index(client, blockNumber));
  assert.equal(boards.stale, 0, 'Unresolved ownership changes');
  assert.ok(boards.eligible > 0 && boards.catalogHs > 0, 'Missing active eligible Test1');
  const { rules, sil, genesis, fab, exchange } = addresses;
  const checks = [
    [rules,'DIRECTORY_HASH','0x'+TEST1_DIRECTORY_HASH],
    [rules,'totals',[BigInt(boards.recorded),BigInt(boards.eligible),BigInt(boards.catalogHs)*10000n]],
    [sil,'CAP',cap], [sil,'totalSupply',cap], [sil,'balanceOf',cap,[genesis]],
    [fab,'nextChipId',1n], [exchange,'nextListingId',1n], [exchange,'nextOrderId',1n], [exchange,'escrowed',0n],
  ];
  assert.equal(await contractAddress(client,blockNumber,genesis,'genesisAdministrator'), deployer,
    'Unexpected genesisAdministrator');
  for (const [address,functionName,expected,args] of checks) {
    const value = await client.readContract({ address, abi, blockNumber, functionName, args });
    assert.deepEqual(value,expected,'Unexpected pre-launch '+functionName);
  }
  assert.equal((await client.getBlock({blockNumber})).hash, block.hash, 'Reorg during pilot handoff');
  return boards;
}
