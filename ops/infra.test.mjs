import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { audit, expected, resume, snapshot, verifyStage } from './mainnet.mjs';
import { decide, monitor, plan, signature } from './quicknet.mjs';
import { deployer, quicknet, registry, viem } from './chain.mjs';

const prior = { now:132n, published:130n, target:0n, anchored:0n, height:600n, deadline:1000n };
const status = changes => decide({ ...prior, ...changes }).state;
const fixture = {
  round:34674386,
  signature:'8b314551abcd1578f6f2823fe56d57fc6dba29e868fe126a862a0ce586d9648acbaf44309040481427070d35189827da',
  randomness:'c1373cd45b73e41b1fb3be662c1ec4bcf14cd16fdb04299e03255b2be3e96aca',
};
test('standby takes over from an offline primary, without re-proving a pending anchor', ()=>{
  assert.equal(status({now:129n}), 'wait-beacon');
  assert.equal(status({}), 'proveRound');
  assert.equal(status({standby:true}), 'standby');
  assert.equal(status({standby:true,now:142n}), 'proveRound');
  assert.equal(status({target:600n}), 'wait-target');
  assert.equal(status({target:599n,standby:true}), 'standby');
  assert.equal(status({target:594n,standby:true}), 'pinRoundAnchor');
  assert.equal(status({target:594n,anchored:131n}), 'ready');
});
test('last mineable block, expiry and exact UTC deadline are handled separately', ()=>{
  assert.equal(status({target:345n}), 'pinRoundAnchor');
  assert.equal(status({target:344n}), 'missed-anchor');
  assert.equal(status({target:344n,now:1000n}), 'check-refund');
  assert.equal(status({now:1010n,anchored:999n}), 'ready');
  assert.equal(status({now:1010n,anchored:1000n}), 'check-refund');
  assert.equal(status({standby:true,deadline:142n}), 'proveRound');
});
test('a public Quicknet proof requires exact relay data and a successful on-chain simulation', async ()=>{
  const round=BigInt(fixture.round), block={ number:600n,timestamp:132n,hash:'0xbb' };
  assert.throws(()=>signature(fixture,round+1n));
  assert.throws(()=>signature({...fixture,randomness:'ee'},round));
  const reads = {jobs:[round,1000n,false],probeJobs:[round,1000n],anchorBlock:0n,anchoredAt:0n,roundPublishTime:130n};
  const c={
    readContract:async ({functionName})=>reads[functionName],
    getBlock:async()=>block,
    call: async()=>{throw Error('invalid pairing')},
  };
  const proof=async r=>signature(fixture,r);
  await assert.rejects(plan(c,block,{id:2n},false,proof),/invalid pairing/);
  c.call=async ({to,data,blockNumber})=>{
    assert.equal(to,quicknet);assert.equal(blockNumber,600n);
    assert.equal(data.slice(0,10),viem.toFunctionSelector('proveRound(bytes,uint64)'));
  };
  assert.equal((await plan(c,block,{id:2n},false,proof)).unsigned.value,'0');
  reads.anchorBlock=590n;
  c.call=async({data})=>assert.equal(data.slice(0,10),viem.toFunctionSelector('pinRoundAnchor(uint64)'));
  assert.ok((await plan(c,block,{probe:true,id:'0x1234'},true)).unsigned);
  c.getBlock=async()=>({hash:'changed'});
  await assert.rejects(plan(c,block,{id:2n},false),/Reorg/);
});
test('a stale registration blocks the launch snapshot, including noncontiguous IDs', async ()=>{
  const block={number:1n,hash:'0x1234'};
  const c={getBlock:async()=>block,readContract:async()=>1001n,multicall:async({contracts})=>
    contracts.map(({args:[id]})=>id<=999n||id===10000n?deployer:viem.zeroAddress)};
  const bad=await snapshot(c,block);
  assert.equal(bad.stale,1);assert.equal(bad.GENESIS_ACTIVE_BITMAP,undefined);
  c.readContract=async()=>1000n;
  const good=await snapshot(c,block);
  assert.equal(good.GENESIS_ACTIVE_BITMAP.length,2502);
  assert.equal(good.GENESIS_ACTIVE_BITMAP.slice(-2),'80');
  c.multicall=async()=>[];
  await assert.rejects(snapshot(c,block));
});
test('watcher remains idle until bound and deduplicates shared fabrication and probe rounds',async()=>{
  const block={number:600n,timestamp:132n,hash:'0xab'};
  const source={
    DRAND_CHAIN_HASH:'0x52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971',
    deployer,fab:viem.zeroAddress,arena:viem.zeroAddress,entropy:quicknet,
    jobs:[20n,1000n,true],probeJobs:[20n,1000n],roundPublishTime:130n,anchorBlock:590n,anchoredAt:0n,
  };
  const log=[];
  let simulations=0;
  const c={
    getBlock:async()=>block,
    readContract:async({functionName})=>source[functionName],
    getLogs:async()=>[
      {eventName:'FabricationRequested',args:{jobId:2n}},
      {eventName:'ProbeRequested',args:{jobId:'0x'+'cd'.repeat(32)}},
    ],
    call:async()=>{ simulations++; },
  };
  await monitor({},row=>log.push(row),c);
  assert.deepEqual(log,[{state:'unbound',height:600n}]);
  source.fab=deployer;source.arena=registry;
  await monitor({},row=>log.push(row),c);
  assert.equal(log.filter(row=>row.state==='pinRoundAnchor').length,2);
  assert.equal(log.filter(row=>row.unsigned).length,1);
  assert.equal(simulations,1);
});
function stub(name) {
  const types = {
    UniswapV2PolExecutor:'aaaaa', GenesisEmissionVault:'a', ActiveHashratePool:'aaa',
    TCT1DividendPool:'aa', POLBuybackVault:'aaaaa', SiliconMaterials1155:'aaaaauua',
    LithoFabEngine:'aaaaaaaappa', IRISHuntArena:'a', PoADParetoAndIP:'aaaa', EDABountyMarket:'aa',
  };
  const inputs = [...(types[name]??'')].map(id=>({type:{a:'address',u:'uint256',p:'uint256[2]'}[id]}));
  return {abi:[{type:'constructor',inputs}],bytecode:{object:'0x60006000'}};
}
test('resume requires exact successful canonical receipts and matching pending nonce', async ()=>{
  const review=expected(9n,stub), step=review.steps[0];
  const hash='0x'+'11'.repeat(32);
  const tx={...step,from:deployer,chainId:196,value:0n,blockHash:'head'};
  const receipt={status:'success',blockNumber:1n,blockHash:'head',contractAddress:step.created};
  const c={getTransaction:async()=>tx,getTransactionReceipt:async()=>receipt,getBlock:async()=>({hash:'head'}),
    getCode:async()=>'0x11',getTransactionCount:async()=>10};
  assert.equal(await resume(c,review,[hash]),1);
  await assert.rejects(resume(c,review,[]),/nonce/);
  receipt.status='reverted';await assert.rejects(resume(c,review,[hash]));
  receipt.status='success';tx.input='0x0000';await assert.rejects(resume(c,review,[hash]),/Payload/);
});
test('stage 1 refuses an already bound Registry', async ()=>{
  await assert.rejects(verifyStage({readContract:async({functionName})=>functionName==='collection'
    ? '0x0e91460d6823c711643e650a9a4c0cc21de41614' : deployer}, {}, 0, false, {number:1n}), /Unexpected/);
});
test('manifest rejects altered CREATE bytes, Registry writes, extra calls and changed target',()=>{
  const review=expected(9n,stub);
  const run={ chain:196, pending:[], receipts:[], transactions:review.steps.map((s,i)=>({
    contractName:s.name, contractAddress:s.created??s.to,transactionType:s.created?'CREATE':'CALL',
    transaction:{chainId:196,from:deployer,to:s.to,nonce:s.nonce,value:0n,gas:1n,input:s.input},
    additionalContracts:i===1?[{contractName:'SILToken',address:review.addresses.sil,initCode:stub().bytecode.object}]:[],
  }))};
  assert.equal(audit(run,stub).gas,19n);
  for(const mutate of [
    r=>r.transactions[1].transaction.input='0x6060',
    r=>r.transactions[16].transaction.to=registry,
    r=>r.transactions.push(r.transactions[0]),
    r=>r.transactions[17].transaction.input=r.transactions[16].transaction.input,
  ]){
    const tampered=structuredClone(run);mutate(tampered);
    assert.throws(()=>audit(tampered,stub));
  }
});
test('operations code cannot send transactions or sign requests',()=>{
  for (const file of ['mainnet','chain','quicknet']) {
    const text=readFileSync(new URL('./'+file+'.mjs', import.meta.url),'utf8');
    assert.doesNotMatch(text,/eth_send|signTransaction|sendTransaction|sendRawTransaction|writeContract|privateKeyToAccount|createWalletClient/);
  }
});
