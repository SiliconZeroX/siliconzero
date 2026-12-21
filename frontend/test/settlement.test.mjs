import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { zeroAddress, getAddress, keccak256, stringToHex, toHex } from "viem";
import { creditSplit, chipExitTerms } from "../src/lib/exitTerms.ts";
import { quicknetWindow } from "../src/lib/quicknetWindow.ts";

test("melt windows include maturity, exclude active audit locks and other owners", () => {
  const row = { status: 2, lockedSil: 101n, withdrawAt: 0n, auditLockUntil: 100n };
  const current = (time, own=true, live=true) => chipExitTerms(row, time, own, live);
  assert.deepEqual(current(100n), {
    allowed: { reforge: true, anneal: true, instant: true, withdraw: false }, tax: 15n, immediate: 86n,
  });
  for (const x of [current(99n), current(101n,false), current(101n,true,false)]) {
    assert.ok(!Object.values(x.allowed).some(Boolean));
  }
  row.status = 3;
  row.withdrawAt = 100n + 72n * 3600n;
  assert.equal(current(row.withdrawAt - 1n).allowed.withdraw, false);
  assert.equal(current(row.withdrawAt).allowed.withdraw, true);
  row.auditLockUntil = row.withdrawAt + 1n;
  assert.equal(current(row.withdrawAt).allowed.withdraw, false);
  assert.equal(current(row.auditLockUntil).allowed.instant, false);
});
test("reforge only reduces wallet balance and approval by the selected amount", () => {
  assert.deepEqual(creditSplit(250n, 300n, true), { credit: 250n, due: 0n });
  assert.deepEqual(creditSplit(250n, 60n, true), { credit: 60n, due: 190n });
  assert.deepEqual(creditSplit(250n, 300n, false), { credit: 0n, due: 250n });
});
test("anchor inclusion window and exact refund deadline", () => {
  const window = (head, at=0n, now=20n) => quicknetWindow(now, head, 21n, 100n, at);
  assert.equal(quicknetWindow(0n, 0n, 1n, 0n, 0n).state, "waiting");
  assert.equal(window(99n).state, "future");
  assert.equal(window(100n).remaining, 256n);
  assert.equal(window(355n).remaining, 1n);
  assert.equal(window(356n).state, "missed");
  assert.equal(window(360n, 20n, 50n).state, "ready");
  assert.equal(window(360n, 21n, 50n).state, "expired");
  assert.equal(window(105n, 0n, 21n).state, "expired");
});

