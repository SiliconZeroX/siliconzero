#!/usr/bin/env node
import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { connect, contractAddress, deployer, json, lower, quicknet, viem } from './chain.mjs';

const { encodeFunctionData, parseAbi, parseAbiItem, sha256, zeroAddress } = viem;
const chainHash = '0x52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971';
const abi = parseAbi([
  'function DRAND_CHAIN_HASH() view returns (bytes32)',
  'function jobs(uint256) view returns (uint64,uint64,bool)',
  'function probeJobs(bytes32) view returns (uint64,uint64)',
  'function roundPublishTime(uint64) pure returns (uint256)',
  'function anchorBlock(uint64) view returns (uint64)',
  'function anchoredAt(uint64) view returns (uint64)',
  'function proveRound(bytes signature,uint64 roundNumber)',
  'function pinRoundAnchor(uint64 roundNumber) returns (bytes32)',
]);
const fabRequest = parseAbiItem('event FabricationRequested(uint256 indexed jobId,uint64 indexed round,uint64 deadline,bool blackbox)');
const probeRequest = parseAbiItem('event ProbeRequested(bytes32 indexed jobId,uint64 indexed round,uint64 deadline)');
const read = (client, blockNumber, functionName, ...args) =>
  client.readContract({ address:quicknet, blockNumber, abi, functionName, args });

// A request's UTC deadline and its round's blockhash window are independent.
// At height target+256 a new transaction cannot be mined within the window.
export function decide({ height, now, published, deadline, target, anchored, standby = false }) {
  if (anchored && anchored < deadline) return { state:'ready' };
  if (now >= deadline) return { state:'check-refund' };
  if (!target) {
    if (now < published) return { state:'wait-beacon' };
    if (standby && now < published + 12n && deadline - now > 30n) return { state:'standby' };
    return { state:'proveRound', urgent:deadline-now <= 30n };
  }
  if (height <= target) return { state:'wait-target' };
  const remaining = target + 256n - height;
  if (remaining <= 0n) return { state:'missed-anchor', urgent:true };
  if (standby && height < target + 6n && deadline - now > 30n) return { state:'standby', remaining };
  return { state:'pinRoundAnchor', remaining, urgent:remaining <= 32n || deadline-now <= 30n };
}

export function signature(beacon, round) {
  assert.ok(Number.isSafeInteger(beacon.round) && BigInt(beacon.round) === round);
  assert.match(beacon.signature, /^[0-9a-f]{96}$/i);
  const value = '0x'+beacon.signature;
  assert.equal(sha256(value), '0x'+lower(beacon.randomness));
  return value;
}

async function fetchProof(round) {
  return Promise.any(['https://api.drand.sh','https://api2.drand.sh'].map(async base=>{
    const response = await fetch(base+'/'+chainHash.slice(2)+'/public/'+round, {signal:AbortSignal.timeout(8000),redirect:'error'});
    if (!response.ok) throw Error('Quicknet relay unavailable');
    return signature(await response.json(), round);
  }));
}

function once(cache, key, run) {
  if (!cache.has(key)) cache.set(key,run());
  return cache.get(key);
}

export async function plan(client, block, job, standby, proof = fetchProof, cache = new Map()) {
  const { number:height, timestamp:now } = block;
  const [round, deadline] = await read(client, height, job.probe ? 'probeJobs':'jobs', job.id);
  if (!round || !deadline) return { ...job, state:'absent' };
  const [published, target, anchored] = await once(cache, 'state:'+round, ()=>
    Promise.all(['roundPublishTime','anchorBlock','anchoredAt'].map(name=>read(client, height, name, round))));
  const status = decide({ height, now, published, deadline, target, anchored, standby });
  const result = { ...job, height, round, published, target, anchored, deadline, ...status };
  if (status.state === 'check-refund') {
    result.review = job.probe ? 'Check pendingProbes(chipId) jobId, then closeExpiredProbe and hunter claimProbeMaterials'
      : 'Owner checks pending status and cancelUnfulfilled eligibility';
  }
  if (!['proveRound','pinRoundAnchor'].includes(status.state)) return result;
  const data = await once(cache, status.state+':'+round, async()=>{
    const args = status.state === 'proveRound' ? [await proof(round),round] : [round];
    const input = encodeFunctionData({ abi, functionName:status.state, args });
    // The adapter (including the BLS precompiles) must accept the exact calldata.
    await client.call({ to:quicknet, data:input, blockNumber:height });
    assert.equal((await client.getBlock({blockNumber:height})).hash, block.hash, 'Reorg during proof simulation');
    return input;
  });
  return { ...result, unsigned:{chainId:196,to:quicknet,value:'0',data} };
}

