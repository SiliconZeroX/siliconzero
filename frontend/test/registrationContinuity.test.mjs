import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { zeroAddress } from "viem";

const sources = new URL("../src/", import.meta.url);
registerHooks({
  resolve(name, context, next) {
    if (name.startsWith("@/")) return next(new URL(name.slice(2) + ".ts", sources).href, context);
    if (name.startsWith("./") && context.parentURL?.startsWith(sources.href)) {
      return next(new URL(name + ".ts", context.parentURL).href, context);
    }
    return next(name, context);
  },
});

const alice = "0x0000000000000000000000000000000000000001";
const { test1Rules, summarizeActiveBoards, matchesProfile } = await import("@/lib/test1Rules");
const { registryStats } = await import("@/lib/registryStats");

test("old and new active registrations use the same catalog, ignoring stale weight and unlisted ownership", () => {
  const make = (tokenId, tier, version, owner = alice) => ({
    tokenId, registered: alice, owner, tier, version,
    info: owner === alice ? [owner, [1, 2, 3, 5][tier], 0, 1250, true] : [zeroAddress, 0, 0, 0, false],
  });
  const rows = [make(1817n, 0, 1), make(2089n, 2, 2), make(2104n, 0, 7), make(421n, 3, 1, bob)];
  const expected = { weight: 533, slots: 3, byRarity: [3, 0, 0, 0, 0] };
  assert.deepEqual(registryStats(rows, 4n).rulesPreview, expected);
  assert.deepEqual(summarizeActiveBoards([1817n, 2089n, 2104n], true), expected);
  assert.equal(registryStats(rows, 5n).rulesPreview, null);
  assert.equal(summarizeActiveBoards([1817n, 1817n], true), null);
  assert.equal(summarizeActiveBoards([1817n, 7000n], true), null);
  assert.equal(test1Rules(6182n).weight, 938);
  assert.equal(test1Rules(87n).slots, 5);
});

test("proofs for another Test1 ID, hash or metrics never validate a profile", () => {
  const row = test1Rules(1817n);
  const proof = { tokenId: "1817", sha256: row.sha256, netlist: row };
  assert.ok(matchesProfile(1817n, row, proof));
  for (const patch of [{ tokenId: "421" }, { sha256: "0x00" }, { netlist: { ...row, latch: 1 } }]) {
    assert.equal(matchesProfile(1817n, row, { ...proof, ...patch }), false);
  }
});
const bob = "0x0000000000000000000000000000000000000002";
const block = 78754301n;
Object.assign(process.env, {
  NEXT_PUBLIC_REGISTRY_ADDRESS: "0x0000000000000000000000000000000000000003",
  NEXT_PUBLIC_TCT1_ADDRESS: "0x0e91460d6823c711643e650a9a4c0cc21de41614",
  NEXT_PUBLIC_XLAYER_RPC_URL: "https://rpc.invalid",
});
const { xLayerClient: client, TCT1_ADDRESS } = await import("@/config/chains");
const { readWalletTest1, readLiveToken } = await import("@/lib/prelaunchClient");
const { sendRegistryAction } = await import("@/lib/prelaunchWallet");

// Same-block responses only. The wallet rejects every signing and send method.
function session(t, entries) {
  const rows = new Map(entries);
  function read({ functionName, args }) {
    const row = rows.get(args?.[0]);
    switch (functionName) {
      case "balanceOf": case "registeredCount": return BigInt(rows.size);
      case "collection": return TCT1_ADDRESS;
      case "totalRegisteredWeight": return 1000000n;
      case "miningPool": case "dividendPool": case "externalDividendPool": case "arena": return zeroAddress;
      case "ownerOf": return alice;
      case "activeHolder": return row.active;
      case "registrations": return [row.registered, 0n, 7, 10000, 1250, 0, true];
      case "tierOf": return 0;
      case "genesisHashrate": return row.weight;
      default: assert.fail("Unexpected RPC read: " + functionName);
    }
  }
  t.mock.method(client, "getChainId", async () => 196);
  t.mock.method(client, "getBlockNumber", async () => block);
  t.mock.method(client, "getBlock", async () => ({ number: block }));
  t.mock.method(client, "getCode", async () => "0x01");
  t.mock.method(client, "readContract", async call => {
    assert.equal(call.blockNumber, block);
    return read(call);
  });
  t.mock.method(client, "multicall", async ({ contracts, blockNumber }) => {
    assert.equal(blockNumber, block);
    return contracts.map(call => {
      const result = read(call);
      return result === undefined ? { status: "failure" } : { status: "success", result };
    });
  });
  t.mock.method(client, "simulateContract", async () => assert.fail("No transaction simulation expected"));
  const wallet = { account: alice, chainId: 196, provider: { request: async ({ method }) => {
    if (method === "eth_accounts") return [alice];
    if (method === "eth_chainId") return "0xc4";
    assert.fail("Unexpected wallet request: " + method);
  } } };
  return {
    scan: () => readWalletTest1(alice, new AbortController().signal, [...rows.keys()]),
    stake: tokenId => sendRegistryAction({ type: "stake", tokenId }, wallet, () => wallet, () => assert.fail("No signature expected")),
  };
}

const existing = { registered: alice, active: alice, weight: 1000000n };
test("existing Registry and MPW data survives a cached scan even when weight RPC is unavailable", async t => {
  const { scan, stake } = session(t, [[1817n, existing], [2089n, { ...existing, weight: undefined }]]);
  const inventory = await scan();
  assert.equal(inventory.complete, true);
  assert.equal(inventory.tokens.filter(token => !token.active).length, 0);
  assert.equal(inventory.tokens[1].genesisHashrate, null);
  for (const token of inventory.tokens) {
    assert.equal(token.marketOpen, true);
    assert.equal(token.feeBps, 1250);
    assert.equal(token.version, 7);
  }
  await assert.rejects(stake(1817n), /already registered/);
});

test("conflicting or incomplete RPC records cannot produce a stake prompt, even on manual lookup", async t => {
  const { scan, stake } = session(t, [
    [1817n, existing],
    [2089n, { registered: alice, active: zeroAddress, weight: 0n }],
    [2104n, { registered: bob, active: alice, weight: 1000000n }],
    [421n, { registered: zeroAddress, active: zeroAddress, weight: 1000000n }],
    [6182n, { ...existing, active: undefined }],
  ]);
  const inventory = await scan();
  assert.equal(inventory.complete, false);
  assert.deepEqual(inventory.tokens.map(token => token.tokenId), [1817n]);
  for (const tokenId of [2089n, 2104n, 421n]) {
    await assert.rejects(readLiveToken(tokenId, block), /Inconsistent Test1 registration/);
    await assert.rejects(stake(tokenId), /Inconsistent Test1 registration/);
  }
});

test("only a new holder or a fresh NFT can register, and a later registration stops signing", async t => {
  const transferred = { registered: bob, active: zeroAddress, weight: 0n };
  const { scan, stake } = session(t, [
    [1817n, existing], [2089n, transferred], [2104n, { registered: zeroAddress, active: zeroAddress, weight: 0n }],
  ]);
  const inventory = await scan();
  assert.equal(inventory.complete, true);
  assert.deepEqual(inventory.tokens.filter(token => !token.active).map(token => [token.tokenId, token.stale]),
    [[2089n, true], [2104n, false]]);
  Object.assign(transferred, existing);
  await assert.rejects(stake(2089n), /already registered/);
});
