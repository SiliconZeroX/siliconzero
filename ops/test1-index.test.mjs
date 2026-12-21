import test from 'node:test';
import assert from 'node:assert/strict';
import { collection, deployer, json, quicknet, registry, viem } from './chain.mjs';
import { parseHeight, test1Index } from './test1-index.mjs';
import { pilotPreflight, verifyPilotHandoff } from './launch-pilot.mjs';
import { TEST1_DIRECTORY_HASH } from '../frontend/src/data/test1Catalog.ts';

const abi = viem.parseAbi(['function importBoards(uint256[] ids)']);
const holder = '0x' + 'ab'.repeat(20);
const number = 80_000_000n;
const hash = '0x' + 'ce'.repeat(32);
function fixture(ids, stale = []) {
  const known = new Set(ids), inactive = new Set(stale);
  const calls = { isKnown: [], activeHolder: [] };
  const client = {
    getChainId: async () => 196,
    getBlock: async query => {
      if (query.blockTag !== 'latest') assert.equal(query.blockNumber, number);
      return { number, hash };
    },
    readContract: async ({ address, functionName, blockNumber }) => {
      assert.equal(blockNumber, number);
      assert.equal(address, registry);
      if (functionName === 'collection') return collection;
      assert.equal(functionName, 'registeredCount');
      return BigInt(known.size);
    },
    multicall: async ({ contracts, blockNumber, multicallAddress, batchSize, allowFailure }) => {
      assert.equal(blockNumber, number);
      assert.equal(allowFailure, false);
      assert.equal(batchSize, 0);
      assert.ok(contracts.length <= 400);
      return contracts.map(({ address, functionName, args }) => {
        if (functionName === 'getBlockNumber') {
          assert.equal(address, multicallAddress);
          return number;
        }
        assert.equal(address, registry);
        const id = Number(args[0]);
        calls[functionName].push(id);
        if (functionName === 'isKnown') return known.has(id);
        return known.has(id) && !inactive.has(id) ? holder : viem.zeroAddress;
      });
    },
  };
  return { client, calls };
}

test('snapshot checks every ID at one height, excludes stale records and never emits wallet addresses', async () => {
  const ids = [1, 5, 43, 87, 2089, 4692, 10000];
  const { client, calls } = fixture(ids, [5, 10000]);
  const result = await test1Index(client, parseHeight('80000000'));
  const every = Array.from({ length: 10_000 }, (_, i) => i + 1);
  assert.deepEqual(calls.isKnown, every);
  assert.deepEqual(calls.activeHolder, every);
  assert.equal(result.height, Number(number));
  assert.deepEqual(result.ids, ids);
  assert.deepEqual(result.stale, [5, 10000]);
  assert.equal(result.sum, 100 + 100 + 131 + 161);
  assert.equal(result.slots, 1 + 4 + 5 + 1);
  // 4692 has no eligible profile. It is tracked for continuity with zero contribution.
  assert.deepEqual(result.batches[0].ids, [1, 43, 87, 2089, 4692]);
  assert.ok(!JSON.stringify(result).toLowerCase().includes(holder));
});

const block = { number, hash };
const plan = { steps:[{nonce:9n}], gas:50_000_000n };

function preflightClient() {
  const { client } = fixture([1, 2089, 4692], [2089]);
  return {
    ...client,
    getBalance:async()=>2n, getGasPrice:async()=>20_000_001n, getTransactionCount:async()=>9,
    readContract:query => query.address === quicknet
      ? ({deployer, streamActive:false})[query.functionName] : client.readContract(query),
  };
}

test('pilot preflight reports missing multisig and balance without leaking holder, IDs or calldata', async () => {
  const result = await pilotPreflight(preflightClient(),block,plan,null);
  assert.deepEqual(result.step1.blockers,['missing-independent-multisig','insufficient-estimated-gas-balance']);
  assert.deepEqual(result.boards,{recorded:3,stale:1,active:2,eligible:1,
    catalogHs:100,catalogSlots:1,importBatchesAt64:1});
  assert.equal(result.genesis.optionalNotice,true);
  assert.deepEqual(result.genesis.pending,['core-receipts','registry-bindings','ownership-sync','v2-import','separate-time-lock']);
  assert.ok(result.genesis.pending.includes('ownership-sync'));
  assert.ok(!json(result).includes(holder) && !/calldata|2089|4692/.test(json(result)));
});

test('pilot refuses a changed nonce or an already active Quicknet stream', async () => {
  const c = preflightClient();
  c.getTransactionCount = async ({blockTag}) => blockTag === 'pending' ? 10 : 9;
  await assert.rejects(pilotPreflight(c,block,plan,null), /nonce/);
  const read = c.readContract;
  c.readContract = query => query.functionName === 'streamActive' || read(query);
  await assert.rejects(pilotPreflight(c,block,plan,null),/true !== false/);
});

