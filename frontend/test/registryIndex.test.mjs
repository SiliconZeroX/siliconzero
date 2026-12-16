import assert from "node:assert/strict";
import test from "node:test";
import { decodeFunctionData, encodeFunctionResult, getAddress, zeroAddress } from "viem";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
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
});

const address = id => getAddress("0x" + id.toString(16).padStart(40, "0"));
const [registry, genesis, alice, bob] = [50, 51, 52, 53].map(address);
Object.assign(process.env, {
  NEXT_PUBLIC_TCT1_ADDRESS: "0x0e91460d6823c711643e650a9a4c0cc21de41614",
  NEXT_PUBLIC_REGISTRY_ADDRESS: registry,
  NEXT_PUBLIC_GENESIS_VAULT_ADDRESS: genesis,
  NEXT_PUBLIC_REGISTRY_DEPLOYMENT_BLOCK: "10",
  NEXT_PUBLIC_XLAYER_RPC_URL: "https://rpc.invalid",
});
const { xLayerClient: client } = await import("@/config/chains");
const { readBoardReport, readBoardHistory, readWalletEvents } = await import("@/lib/registryIndex");
const { cachedBoardIds, saveBoardIds, registryStats } = await import("@/lib/registryStats");
const { readWalletTest1, readLiveSnapshot } = await import("@/lib/prelaunchClient");
const { sendRegistryAction } = await import("@/lib/prelaunchWallet");
const { TEST1_COLLECTION, validateNetlistBytes, NetlistProofError, readTest1Netlist } = await import("@/lib/tapeNetlist");
const { tapeCodeTest1Abi } = await import("@/lib/abis");
const { readCachedWalletIds, saveWalletIds } = await import("@/lib/walletTest1Cache");
const blockNumber = 999n;
const signal = () => new AbortController().signal;
const row = (id, owner, registered, tier = 0, open = false) => ({
  tokenId: BigInt(id), owner, registered, tier, version: 1, info: owner === registered
    ? [owner, [1, 2, 3, 5][tier], (tier + 1) * 500, 1200, open]
    : [zeroAddress, 0, 0, 0, false],
});

function mockClient(t, boards) {
  const map = new Map();
  const checked = [];
  const calls = [];
  const state = { balance: 1n, mining: zeroAddress, deny: "", failLogs: false };
  globalThis.localStorage = { getItem: key => map.get(key), setItem: (key, value) => map.set(key, value) };
  t.after(() => { delete globalThis.localStorage; });
  const read = ({ functionName: name, args }) => {
    const item = boards.find(r => r.tokenId === args?.[0]);
    switch (name) {
      case "isKnown": checked.push(args[0]); return Boolean(item?.registered && item.registered !== zeroAddress);
      case "ownerOf": if (item) return item.owner; throw Error("No token");
      case "activeHolder": return item.info[0];
      case "registrations": return [item.registered, 0n, item.version, 10_000, 1200, item.tier, item.info[4]];
      case "mpwInfo": return item.info;
      case "tierOf": return item.tier;
      case "genesisHashrate": return item.info[0] === zeroAddress ? 0n : 1000000n;
      case "registeredCount": return BigInt(boards.length);
      case "balanceOf": return state.balance;
      case "miningPool": return state.mining;
      case "collection": return TEST1_COLLECTION;
      case "totalRegisteredWeight": return 1000000n;
      case "externalDividendPool": case "dividendPool": case "arena": return zeroAddress;
      default: throw Error("Unknown call " + name);
    }
  };
  t.mock.method(client, "getChainId", async () => 196);
  t.mock.method(client, "getBlock", async () => ({ number: blockNumber, timestamp: 1234n }));
  t.mock.method(client, "getBlockNumber", async () => blockNumber);
  t.mock.method(client, "getCode", async () => "0x01");
  t.mock.method(client, "readContract", async call => { calls.push(call); return read(call); });
  t.mock.method(client, "getLogs", async () => {
    if (state.failLogs) throw Error("Node rejected query");
    return boards.map(item => ({ args: { tokenId: item.tokenId } }));
  });
  t.mock.method(client, "multicall", async ({ blockNumber: block, contracts }) => {
    assert.equal(block, blockNumber);
    if (contracts[0]?.functionName === state.deny) throw Error("Node rejected multicall");
    return contracts.map(call => {
      try { return { status: "success", result: read(call) }; }
      catch { return { status: "failure" }; }
    });
  });
  return { state, checked, calls };
}