// Exercise production configuration checks against a deterministic, inert RPC.
const sources = new URL("../src/", import.meta.url);
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("@/")) return next(new URL(specifier.slice(2)+".ts", sources).href, context);
    if (specifier.startsWith("./") && context.parentURL?.startsWith(sources.href)) {
      const url = new URL(specifier+".ts", context.parentURL);
      if (existsSync(url)) return next(url.href, context);
    }
    return next(specifier, context);
  },
  load(url,context,next) {
    if (!url.startsWith(sources.href) || !url.endsWith(".ts")) return next(url,context);
    return {format:"module",shortCircuit:true,source:stripTypeScriptTypes(readFileSync(new URL(url), "utf8"), {mode:"transform"})};
  },
});
const ids = Array.from({length:16},(_,i)=>getAddress("0x"+String(i+1).padStart(40,"0")));
const [account,registry,genesis,fab,materials,pareto,mining,dividends,vault,sil,bem,iris,router] = ids;
const aes = "0xEbd5c1464a4ab6F48c44925112450C01a3fc4249";
const mul = "0xC176Dc2cf303AEb7F44e1dD694d48E6aF35355Df";
Object.assign(process.env,{
  NEXT_PUBLIC_TCT1_ADDRESS: "0x0e91460d6823c711643e650a9a4c0cc21de41614",
  NEXT_PUBLIC_REGISTRY_ADDRESS:registry,NEXT_PUBLIC_REGISTRY_DEPLOYMENT_BLOCK:"1",
  NEXT_PUBLIC_GENESIS_VAULT_ADDRESS:genesis,NEXT_PUBLIC_FAB_ENGINE_ADDRESS:fab,
  NEXT_PUBLIC_MATERIALS_ADDRESS:materials,NEXT_PUBLIC_PARETO_ADDRESS:pareto,
  NEXT_PUBLIC_SIL_ADDRESS:sil,NEXT_PUBLIC_BEM_ADDRESS:bem,
  NEXT_PUBLIC_MUL_VERIFIER_ADDRESS:mul,NEXT_PUBLIC_MUL_VERIFIER_CODE_HASH:keccak256("0x1234"),
  NEXT_PUBLIC_AES_SBOX_VERIFIER_ADDRESS:aes,NEXT_PUBLIC_AES_SBOX_VERIFIER_CODE_HASH:keccak256("0x1234"),
});
const {xLayerClient:client}=await import("@/config/chains");
const {readLiveFabricationChip,readRefund,claimRefund,sendLiveChipAction,confirmedChipAction}=await import("@/lib/liveFabrication");
const {readLiveParetoFrontier,parseTrackNetlist}=await import("@/lib/livePareto");
const {readProtocol,readJob}=await import("@/lib/protocolMonitor");
const {readLiveMpwMarket,readLiveMpwListing}=await import("@/lib/liveMpwMarket");
const {readLiveFabricationQuote,sendLiveFabricationAction}=await import("@/lib/liveFabrication");
const {readLiveRewardQuote,readLiveRewards,sendLiveRewardClaim}=await import("@/lib/liveRewards");
const {test1Rules}=await import("@/lib/test1Rules");
const {TEST1_DIRECTORY_HASH}=await import("@/data/test1Catalog");
const row = {owner:account,status:2,lockedSil:100n,withdrawAt:0n,auditLockUntil:0n,blackbox:false,node:3,shieldUntil:0n};
const connection = {account,chainId:196,provider:{request: async({method})=>{
  if(method==="eth_accounts")return [account];
  if(method==="eth_chainId")return "0xc4";
  assert.fail("No wallet writes allowed");
}}};
function mock(t){
  const state={
    collection:process.env.NEXT_PUBLIC_TCT1_ADDRESS,registeredCount:30n,totalRegisteredWeight:34150000n,
    miningPool:mining,miners:mining,dividendPool:dividends,externalDividendPool:vault,arena:iris,
    genesis,registry,genesisStartTime:5n,genesisLocked:true,isGenesisLive:true,
    fab,engine:fab,boards:registry,mining,materials,pareto,sil,bem,dividends,externalVault:vault,source:fab,
    getChip:{...row},nativeFeeRefunds:37n,verifier:router,
  };
  t.mock.method(client,"getChainId",async()=>196);
  t.mock.method(client,"getBlock",async()=>({number:200n,timestamp:500n}));
  t.mock.method(client,"getCode",async()=>"0x1234");
  t.mock.method(client,"readContract",async({address,functionName,args,blockNumber})=>{
    assert.equal(blockNumber,200n);
    if(functionName==="decimals") return address===sil?18:8;
    if(typeof state[functionName]==="function")return state[functionName](args,address);
    if(!Object.hasOwn(state,functionName))throw Error(functionName);
    return state[functionName];
  });
  return state;
}
test("a configured but unscheduled engine exposes no chip actions before Genesis", async t => {
  const state = mock(t);
  Object.assign(state, { genesisStartTime: 0n, genesisLocked: false, isGenesisLive: false, balanceOf: 1n });
  const simulation = t.mock.method(client, "simulateContract", async () => ({}));
  for (const status of [1, 2, 3]) {
    state.getChip = { ...row, blackbox: true, node: 4, startedAt: 1n, status };
    const chip = await readLiveFabricationChip(1n, account);
    assert.equal(chip.own, true);
    assert.deepEqual([chip.canCancel, chip.canResolve, chip.canShield], [false, false, false]);
    assert.equal(Object.values(chip.exits.allowed).some(Boolean), false);
  }
  assert.equal(simulation.mock.callCount(), 0);
});
test("withdrawal rechecks backing and live owner, validates status on anneal receipt", async t=>{
  const state=mock(t);
  const chip=await readLiveFabricationChip(1n,account);
  assert.equal(chip.exits.allowed.instant,true);
  const send=()=>sendLiveChipAction({kind:"instant",chipId:1n},chip,connection,()=>connection,()=>assert.fail());
  state.getChip.lockedSil=99n;
  await assert.rejects(send,/terms/);
  state.getChip.lockedSil=100n;
  state.getChip.owner=ids[15];
  await assert.rejects(send,/terms/);
  state.getChip={...row,status:3,withdrawAt:700n};
  assert.equal(await confirmedChipAction({from:account,to:fab,logs:[],blockNumber:200n},fab,account,{kind:"anneal",chipId:1n}),"annealed");
});
test("native refund rejects zero recipient, changed amount and wrong account", async t=>{
  const state=mock(t);
  const review=await readRefund(account);
  const claim=(to,s=connection)=>claimRefund(review,to,s,()=>s);
  await assert.rejects(claim(zeroAddress),/invalid/);
  await assert.rejects(claim(account,{...connection,account:fab}),/invalid/);
  state.nativeFeeRefunds=0n;
  await assert.rejects(claim(account),/terms/);
});
test("PoAD verifies both configured tracks and rejects a mismatched router", async t=>{
  const state=mock(t);
  for(const [track,file,leaf,max] of [["PoD-Mul4x6","mul4x6",mul,384n],["PoD-AES-SBox","aes-sbox",aes,768n]]){
    const trackId=keccak256(stringToHex(track));
    Object.assign(state,{verifiers:leaf,TRACK:trackId,MAX_GATES:max,
      frontierOf:([v])=>{assert.equal(v,trackId);return [keccak256("0xab")]},
      blueprints:[account,trackId,{gates:5,depth:2,area:20},100n,true]});
    const data=await readLiveParetoFrontier(track);
    assert.equal(data.leafVerifier,leaf);
    assert.equal(data.designs[0].trackName,track);
    const bytes=readFileSync(new URL("../../examples/fixtures/"+file+".tapnet",import.meta.url));
    assert.equal(parseTrackNetlist(track,bytes),"0x"+bytes.toString("hex"));
    state.verifiers=ids[15];
    assert.equal((await readLiveParetoFrontier(track)).leafVerifier,null);
  }
});
test("unbound registry shows no liquidity, unlinked Quicknet jobs fail closed",async t=>{
  const state=mock(t);
  const data=await readProtocol({blockNumber:200n,externalDividendPool:zeroAddress});
  assert.equal(data.vault,undefined);
  await assert.rejects(readJob(1n,materials),/Unlinked/);
  Object.assign(state,{jobs:[144n,700n,true],anchorBlock:170n,anchoredAt:0n,roundPublishTime:100n});
  const job=await readJob(1n,fab);
  assert.equal(job.state,"pin");
  assert.equal(job.remaining,226n);
});

