import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { audit, expected, governanceAddress, resume, settlementBuild, snapshot, verifyGovernance, verifyStage } from './mainnet.mjs';
import { decide, monitor, plan, signature } from './quicknet.mjs';
import { collection, deployer, quicknet, registry, viem } from './chain.mjs';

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
  assert.equal(good.eligible,1000);
  c.multicall=async({contracts})=>contracts.map(({args:[id]})=>id<=999n||id===4692n?deployer:viem.zeroAddress);
  const excluded=await snapshot(c,block);
  assert.equal(excluded.active,1000);
  assert.equal(excluded.eligible,999);
  assert.equal(excluded.GENESIS_ACTIVE_BITMAP.length,2502);
  c.readContract=async()=>1n;
  c.multicall=async({contracts})=>contracts.map(({args:[id]})=>id===4692n?deployer:viem.zeroAddress);
  assert.equal((await snapshot(c,block)).GENESIS_ACTIVE_BITMAP,undefined);
  c.multicall=async({contracts})=>contracts.map(({args:[id]})=>id===1n?deployer:viem.zeroAddress);
  assert.ok((await snapshot(c,block)).GENESIS_ACTIVE_BITMAP.startsWith('0x01'));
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
const renderChild = (first, second, last = first) =>
  viem.concatHex(['0x61', ...[first, second, last].map(address => viem.padHex(address, {size:32}))]);