async function connected(c, blockNumber) {
  const address = (a, name) => contractAddress(c,blockNumber,a,name);
  assert.equal(await read(c, blockNumber, 'DRAND_CHAIN_HASH'), chainHash);
  assert.equal(await address(quicknet,'deployer'), deployer);
  const [fab, arena] = await Promise.all(['fab','arena'].map(k=>address(quicknet,k)));
  if (fab===zeroAddress && arena===zeroAddress) return false;
  assert.ok(fab!==zeroAddress && arena!==zeroAddress, 'Partial Quicknet wiring');
  assert.equal(await address(fab,'entropy'), quicknet);
  assert.equal(await address(fab,'arena'), arena);
  assert.equal(await address(arena,'fab'), fab);
  return true;
}

// Keep signing and submission outside this process. Only emit calls to the pinned adapter.
export async function monitor(options, emit, client = undefined) {
  const c = client ?? await connect(options.rpc);
  const active = new Map();
  if (options.job) {
    assert.match(options.job,/^[1-9][0-9]*$/);
    active.set('fab:'+options.job, {probe:false,id:BigInt(options.job)});
  }
  if (options.probe) {
    assert.match(options.probe,/^0x[0-9a-f]{64}$/i);
    active.set('probe:'+options.probe, {probe:true,id:options.probe});
  }
  const seen = new Map();
  let cursor = options.from ? BigInt(options.from) : null;
  if (cursor !== null) assert.ok(cursor > 0n);
  const discover = cursor !== null || !active.size;
  do {
    try {
      const head = await c.getBlock();
      if (!await connected(c,head.number)) {
        await emit({state:'unbound',height:head.number});
      } else {
        if (discover) {
          cursor ??= head.number-95n;
          // Bounded pages and a reorg overlap. Restart from a persisted earlier height if offline.
          while (cursor <= head.number) {
            const toBlock = cursor+99n < head.number ? cursor+99n : head.number;
            const logs = await c.getLogs({address:quicknet,events:[fabRequest,probeRequest],fromBlock:cursor,toBlock,strict:true});
            for (const log of logs) {
              const id=log.args.jobId, probe=log.eventName==='ProbeRequested';
              active.set((probe?'probe:':'fab:')+id,{id,probe});
            }
            cursor = toBlock+1n;
          }
          cursor = head.number-5n;
        }
        // A proof and anchor are shared by all jobs on the same round. Cache only for this head.
        const jobs = [...active.entries()], roundCache = new Map();
        // Observe all tasks even if a single relay or RPC call fails. Report at most one
        // unsigned request per round and method per twelve blocks until confirmed.
        for (let start=0;start<jobs.length;start+=4) {
          const page = jobs.slice(start,start+4);
          const results = await Promise.allSettled(page.map(([,job])=>plan(c,head,job,options.standby,fetchProof,roundCache)));
          for (const [i,record] of results.entries()) {
            const [key,job]=page[i];
            if (record.status==='rejected') {
              await emit({...job,state:'simulation-or-read-failed',urgent:true,height:head.number});
              continue;
            }
            const result=record.value;
            const tag=result.state+':'+result.round;
            if (result.unsigned && seen.has(tag) && head.number-seen.get(tag)<12n) delete result.unsigned;
            await emit(result);
            if (result.unsigned) seen.set(tag,head.number);
            if (['ready','absent','check-refund'].includes(result.state)) active.delete(key);
          }
        }
        for (const [key,height] of seen) if (height+12n<=head.number) seen.delete(key);
        await emit({state:'observed',height:head.number,outstanding:active.size});
        if (!discover && !active.size) break;
      }
    } catch (error) {
      if (!options.watch) throw error;
      await emit({state:'monitor-unavailable',urgent:true});
    }
    if (options.watch) await sleep(3000);
  } while(options.watch);
}

if (import.meta.main) {
  const {values} = parseArgs({options:{rpc:{type:'string'},job:{type:'string'},probe:{type:'string'},health:{type:'boolean'},
    from:{type:'string'},watch:{type:'boolean'},standby:{type:'boolean'}}});
  if (values.health) {
    // No transaction or unsigned payload leaves the process in health-check mode.
    const c = await connect(values.rpc);
    const block = await c.getBlock();
    const bound = await connected(c, block.number);
    const round = 34674386n;
    const pinned = await read(c, block.number, 'anchorBlock', round);
    if (!pinned) {
      const data = encodeFunctionData({abi,functionName:'proveRound',args:[await fetchProof(round),round]});
      await c.call({to:quicknet, data, blockNumber:block.number});
    }
    console.log(json({height:block.number,bound,round,proof:pinned?'previously-proven':'accepted-in-eth_call'}));
  } else await monitor(values, status=>{
    console.log(json(status));
    if (status.urgent && !values.watch) process.exitCode=2;
  });
}