const landlord = ids[15], rules = ids[14];
const draft = {gates:161,node:3,calibrated:false,payBem:false,boardId:2089n};
function mockV2(t) {
  const state = Object.assign(mock(t), {
    deploymentBlock:1n,registeredCount:1n,isKnown:([id])=>id===2089n,
    registrations:[landlord,0n,7,10000,1250,2,true],ownerOf:landlord,activeHolder:landlord,
    boardRules:rules,REGISTRY:registry,DIRECTORY_HASH:"0x"+TEST1_DIRECTORY_HASH,ready:true,
    genesisHashrate:([id],addr)=>{
      assert.equal(addr,rules);
      return BigInt(test1Rules(id).weight)*10000n;
    },
    mpwInfo:([id],addr)=>[landlord,addr===fab?test1Rules(id).slots:3,1500,1250,true],
    usedSlots:0n,fabricationCost:100n,photoMaskCost:2n,openRedlineNode:3,quote:10n,
    balanceOfBatch:[16n,2n,0n],quoteExternalFee:4n,reforgeCredit:0n,balanceOf:200n,allowance:200n,
    rentPage:[0n,0n,0n],RENT_PAGE_SIZE:16n,
  });
  t.mock.method(client,"getBlockNumber",async()=>200n);
  t.mock.method(client,"getBalance",async()=>200n);
  t.mock.method(client,"getLogs",async()=>[{args:{tokenId:2089n}}]);
  t.mock.method(client,"multicall",async({contracts,blockNumber})=>
    Promise.all(contracts.map(async c=>({status:"success",result:await client.readContract({...c,blockNumber})}))));
  return state;
}

test("V2 factory and market use all five official capacities and only count pending jobs",async t=>{
  const state=mockV2(t);
  for(const [index,boardId] of [2089n,5n,2n,43n,87n].entries()){
    const job={...draft,boardId};
    state.usedSlots=BigInt(index+1);
    const full=await readLiveMpwListing(boardId);
    assert.deepEqual([full.slots,full.availableSlots,full.feeBps,full.yieldBps],[index+1,0,1250,1500]);
    assert.equal((await readLiveFabricationQuote(job,account)).boardEligible,false);
    state.usedSlots--;
    const fresh=await readLiveFabricationQuote(job,account);
    assert.equal(fresh.boardEligible,true);
    assert.equal(fresh.board.slots,index+1);
    assert.equal((await readLiveMpwListing(boardId)).availableSlots,1);
    if(index===0){
      const market=await readLiveMpwMarket(new AbortController().signal);
      assert.equal(market.complete,true);
      assert.equal(market.listings[0].availableSlots,1);
      state.usedSlots++;
      await assert.rejects(()=>sendLiveFabricationAction({kind:"request"},job,fresh,connection,()=>connection,()=>assert.fail()),/quoteChanged/);
    }
  }
});

