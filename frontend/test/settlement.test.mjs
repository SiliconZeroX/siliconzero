import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { zeroAddress, getAddress, keccak256, stringToHex } from "viem";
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