test('handoff reconciles V2 imports, unsold inventory, empty escrow and the full SIL reserve', async () => {
  const {client} = fixture([1, 2089, 4692]);
  const addresses = { rules:'rules',sil:'sil',genesis:'genesis',fab:'fab',exchange:'exchange' };
  const cap = viem.parseEther('21000000');
  const expected = {
    rules:{DIRECTORY_HASH:'0x'+TEST1_DIRECTORY_HASH,totals:[3n,2n,2610000n]},
    genesis:{genesisAdministrator:deployer},
    sil:{CAP:cap,totalSupply:cap,balanceOf:cap}, fab:{nextChipId:1n},
    exchange:{nextListingId:1n,nextOrderId:1n,escrowed:0n},
  };
  const read = client.readContract;
  client.readContract = query => {
    if (query.address === registry) return read(query);
    assert.equal(query.blockNumber,number);
    if (query.functionName === 'balanceOf') assert.deepEqual(query.args,[addresses.genesis]);
    return expected[query.address][query.functionName];
  };
  const run = () => verifyPilotHandoff(client,block,addresses);
  assert.equal((await run()).eligible,2);
  for (const [contract, field, bad] of [
    ['rules','totals',[3n,2n,261n]], ['rules','DIRECTORY_HASH',viem.zeroHash],
    ['genesis','genesisAdministrator',holder], ['sil','balanceOf',cap-1n], ['fab','nextChipId',2n],
    ['exchange','escrowed',1n], ['exchange','nextOrderId',2n], ['exchange','nextListingId',2n],
  ]) {
    const wanted = expected[contract][field];
    expected[contract][field] = bad;
    await assert.rejects(run(), new RegExp(field));
    expected[contract][field] = wanted;
  }
  await assert.rejects(verifyPilotHandoff(fixture([1],[1]).client,block,addresses),/ownership/);
  await assert.rejects(verifyPilotHandoff(fixture([4692]).client,block,addresses),/eligible/);
});

test('unsigned calldata batches include active IDs only, in order, with at most 64 per batch', async () => {
  const ids = Array.from({ length: 131 }, (_, i) => i + 1);
  const { client } = fixture(ids, [32, 96]);
  const { batches } = await test1Index(client);
  assert.deepEqual(batches.map(batch => batch.ids.length), [64, 64, 1]);
  const imported = batches.flatMap(batch => {
    assert.deepEqual(Object.keys(batch), ['ids', 'calldata']);
    const { functionName, args } = viem.decodeFunctionData({ abi, data: batch.calldata });
    assert.equal(functionName, 'importBoards');
    assert.deepEqual(args[0], batch.ids.map(BigInt));
    return batch.ids;
  });
  assert.deepEqual(imported, ids.filter(id => id !== 32 && id !== 96));
  assert.deepEqual((await test1Index(fixture([1], [1]).client)).batches, []);
});

test('wrong requested block, wrong execution height or changed block hash produce no review', async () => {
  for (const bad of ['0', '-1', '1.2', '1e3', '9007199254740992', '0x10', '']) {
    assert.throws(() => parseHeight(bad), /decimal/);
  }
  const { client } = fixture([2089]);
  await assert.rejects(test1Index({ ...client, getBlock: async () => ({ number, hash }) }, number + 1n), /Invalid snapshot/);
  await assert.rejects(test1Index({ ...client, multicall: async query => {
    const result = await client.multicall(query);
    result[0] = number + 1n;
    return result;
  }}), /batch height/);
  await assert.rejects(test1Index({ ...client, getBlock: async query =>
    ({ number, hash: query.blockTag === 'latest' ? hash : viem.keccak256(hash) }) }), /block changed/);
});

test('wrong network, mismatched collection, incomplete or inconsistent Registry data fail closed', async () => {
  const { client } = fixture([2089]);
  await assert.rejects(test1Index({ ...client, getChainId: async () => 1952 }), /mainnet/);
  await assert.rejects(test1Index({ ...client, readContract: async () => holder }), /collection/);
  await assert.rejects(test1Index({ ...client, multicall: async () => [] }), /Incomplete/);
  await assert.rejects(test1Index({ ...client, multicall: async query => {
    const result = await client.multicall(query);
    result[2] = holder;
    return result;
  }}), /Unregistered/);
  await assert.rejects(test1Index({ ...client, readContract: async query =>
    query.functionName === 'collection' ? collection : 2n }), /count mismatch/);
});