test("count only current owners, deduplicate wallets, distinguish stale registrations and listed capacity", () => {
  const rows = [row(1, alice, alice, 3, true), row(2, alice, alice, 1), row(3, alice, bob, 3, true)];
  const stats = registryStats(rows, 3n);
  assert.equal(stats.active, 2);
  assert.equal(stats.wallets, 1);
  assert.equal(stats.slots, 5);
  assert.deepEqual(stats.tiers, [0, 1, 0, 1]);
  assert.deepEqual(stats.stale.map(item => item.tokenId), [3n]);
  assert.equal(stats.complete, true);
  assert.equal(registryStats(rows, 4n).complete, false);
  assert.throws(() => registryStats([rows[1], rows[1]], 2n), /Invalid registration/);
  assert.throws(() => registryStats([{ ...rows[2], info: rows[0].info }], 1n), /Inconsistent/);
});

test("the Registry remains available when a proposed Genesis address precedes a pool binding", async t => {
  const { state, calls } = mockClient(t, [row(1, alice, alice)]);
  const snapshot = await readLiveSnapshot();
  assert.equal(snapshot.genesisState, "unconfigured");
  assert.equal(snapshot.awaitingBinding, true);
  assert.equal(snapshot.genesisStartTime, 0n);
  assert.equal(snapshot.registeredCount, 1n);
  assert.equal(calls.some(c => c.address === genesis), false);
  state.mining = address(54);
  await assert.rejects(readLiveSnapshot(), /Unknown call/);
});

test("registry hints require a new ownership check and missing registrations are recovered even with denied logs", async t => {
  const rows = [row(3, alice, alice), row(9971, bob, alice)];
  const { state, checked } = mockClient(t, rows);
  const context = { registry, registeredCount: 2n, blockNumber };
  saveBoardIds(registry, [3n, 4n]);
  state.failLogs = true;
  const first = await readBoardReport(context, signal());
  assert.equal(first.active, 1);
  assert.deepEqual(cachedBoardIds(registry), [3n, 9971n]);
  rows[1] = row(9971, bob, bob);
  checked.length = 0;
  const next = await readBoardReport(context, signal());
  assert.equal(next.active, 2);
  assert.deepEqual(checked, [3n, 9971n]);
  state.deny = "isKnown";
  assert.equal((await readBoardReport(context, signal())).complete, false);
  state.deny = "ownerOf";
  await assert.rejects(readBoardReport(context, signal()), /Node rejected multicall/);
});

test("a transferred token cannot survive the wallet cache, even with the same balance or a wallet switch", async t => {
  const { state } = mockClient(t, [row(1, bob, alice), row(9990, alice, alice)]);
  saveWalletIds(alice, [1n]);
  assert.deepEqual(readCachedWalletIds(bob), []);
  state.failLogs = true;
  const lookup = await readWalletTest1(alice, signal(), readCachedWalletIds(alice));
  assert.equal(lookup.complete, true);
  assert.deepEqual(lookup.tokens.map(token => token.tokenId), [9990n]);
  const second = await readWalletTest1(bob, signal(), [1n]);
  assert.equal(second.tokens[0].stale, true);
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(readWalletTest1(alice, aborted.signal), { name: "AbortError" });
  state.deny = "ownerOf";
  const partial = await readWalletTest1(alice, signal(), [9990n]);
  assert.equal(partial.complete, false);
  assert.deepEqual(partial.tokens, []);
});

test("registration version search finds real event blocks even with multiple changes per block", async t => {
  t.mock.method(client, "readContract", async ({ functionName, blockNumber: block }) => {
    if (functionName === "deploymentBlock") return 10n;
    return block >= 801n ? 3 : block >= 101n ? 1 : 0;
  });
  t.mock.method(client, "getLogs", async ({ fromBlock, toBlock, event, args }) => {
    assert.equal(args.tokenId, 42n);
    assert.equal(fromBlock, toBlock);
    assert.ok([801n, 101n].includes(fromBlock));
    if (event.name === "Unregistered" && fromBlock === 101n) return [];
    return [{ eventName: event.name, args: { holder: alice }, transactionHash: "0x1122", logIndex: event.name === "Unregistered" ? 1 : 2 }];
  });
  const history = await readBoardHistory(registry, 42n, blockNumber, signal());
  assert.deepEqual(history.map(r => [r.blockNumber, r.holder, r.version]), [[801n, alice, 3], [801n, zeroAddress, 2], [101n, alice, 1]]);
});

