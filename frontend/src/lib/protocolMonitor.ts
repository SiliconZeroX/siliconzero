import { encodeFunctionData, isAddressEqual, parseAbi, parseAbiItem, zeroAddress, type Address, type Hex } from "viem";
import { xLayerClient as client } from "@/config/chains";
import { requireLiveDeployment, type LiveSnapshot } from "./prelaunchClient";
import { quicknetWindow } from "./quicknetWindow";

export const quicknet = "0x192BD07159f7EaDf83B49dAae23285d50b67a6e0";
const proofAbi = parseAbi([
  "function fab() view returns(address)", "function arena() view returns(address)",
  "function jobs(uint256) view returns(uint64,uint64,bool)", "function probeJobs(bytes32) view returns(uint64,uint64)",
  "function anchorBlock(uint64) view returns(uint64)", "function anchoredAt(uint64) view returns(uint64)",
  "function pinRoundAnchor(uint64)", "function roundPublishTime(uint64) view returns(uint256)",
  "function proveRound(bytes,uint64)",
]);
const vaultAbi = parseAbi([
  "function genesis() view returns(address)", "function registry() view returns(address)",
  "function bem() view returns(address)", "function sil() view returns(address)",
  "function vault() view returns(address)", "function executor() view returns(address)",
  "function factory() view returns(address)", "function wrappedNative() view returns(address)",
  "function getPair(address,address) view returns(address)", "function balanceOf(address) view returns(uint256)",
  "function genesisPolReserve(address) view returns(uint256)", "function availableRevenue(address) view returns(uint256)",
  "function lastBuybackAt(address) view returns(uint256)", "function dividendLiability(address) view returns(uint256)",
  "function getReserves() view returns(uint112,uint112,uint32)",
]);
export async function checkEntropy(blockNumber: bigint) {
  if (await client.getChainId() !== 196) throw Error("Wrong chain");
  const c = { address: quicknet, abi: proofAbi, blockNumber } as const;
  const [fab, arena] = await Promise.all([
    client.readContract({ ...c, functionName: "fab" }), client.readContract({ ...c, functionName: "arena" }),
  ]);
  return { fab, arena };
}

export async function readProtocol(snapshot: LiveSnapshot) {
  const { blockNumber, externalDividendPool: address } = snapshot;
  const entropy = await checkEntropy(blockNumber);
  if (!address || address === zeroAddress) return { entropy };
  const { registry, genesis } = requireLiveDeployment();
  const links = (contract: Address) => ({ address: contract, abi: vaultAbi, blockNumber }) as const;
  const vault = links(address);
  const [boards, clock, bem, sil, executor] = await Promise.all([
    client.readContract({ ...vault, functionName: "registry" }), client.readContract({ ...vault, functionName: "genesis" }),
    client.readContract({ ...vault, functionName: "bem" }), client.readContract({ ...vault, functionName: "sil" }),
    client.readContract({ ...vault, functionName: "executor" }),
  ]);
  if (!genesis || !isAddressEqual(clock, genesis) || !isAddressEqual(boards, registry)) throw Error("Invalid vault");
  const route = links(executor);
  const [bound, factory, wrapped, balance, currency] = await Promise.all([
    client.readContract({ ...route, functionName: "vault" }), client.readContract({ ...route, functionName: "factory" }),
    client.readContract({ ...route, functionName: "wrappedNative" }),
    client.readContract({ ...links(sil), functionName: "balanceOf", args: [address] }),
    client.readContract({ ...links(clock), functionName: "sil" }),
  ]);
  if (!isAddressEqual(bound, address) || !isAddressEqual(currency, sil) ||
    !isAddressEqual(bem, "0x60e62efa9405d6873c5deabd4e6cc91c25363952")) throw Error("Inconsistent vault");
  const pools = await Promise.all([zeroAddress, bem].map(async asset => {
    const contract = { ...vault, args: [asset] } as const;
    const [reserve, pending, last, liability, pair] = await Promise.all([
      client.readContract({ ...contract, functionName: "genesisPolReserve" }),
      client.readContract({ ...contract, functionName: "availableRevenue" }),
      client.readContract({ ...contract, functionName: "lastBuybackAt" }),
      client.readContract({ ...contract, functionName: "dividendLiability" }),
      client.readContract({ ...links(factory), functionName: "getPair", args: [sil, asset === zeroAddress ? wrapped : asset] }),
    ]);
    const liquidity = pair !== zeroAddress ? await Promise.all([
      client.readContract({ ...links(pair), functionName: "getReserves" }),
      client.readContract({ ...links(pair), functionName: "balanceOf", args: ["0x000000000000000000000000000000000000dead"] }),
    ]) : null;
    const recent = await client.getLogs({
      address, event: parseAbiItem("event GenesisPolLocked(address indexed asset,uint256 externalAmount,uint256 silAmount,address lpToken,uint256 lpAmount)"),
      args: { asset }, fromBlock: blockNumber - 99n, toBlock: blockNumber, strict: true,
    }).catch(() => undefined);
    return { asset, reserve, pending, last, liability, pair, recent,
      funded: Boolean(liquidity && liquidity[0][0] && liquidity[0][1]), sinkBalance: liquidity?.[1] };
  }));
  return { entropy, vault: { address, balance, pools } };
}

export async function readJob(id: bigint | Hex, expected: Address) {
  const block = await client.getBlock({ blockTag: "latest" });
  const blockNumber = block.number;
  const c = { address: quicknet, abi: proofAbi, blockNumber } as const;
  const { fab, arena } = await checkEntropy(blockNumber);
  const bound = typeof id === "bigint" ? fab : arena;
  if (bound === zeroAddress || !isAddressEqual(bound, expected)) throw Error("Unlinked adapter");
  const [round, deadline] = typeof id === "bigint"
    ? await client.readContract({ ...c, functionName: "jobs", args: [id] })
    : await client.readContract({ ...c, functionName: "probeJobs", args: [id] });
  if (!round) throw Error("No pending assignment");
  const query = { ...c, args: [round] } as const;
  const [target, anchored, publication] = await Promise.all([
    client.readContract({ ...query, functionName: "anchorBlock" }),
    client.readContract({ ...query, functionName: "anchoredAt" }),
    client.readContract({ ...query, functionName: "roundPublishTime" }),
  ]);
  const window = quicknetWindow(block.timestamp, blockNumber, deadline, target, anchored);
  return { round, deadline, publication, blockNumber, target, ...window,
    canProve: window.state === "waiting" && block.timestamp >= publication };
}

// Return only unsigned data. No wallet request is made by this monitor.
export async function prepareProof(id: bigint | Hex, expected: Address, round: bigint) {
  const job = await readJob(id, expected);
  if (job.round !== round) throw Error("Round changed");
  if (job.state === "pin" && job.blockNumber > job.target) {
    const request = { address: quicknet, abi: proofAbi, functionName: "pinRoundAnchor", args: [round] } as const;
    await client.simulateContract(request);
    return encodeFunctionData(request);
  }
  if (!job.canProve) throw Error("Not ready");
  const url = "https://api.drand.sh/52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971/public/" + round;
  const response = await fetch(url, { signal: AbortSignal.timeout(10000), redirect: "error" });
  if (!response.ok) throw Error("Missing signature");
  const data = await response.json();
  if (data.round !== Number(round) || !/^[0-9a-f]{96}$/i.test(data.signature)) throw Error("Invalid beacon");
  const request = { address: quicknet, abi: proofAbi, functionName: "proveRound", args: [("0x" + data.signature) as Hex, round] } as const;
  await client.simulateContract(request);
  return encodeFunctionData(request);
}