function stub(name) {
  const types = {
    UniswapV2PolExecutor:'aaaaa', GenesisEmissionVault:'a', ActiveHashratePool:'aaa',
    TCT1DividendPool:'aa', POLBuybackVault:'aaaaa', SiliconMaterials1155:'aaaaauuaa',
    EconomicPolicy:'a', ProcessGenerations:'aa', GameplayModuleRegistry:'aa', ChipExchange:'aa',
    LithoFabEngine:'aaaaaaaappa', IRISHuntArena:'a', PoADParetoAndIP:'aaaa', EDABountyMarket:'aa',
  };
  const inputs = [...(types[name]??'')].map(id=>({type:{a:'address',u:'uint256',p:'uint256[2]'}[id]}));
  const deployedBytecode = ['SiliconChip','ChipExchange'].includes(name) ? {
    object:renderChild(viem.zeroAddress,viem.zeroAddress),
    immutableReferences:{'12':[{start:1,length:32},{start:65,length:32}], '19':[{start:33,length:32}]},
  } : {object:'0x61'};
  return {abi:[{type:'constructor',inputs}],bytecode:{object:'0x60006000'},deployedBytecode};
}
const governance='0x'+'ab'.repeat(20);
test('only an offline rehearsal permits a deployer placeholder for extension governance', async ()=>{
  assert.equal(governanceAddress(undefined),deployer);
  assert.equal(governanceAddress(viem.getAddress(governance),true),governance);
  for (const bad of ['', '0x42', viem.zeroAddress]) assert.throws(()=>governanceAddress(bad));
  for (const bad of [undefined, deployer]) assert.throws(()=>governanceAddress(bad,true));
  const source={getThreshold:2n,getOwners:[deployer,registry,collection]};
  const c={
    getCode:async()=> '0x6012',
    readContract:async({address,functionName,blockNumber})=>{
      assert.equal(address,governance);
      assert.equal(blockNumber,31n);
      return source[functionName];
    },
  };
  assert.deepEqual(await verifyGovernance(c,governance,31n),{threshold:2n,ownerCount:3});
  for (const bad of [1n,4n]) {
    source.getThreshold=bad;
    await assert.rejects(verifyGovernance(c,governance,31n),/threshold/);
  }
  source.getThreshold=2n;
  for (const bad of [viem.getAddress(deployer),viem.zeroAddress,governance]) {
    source.getOwners=[deployer,bad];
    await assert.rejects(verifyGovernance(c,governance,31n),/owners/);
  }
  c.getCode=async()=> '0x';
  await assert.rejects(verifyGovernance(c,governance,31n),/code/);
});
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
test('stage checks shared policy and generations after construction and modules only after wire',async()=>{
  const {addresses:a}=expected(9n,stub,governance);
  const block={number:12n,hash:'0xff'};
  const pool={registry,genesis:a.genesis,sil:a.sil,boardRules:a.rules};
  const zero=viem.zeroAddress;
  const state={
    [registry]:{administrator:deployer,collection,arena:zero,miningPool:zero,dividendPool:zero,externalDividendPool:zero},
    [quicknet]:{fab:zero,arena:zero},
    [a.genesis]:{sil:a.sil,boardRules:a.rules,launchRegistry:registry,genesisScheduleRelay:a.materials,
      miners:a.mining,pareto:a.pareto,genesisStartTime:0n,genesisLocked:false,announcedGenesisTime:0n,releasedEpochs:0n},
    [a.sil]:{genesis:a.genesis},[a.rules]:{REGISTRY:registry},
    [a.mining]:{...pool,source:a.fab},[a.dividends]:pool,[a.vault]:pool,
    [a.materials]:{policy:a.policy,generations:a.generations,modules:zero,engine:a.fab,arena:a.iris},
    [a.policy]:{governance},[a.generations]:{governance,genesis:a.genesis},
    [a.fab]:{boardRules:a.rules,policy:a.policy,generations:a.generations,chipNFT:a.chipNFT,exchange:a.exchange},
    [a.chipNFT]:{factory:a.fab,artwork:a.artwork},
    [a.exchange]:{chips:a.chipNFT,currency:a.sil},
  };
  const codes = {
    [a.rules]:stub('Test1BoardRulesV2').deployedBytecode.object,
    [a.chipNFT]:renderChild(a.fab,a.artwork),
    [a.artwork]:stub('ChipArtwork').deployedBytecode.object,
    [a.exchange]:renderChild(a.chipNFT,a.sil),
  };
  const c={getBlock:async()=>block,getCode:async({address,blockNumber})=>{
      assert.equal(blockNumber,block.number);
      return codes[address];
    },
    readContract:async({address,blockNumber,functionName})=>{
      assert.equal(blockNumber,block.number);
      assert.ok(Object.hasOwn(state[address],functionName));
      return state[address][functionName];
    }};
  const check=done=>verifyStage(c,a,done,false,block,stub);
  const valid = codes[a.chipNFT];
  codes[a.chipNFT]=undefined;
  await check(6);
  await assert.rejects(check(7),/SiliconChip runtime size/);
  codes[a.chipNFT]=valid;
  await check(7);await check(14);
  for (const [address, bad, error] of [
    [a.chipNFT,renderChild(deployer,a.artwork),/SiliconChip constructor/],
    [a.chipNFT,renderChild(a.fab,a.artwork,registry),/SiliconChip runtime mismatch/],
    [a.artwork,'0x62',/ChipArtwork runtime mismatch/],
    [a.exchange,renderChild(a.chipNFT,registry),/ChipExchange constructor/],
    [a.exchange,renderChild(a.chipNFT,a.sil,registry),/ChipExchange runtime mismatch/],
  ]) {
    const original=codes[address];
    codes[address]=bad;
    await assert.rejects(check(7),error);
    codes[address]=original;
  }
  state[a.materials].modules=a.modules;
  await assert.rejects(check(14),/Unexpected/);
  state[a.modules]={governance,fab:a.fab};
  await check(15);
  for(const [address,fields] of [[a.materials,['policy','generations','modules']], [a.fab,['policy','generations','chipNFT','exchange']],
    [a.chipNFT,['factory','artwork']], [a.exchange,['chips','currency']],
    [a.policy,['governance']], [a.generations,['governance','genesis']], [a.modules,['governance','fab']]]) {
    for (const field of fields) {
      const old=state[address][field];state[address][field]=deployer;
      await assert.rejects(check(15),/Unexpected/);
      state[address][field]=old;
    }
  }
});
function dryRun(configured) {
  const review=expected(9n,stub,configured);
  const a=review.addresses;
  const child=(contractName,nonce,args,from=a.materials)=>({
    transactionType:'CREATE',contractName,
    address:viem.getContractAddress({from,nonce}),
    initCode:viem.concatHex([stub().bytecode.object,viem.encodeAbiParameters(args.map(()=>({type:'address'})),args)]),
  });
  const children={
    1:[
      {transactionType:'CREATE',contractName:'SILToken',address:a.sil,initCode:stub().bytecode.object},
      {transactionType:'CREATE',contractName:'Test1BoardRulesV2',address:a.rules,initCode:stub().bytecode.object},
    ],
    5:[child('EconomicPolicy',1n,[configured]),child('ProcessGenerations',2n,[configured,a.genesis])],
    6:[
      child('SiliconChip',1n,[],a.fab),
      child('ChipArtwork',1n,[],a.chipNFT),
      child('ChipExchange',2n,[a.chipNFT,a.sil],a.fab),
    ],
    14:[child('GameplayModuleRegistry',3n,[configured,a.fab])],
  };
  const run={ chain:196, pending:[], receipts:[], transactions:review.steps.map((s,i)=>({
    contractName:s.name, contractAddress:s.created??s.to,transactionType:s.created?'CREATE':'CALL',
    transaction:{chainId:196,from:deployer,to:s.to,nonce:s.nonce,value:0n,gas:1n,input:s.input},
    additionalContracts:children[i]??[],
  }))};
  return run;
}
test('manifest rejects altered CREATE bytes, child wiring, governance, Registry writes and extra calls',()=>{
  const run=dryRun(governance);
  const review=audit(run,stub,governance);
  assert.equal(review.gas,19n);
  assert.equal(review.steps.filter(s=>s.created).length,10);
  assert.equal(run.transactions.flatMap(t=>t.additionalContracts).length,8);
  const a=review.addresses;
  assert.equal(a.artwork,viem.getContractAddress({from:a.chipNFT,nonce:1n}).toLowerCase());
  assert.equal(review.steps[5].input.slice(-40),governance.slice(2));
  assert.equal(audit(dryRun(deployer),stub,deployer).gas,19n);
  assert.throws(()=>audit(run,stub,deployer),/Payload differs for SiliconMaterials1155/);
  for(const mutate of [
    r=>r.transactions[1].transaction.input='0x6060',
    r=>r.transactions[1].additionalContracts.pop(),
    r=>r.transactions[1].additionalContracts[1].address=registry,
    r=>r.transactions[1].additionalContracts[1].initCode='0x6001',
    r=>r.transactions[5].additionalContracts.reverse(),
    r=>r.transactions[5].additionalContracts[0].initCode=dryRun(deployer).transactions[5].additionalContracts[0].initCode,
    r=>r.transactions[5].additionalContracts[1].initCode='0x6001',
    r=>r.transactions[6].additionalContracts.pop(),
    r=>r.transactions[6].additionalContracts.reverse(),
    r=>r.transactions[6].additionalContracts[0].address=a.artwork,
    r=>r.transactions[6].additionalContracts[1].address=viem.getContractAddress({from:a.fab,nonce:3n}),
    r=>r.transactions[6].additionalContracts[2].address=a.chipNFT,
    r=>r.transactions[6].additionalContracts[0].initCode='0x6001',
    r=>r.transactions[6].additionalContracts[1].initCode='0x6001',
    r=>r.transactions[6].additionalContracts[2].initCode=viem.concatHex([stub().bytecode.object,
      viem.encodeAbiParameters([{type:'address'},{type:'address'}],[a.sil,a.chipNFT])]),
    r=>r.transactions[14].additionalContracts.pop(),
    r=>r.transactions[14].additionalContracts[0].address=registry,
    r=>r.transactions[14].additionalContracts[0].initCode='0x6001',
    r=>r.transactions[16].transaction.to=registry,
    r=>r.transactions.push(r.transactions[0]),
    r=>r.transactions[17].transaction.input=r.transactions[16].transaction.input,
  ]){
    const tampered=structuredClone(run);mutate(tampered);
    assert.throws(()=>audit(tampered,stub,governance));
  }
});
test('dry-run enforces initcode and runtime budgets for all 18 deployments',()=>{
  const run=dryRun(governance);
  const {sizes}=audit(run,stub,governance);
  assert.equal(Object.keys(sizes).length,18);
  assert.ok(sizes.LithoFabEngine.initBytes > viem.size(stub('LithoFabEngine').bytecode.object));
  assert.ok(sizes.ChipExchange.runtimeBytes>0);
  const oversized=name=>name==='ChipExchange' ? {...stub(name),
    deployedBytecode:{object:'0x'+'60'.repeat(24577)}} : stub(name);
  assert.throws(()=>audit(run,oversized,governance),/ChipExchange exceeds runtime/);
  const nearLimit=name=>name==='LithoFabEngine' ? {...stub(name),
    bytecode:{object:'0x'+'60'.repeat(49152)}} : stub(name);
  run.transactions[6].transaction.input=expected(9n,nearLimit,governance).steps[6].input;
  assert.throws(()=>audit(run,nearLimit,governance),/LithoFabEngine exceeds initcode/);
});
test('settlement fingerprint detects changes to any shared rules consumer',()=>{
  const build = changed => name => ({bytecode:{object:name===changed?'0x6061':'0x6060'},deployedBytecode:{object:'0x11'}});
  const base=settlementBuild(build(null));
  assert.equal(Object.keys(base.hashes).length,13);
  for (const name of ['SiliconMaterials1155','EconomicPolicy','ProcessGenerations','GameplayModuleRegistry',
    'SiliconChip','ChipArtwork','ChipExchange'])
    assert.ok(base.hashes[name]);
  assert.deepEqual(settlementBuild(build(null)),base);
  for (const name of Object.keys(base.hashes)) assert.notEqual(settlementBuild(build(name)).digest,base.digest);
});
test('operations code cannot send transactions or sign requests',()=>{
  for (const file of ['mainnet','chain','quicknet','test1-index','launch-pilot','chip-ledger']) {
    const text=readFileSync(new URL('./'+file+'.mjs', import.meta.url),'utf8');
    assert.doesNotMatch(text,/eth_send|signTransaction|sendTransaction|sendRawTransaction|writeContract|privateKeyToAccount|createWalletClient/);
  }
});
