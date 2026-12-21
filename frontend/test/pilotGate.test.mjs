import test from "node:test";
import assert from "node:assert/strict";
import { zeroAddress } from "viem";
import { pilotConfig, pilotGate, silUnits, PILOT_REGISTRY } from "../src/lib/pilotGate.ts";

const d = Object.fromEntries(["genesis","rules","mining","dividends","vault","fab","iris","materials","sil","nft","market","artwork"]
  .map((k,i)=>[k,"0x"+(i+1).toString(16).repeat(40)]));
d.registry = PILOT_REGISTRY;
const hash = "f".repeat(64);
const quicknet="0x192bd07159f7eadf83b49daae23285d50b67a6e0";
function client({time=500n, timestamp=500n,wrong={},chain=196,reorg=false}={}) {
  const matches = { collection:"0x0e91460d6823c711643e650a9a4c0cc21de41614", miningPool:d.mining,dividendPool:d.dividends,
    externalDividendPool:d.vault, arena:d.iris, REGISTRY:d.registry, launchRegistry:d.registry, miners:d.mining,
    boardRules:d.rules,sil:d.sil,genesis:d.genesis,engine:d.fab,boards:d.registry,exchange:d.market,chipNFT:d.nft,
    source:d.fab,dividends:d.dividends,externalVault:d.vault,materials:d.materials,mining:d.mining,entropy:quicknet,fab:d.fab,factory:d.fab,artwork:d.artwork,chips:d.nft,
    currency:d.sil, registry:d.registry, deploymentBlock:77843145n, DIRECTORY_HASH:"0x"+hash,ready:true,genesisLocked:time>0n,
    genesisStartTime:time,isGenesisLive:time>0n && timestamp>=time,...wrong };
  return {getChainId:async()=>chain,getBlock:async({blockNumber})=>({number:800n,hash:reorg&&blockNumber?"new":"old",timestamp}),
    multicall:async({allowFailure,blockNumber,contracts})=>{
      assert.equal(allowFailure,false);assert.equal(blockNumber,800n);
      return contracts.map(({functionName})=>{assert.ok(functionName in matches);return matches[functionName]});
    }};
}
test("Pioneer release rejects partial, duplicate, zero and unrelated Registry addresses",()=>{
  assert.deepEqual(pilotConfig(d), d);
  for(const fix of [{nft:undefined},{market:d.fab},{iris:zeroAddress},{registry:"0x"+"e".repeat(40)}])
    assert.equal(pilotConfig({...d,...fix}),null);
});
test("Pioneer launch depends only on the verified block, not on client time or a target count",async()=>{
  for(const [time,live] of [[0n,false],[501n,false],[500n,true],[411n,true]])
    assert.equal((await pilotGate(client({time}),d,hash)).live,live);
});
test("Pioneer fails closed on different chain, reorg, incomplete import or crossed wiring",async()=>{
  for (const bad of [{chain:1952},{reorg:true},...[{genesisLocked:false},{genesisStartTime:0n},{ready:false},
    {DIRECTORY_HASH:"0x" + "b".repeat(64)},{miners:zeroAddress},{fab:d.rules},{chips:d.fab},{currency:d.market},
    {externalDividendPool:d.fab},{deploymentBlock:0n}].map(wrong=>({wrong}))])
    await assert.rejects(pilotGate(client(bad),d,hash));
});
test("No rounding, scientific notation or negative amounts in funded orders",()=>{
  for(const input of ["0","1e3","-1","1.0000000000000000001","01","0.","","0x42"])assert.equal(silUnits(input),null);
  assert.equal(silUnits("4.000000000000000001"),4000000000000000001n);
});
