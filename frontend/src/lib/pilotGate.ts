import { isAddress, isAddressEqual, parseAbi, zeroAddress, type Abi, type Address, type PublicClient } from "viem";

// Only the reviewed X Layer release can enable the shared foundry. Never use a URL,
// a local season save, a client clock, or a synthetic balance as a launch signal.
export const PILOT_REGISTRY = "0x21f89cf1622a10e4795d689e81109b558118c09b";
const collection = "0x0e91460d6823c711643e650a9a4c0cc21de41614";
const quicknet = "0x192bd07159f7eadf83b49daae23285d50b67a6e0";
const keys = ["registry","genesis","rules","mining","dividends","vault","fab","iris","materials","sil","nft","market","artwork"] as const;
type Key = typeof keys[number];
export type PilotConfig = Readonly<Record<Key, Address>>;
type Reader = Pick<PublicClient, "getChainId" | "getBlock" | "multicall">;

export function pilotConfig(settings: Partial<Record<Key,string | undefined>>): PilotConfig | null {
  const d = {} as Record<Key, Address>;
  for (const key of keys) {
    const value = settings[key]?.trim();
    if (!value || !isAddress(value) || isAddressEqual(value, zeroAddress)) return null;
    d[key] = value;
  }
  const unique = new Set([...Object.values(d), collection, quicknet].map(x => x.toLowerCase()));
  return unique.size === keys.length + 2 && isAddressEqual(d.registry, PILOT_REGISTRY) ? Object.freeze(d) : null;
}

export const seasonRelease = pilotConfig({
  registry: process.env.NEXT_PUBLIC_REGISTRY_ADDRESS, genesis: process.env.NEXT_PUBLIC_GENESIS_VAULT_ADDRESS,
  rules: process.env.NEXT_PUBLIC_BOARD_RULES_ADDRESS, mining: process.env.NEXT_PUBLIC_MINING_POOL_ADDRESS,
  dividends: process.env.NEXT_PUBLIC_TCT1_DIVIDEND_POOL_ADDRESS, vault: process.env.NEXT_PUBLIC_POL_VAULT_ADDRESS,
  fab: process.env.NEXT_PUBLIC_FAB_ENGINE_ADDRESS, iris: process.env.NEXT_PUBLIC_IRIS_ARENA_ADDRESS,
  materials: process.env.NEXT_PUBLIC_MATERIALS_ADDRESS, sil: process.env.NEXT_PUBLIC_SIL_ADDRESS,
  nft: process.env.NEXT_PUBLIC_CHIP_NFT_ADDRESS, market: process.env.NEXT_PUBLIC_CHIP_EXCHANGE_ADDRESS,
  artwork: process.env.NEXT_PUBLIC_CHIP_ARTWORK_ADDRESS,
});
const abi = parseAbi([
  "function ready() view returns (bool)", "function DIRECTORY_HASH() view returns (bytes32)",
  "function genesisLocked() view returns (bool)", "function genesisStartTime() view returns (uint256)",
  "function isGenesisLive() view returns (bool)", "function deploymentBlock() view returns (uint256)",
]);
const addressAbi = (name:string) => [{type:"function", name, inputs:[], outputs:[{type:"address"}], stateMutability:"view"}] as const;

export async function pilotGate(client:Reader, d:PilotConfig, directory:string) {
  if (!pilotConfig(d) || await client.getChainId() !== 196) throw Error("Release mismatch");
  const {number:blockNumber,timestamp,hash} = await client.getBlock({blockTag:"latest"});
  const links:[Address,string,Address][] = [
    [d.registry,"collection",collection],[d.registry,"miningPool",d.mining],[d.registry,"dividendPool",d.dividends],
    [d.registry,"externalDividendPool",d.vault],[d.registry,"arena",d.iris],[d.rules,"REGISTRY",d.registry],
    [d.genesis,"launchRegistry",d.registry],[d.genesis,"miners",d.mining],[d.genesis,"boardRules",d.rules],
    [d.genesis,"sil",d.sil],[d.sil,"genesis",d.genesis],[d.materials,"genesis",d.genesis],[d.materials,"engine",d.fab],
    [d.fab,"boards",d.registry],[d.fab,"boardRules",d.rules],[d.fab,"exchange",d.market],[d.fab,"chipNFT",d.nft],
    [d.fab,"sil",d.sil],[d.fab,"materials",d.materials],[d.fab,"mining",d.mining],[d.fab,"arena",d.iris],
    [d.mining,"source",d.fab],[d.fab,"dividends",d.dividends],[d.fab,"externalVault",d.vault],
    [d.materials,"sil",d.sil],[d.materials,"arena",d.iris],[d.fab,"entropy",quicknet],[quicknet,"fab",d.fab],[quicknet,"arena",d.iris],
    [d.nft,"factory",d.fab],[d.nft,"artwork",d.artwork],[d.market,"chips",d.nft],[d.market,"currency",d.sil],
  ];
  for(const p of [d.mining,d.dividends,d.vault]) links.push([p,"registry",d.registry],[p,"boardRules",d.rules],[p,"genesis",d.genesis]);
  const checks = [
    {address:d.registry, abi, functionName:"deploymentBlock"},
    {address:d.rules, abi, functionName:"DIRECTORY_HASH"}, {address:d.rules, abi, functionName:"ready"},
    ...[d.genesis,d.materials].flatMap(address => (["genesisLocked","genesisStartTime","isGenesisLive"] as const)
      .map(functionName => ({address,abi,functionName}))),
  ] as const;
  const contracts:{address:Address;abi:Abi;functionName:string}[] = [...checks,...links.map(([address,functionName]) =>
    ({address,functionName,abi:addressAbi(functionName)}))];
  const results: readonly unknown[] = await client.multicall({multicallAddress:"0xcA11bde05977b3631167028862bE2a173976CA11",
    allowFailure:false, blockNumber, contracts});
  const [deployment,table,ready,locked,start,live,lockedB,startB,liveB,...values] = results;
  if (deployment!==77843145n || table!=="0x"+directory || ready!==true || values.length!==links.length ||
    !links.every(([, , target],i) => typeof values[i]==="string" && values[i].toLowerCase()===target.toLowerCase()) ||
    locked!==lockedB || start!==startB || live!==liveB || typeof start!=="bigint" || locked!==(start>0n) ||
    live!==(locked && timestamp>=start) || !hash || (await client.getBlock({blockNumber})).hash!==hash)
    throw Error("Inconsistent release");
  return {blockNumber,now:timestamp,live:live===true, start};
}

export function silUnits(input:string) {
  if (!/^(?:0|[1-9]\d{0,58})(?:\.\d{1,18})?$/.test(input)) return null;
  const [whole,fraction=""] = input.split(".");
  const amount = BigInt(whole + fraction.padEnd(18,"0"));
  return amount>0n && amount<(1n<<256n) ? amount : null;
}