test("wallet activity scopes both Transfer directions, deduplicates self transfers and surfaces RPC failure", async t => {
  let deny = false;
  t.mock.method(client, "getLogs", async ({ args, fromBlock, toBlock }) => {
    assert.equal(fromBlock, 900n);
    assert.equal(toBlock, 999n);
    const transfer = (from, to, index) => ({
      args: { from, to, tokenId: 1n }, eventName: "Transfer", blockNumber: 991n, logIndex: index, transactionHash: "0x01",
    });
    if (args?.from) return [transfer(alice, alice, 2), transfer(alice, bob, 3)];
    if (args?.to) return [transfer(alice, alice, 2), transfer(bob, alice, 1)];
    if (deny) throw Error("Unable to read events");
    return [1n, 2n].map(tokenId => ({
      args: { tokenId, open: true }, eventName: "MarketConfigured", blockNumber: 990n, logIndex: Number(tokenId), transactionHash: "0x02",
    }));
  });
  const page = await readWalletEvents(registry, alice, [1n], 999n, signal());
  assert.deepEqual(page.events.map(row => row.kind), ["outgoing", "self", "incoming", "opened"]);
  deny = true;
  await assert.rejects(readWalletEvents(registry, alice, [1n], 999n, signal()), /Unable to read events/);
});

test("registration removals fail closed on changed owners, versions, no-op sync or a switched wallet", async t => {
  mockClient(t, [row(1, alice, alice), row(2, bob, alice)]);
  const session = { account: alice, chainId: 196, provider: { request: async ({ method }) => {
    if (method === "eth_accounts") return [alice];
    if (method === "eth_chainId") return "0xc4";
    assert.fail("Unexpected wallet interaction");
  } } };
  const submit = (action, current = () => session) => sendRegistryAction(action, session, current, () => assert.fail("No signature allowed"));
  await assert.rejects(submit({ type: "unregister", tokenId: 2n, version: 1 }), /must still own/);
  await assert.rejects(submit({ type: "unregister", tokenId: 1n, version: 2 }), /registration has changed/);
  await assert.rejects(submit({ type: "sync", tokenId: 1n, version: 1, owner: alice }), /registration changed/);
  await assert.rejects(submit({ type: "sync", tokenId: 2n, version: 1, owner: alice }), /registration changed/);
  t.mock.method(client, "simulateContract", async () => ({ request: {}, result: false }));
  await assert.rejects(submit({ type: "sync", tokenId: 2n, version: 1, owner: bob }), /already synchronized/);
  let checks = 0;
  await assert.rejects(submit({ type: "unregister", tokenId: 1n, version: 1 }, () => ++checks === 1 ? session : { ...session, account: bob }), /account changed/);
});

test("a one-byte netlist mismatch is classified as integrity failure", async () => {
  const bytes = new Uint8Array([42, 43]);
  const expected = "0x" + Buffer.from(await crypto.subtle.digest("SHA-256", bytes)).toString("hex");
  await validateNetlistBytes(bytes, bytes.length, expected);
  bytes[0] ^= 1;
  await assert.rejects(validateNetlistBytes(bytes, bytes.length, expected), error => error instanceof NetlistProofError && error.code === "commitment");
});

test("netlist proof uses the configured fallback and distinguishes unavailable TapeRelay data", async t => {
  const bytes = Uint8Array.of(84, 65, 80, 78, 69, 84, 1, 0, 0, 0, 0, 2, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 3);
  const sha256 = "0x" + Buffer.from(await crypto.subtle.digest("SHA-256", bytes)).toString("hex");
  const meta = "https://nft.taperelay.com/421";
  const file = "https://relay1.taperelay.com/421.tapnet";
  const realCalls = [];
  let denyRelay = false;
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    realCalls.push(url.host);
    if (url.host === "rpc.invalid") throw Error("RPC timeout");
    if (url.href === file) return denyRelay ? new Response(null, { status: 503 }) : new Response(bytes);
    if (url.href === meta) return Response.json({ tap: {
      id: "eip155:196/erc721:" + TEST1_COLLECTION + "/421", state: "revealed",
      netlist: { format: "tapnet/1", sha256, bytes: bytes.length, nIn: 2, nOut: 1, nand: 1, latch: 0, uris: [file] },
    } });
    assert.equal(url.host, "rpc.xlayer.tech");
    const { id, method, params } = JSON.parse(init.body);
    let result;
    if (method === "eth_chainId") result = "0xc4";
    else if (method === "eth_blockNumber") result = "0xf1";
    else {
      assert.equal(method, "eth_call");
      const { functionName } = decodeFunctionData({ abi: tapeCodeTest1Abi, data: params[0].data });
      result = encodeFunctionResult({ abi: tapeCodeTest1Abi, functionName, result: functionName === "ownerOf" ? alice : meta });
    }
    return Response.json({ jsonrpc: "2.0", id, result });
  });
  const proof = await readTest1Netlist(421n);
  assert.equal(proof.netlist.nand, 1);
  assert.equal(proof.sha256, sha256);
  assert.ok(realCalls.includes("rpc.invalid") && realCalls.includes("rpc.xlayer.tech"));
  denyRelay = true;
  await assert.rejects(readTest1Netlist(421n), error => error instanceof NetlistProofError && error.code === "relay");
});