test("only the owner can use a private V2 board and self-production pays no slot rental",async t=>{
  const state=mockV2(t);
  state.mpwInfo=(_,address)=>[landlord,address===fab?1:3,1500,1250,false];
  assert.equal(await readLiveMpwListing(2089n,account),null);
  assert.equal((await readLiveMpwListing(2089n,landlord)).slots,1);
  assert.equal((await readLiveFabricationQuote(draft,account)).boardEligible,false);
  const own=await readLiveFabricationQuote(draft,landlord);
  assert.equal(own.boardEligible,true);
  assert.equal(own.externalFee,0n);
});

test("prelaunch capacity is informational, V2 mismatches never authorize a quote",async t=>{
  const state=mockV2(t);
  state.miningPool=zeroAddress;
  const pre=await readLiveMpwListing(2089n);
  assert.deepEqual([pre.slots,pre.availableSlots],[1,null]);
  assert.equal(await readLiveRewards(),null);
  state.miningPool=mining;
  for(const [field,bad] of Object.entries({
    boardRules:(_,address)=>address===dividends?zeroAddress:rules,ready:false,REGISTRY:fab,DIRECTORY_HASH:keccak256("0x"),
  })){
    const original=state[field];
    state[field]=bad;
    await assert.rejects(()=>readLiveFabricationQuote(draft,account),/Test1/);
    await assert.rejects(readLiveRewards,/Test1/);
    state[field]=original;
  }
  const original=state.mpwInfo;
  for(const bad of [[landlord,3,1500,1250,true],[landlord,1,1500,1100,true],[account,1,1500,1250,true]]){
    state.mpwInfo=(args,address)=>address===fab?bad:original(args,address);
    assert.equal((await readLiveMpwListing(2089n)).availableSlots,null);
    await assert.rejects(()=>readLiveFabricationQuote(draft,account),/configuration/);
  }
});

test("board mining and SIL, OKB, BEM claims verify active ownership and exact netlist weight",async t=>{
  const state=mockV2(t);
  t.mock.method(client,"call",async()=>({data:toHex(99n,{size:32})}));
  for(const kind of ["board","dividend","okb","bem"]){
    const action={kind,id:2089n};
    assert.equal((await readLiveRewardQuote(action,landlord)).amount,99n);
    await assert.rejects(()=>readLiveRewardQuote(action,account),/active holder/);
    const actual=state.genesisHashrate;
    state.genesisHashrate=1500000n;
    await assert.rejects(()=>readLiveRewardQuote(action,landlord),/weight/);
    state.genesisHashrate=actual;
  }
});

test("rent pagination requires an explicit zero-payout review with unchanged page and wallet",async t=>{
  const state=mockV2(t);
  let amount=0n;
  t.mock.method(client,"call",async()=>({data:toHex(amount,{size:32})}));
  const action={kind:"board",id:2089n};
  const quote=()=>readLiveRewardQuote(action,landlord);
  const wallet={...connection,account:landlord};
  const submit=page=>sendLiveRewardClaim(action,wallet,()=>wallet,page);
  state.rentPage=[16n,0n,16n];
  assert.equal((await quote()).rentPage,undefined);
  state.rentPage=[19n,0n,16n];
  const {rentPage}=await quote();
  assert.deepEqual(rentPage,{count:19n,cursor:0n,end:16n});
  await assert.rejects(()=>submit(),/No reward/);
  await assert.rejects(()=>submit(rentPage),/account or network changed/);
  amount=1n;
  await assert.rejects(()=>submit(rentPage),/new quote/);
  amount=0n;
  state.rentPage=[23n,16n,19n];
  assert.equal((await quote()).rentPage.end,19n);
  await assert.rejects(()=>submit(rentPage),/Rental page changed/);
  state.rentPage=[23n,16n,24n];
  await assert.rejects(quote,/Invalid rent range/);
});
