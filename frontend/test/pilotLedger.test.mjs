import assert from "node:assert/strict";
import test from "node:test";
import {
  decodeFunctionData, decodeFunctionResult, encodeAbiParameters, encodeFunctionResult, keccak256, parseAbiParameters,
  zeroAddress, zeroHash,
} from "viem";
import { readPilotChip, readPilotLedger, readPilotOrder } from "../src/lib/pilotLedger.ts";
import { chipAbi, chipInteractions } from "../src/lib/chipInteractions.ts";

const address = digit => "0x" + digit.repeat(40);
const d = { fab: address("1"), nft: address("2"), market: address("3") };
const maker = address("4"), buyer = address("5"), state = "0x" + "ab".repeat(32);
const spec = keccak256(encodeAbiParameters(parseAbiParameters("string,uint8,uint8,uint32"),
  ["SiliconZero.Chip.v1", 3, 2, 1]));
const block = { number: 902n, timestamp: 500n, hash: state };

function rpc(options = {}) {
  const calls = [], batches = [];
  const stats = { direct: 0, max: 0 };
  let blocks = 0;
  function apply({ address: target, abi, functionName, args = [] }) {
    calls.push({ target, functionName, args });
    const id = args[0];
    const status = options.status ?? (id === 4n ? 1 : id === 3n ? 2 : id === 2n ? 3 : 4);
    const holder = options.holder ?? (id === 3n ? buyer : maker);
    const results = {
      nextChipId: 5n, nextOrderId: 5n, nextListingId: 21n, pendingRigCount: 1n,
      rigCount: 1n, escrowed: 202n, balanceOf: 1n,
      getChip: {
        owner: holder, landlord: maker, probeRecipient: zeroAddress,
        startedAt: 1n, withdrawAt: 0n, auditLockUntil: 0n, probeStart: 0n, probeUntil: 0n,
        gates: 110, motherboardVersion: 2, rentBps: 0, yieldBps: status === 1 ? 6500 : 10000,
        node: 3, status, calibrated: status !== 1, mounted: true, blackbox: false, payBem: false,
        motherboard: 421n, externalFee: 0n, paidSil: 100n, creditUsed: 0n,
        lockedSil: 60n, blueprint: zeroHash, trojanSeed: zeroHash, shieldUntil: 0n,
      },
      batches: [10n, 100n, 14, 2], orderTerms: [1n, 1, 10000],
      listings: id === 3n ? [20n, buyer, 501n, 90n, state] : [0n, zeroAddress, 0n, 0n, zeroHash],
      manufacturerOf: status === 1 ? zeroAddress : maker, issuedAt: status === 1 ? 0n : 120n,
      ownerOf: holder, tradeState: status === 2 ? state : zeroHash, deliveryReady: false,
      getApproved: d.market, isApprovedForAll: false,
      orders: [buyer, 40n, id === 1n ? 3 : id === 2n ? 2 : 1, maker,
        id === 4n ? 501n : 500n, id === 1n ? state : spec, 101n, id === 2n ? 3n : 0n],
      minimumLockedSil: 55n, firstEligibleId: 2n, ...options.values,
    };
    assert.ok(functionName in results, functionName);
    if (options.fail === functionName) throw new Error("Unavailable RPC");
    // Round trip the result through the real ABI, including Solidity enum, tuple and uint widths.
    const data = encodeFunctionResult({ abi, functionName, result: results[functionName] });
    return decodeFunctionResult({ abi, functionName, data });
  }
  const client = {
    async getChainId() { return options.chain ?? 196; },
    async getBlock(request) {
      ++blocks;
      const latest = !options.pinned && (blocks === 1 || (options.integrated && request.blockTag === "latest"));
      assert.deepEqual(request, latest ? { blockTag: "latest" } : { blockNumber: block.number });
      return options.reorg && blocks > 1 ? { ...block, hash: zeroHash } : block;
    },
    async multicall({ contracts, blockNumber, multicallAddress, allowFailure }) {
      assert.equal(blockNumber, block.number);
      assert.equal(multicallAddress.toLowerCase(), "0xca11bde05977b3631167028862be2a173976ca11");
      assert.equal(allowFailure, false);
      assert.ok(contracts.length <= 24);
      batches.push(contracts.length);
      if (options.direct) throw new Error("No Multicall3");
      return contracts.map(apply);
    },
    async readContract(call) {
      assert.ok(options.direct || options.fail || options.integrated, "unexpected direct RPC fallback");
      assert.equal(call.blockNumber, block.number);
      stats.max = Math.max(stats.max, ++stats.direct);
      await new Promise(resolve => setImmediate(resolve));
      stats.direct--;
      return apply(call);
    },
  };
  return { client, calls, stats, batches };
}

test("pilot ledger reads a single mainnet block and distinguishes production, ownership and current asks", async () => {
  const { client, calls } = rpc();
  const ledger = await readPilotLedger(client, d, { account: buyer });
  assert.deepEqual([ledger.blockNumber, ledger.now, ledger.totalChips, ledger.totalOrders,
    ledger.totalListings, ledger.pending, ledger.rigs, ledger.escrowed, ledger.ownedCount],
    [902n, 500n, 4n, 4n, 20n, 1n, 1n, 202n, 1n]);
  assert.deepEqual(ledger.chips.map(c => c.status), ["pending", "active", "annealing", "melted"]);
  assert.deepEqual(ledger.chips.map(c => c.owner), [null, buyer, maker, null]);
  assert.deepEqual(ledger.chips.map(c => c.cancelAt), [86_410n, 0n, 0n, 0n]);
  assert.equal(ledger.chips[0].needsEntropy, true);
  assert.deepEqual(ledger.mine.map(c => c.tokenId), [3n]);
  assert.equal(ledger.mine[0].manufacturer, maker);
  assert.equal(ledger.mine[0].motherboard, 421n);
  assert.equal(ledger.mine[0].lockedSil, 60n);
  assert.equal(ledger.listings.length, 1);
  assert.equal(ledger.listings[0].listing.price, 90n);
  assert.deepEqual(calls.filter(c => c.functionName === "ownerOf").map(c => c.args[0]), [3n, 2n]);
  assert.deepEqual(ledger.orders.map(o => o.status), ["funded", "expired", "delivered", "refunded"]);
  assert.equal(ledger.orders[0].node, 3);
  assert.equal(ledger.orders[0].lanes, 2);
  assert.equal(ledger.orders[0].minimumLockedSil, 55n);
  assert.equal(ledger.orders[0].firstEligibleId, 2n);
  assert.equal(ledger.orders[2].deliveredId, 3n);
  assert.equal(ledger.orders[3].node, null);
});

test("pilot pages use descending ID ranges with exact bigints and bounded reads, even for deep history", async () => {
  const { client, calls } = rpc({ pinned: true, values: { nextOrderId: 2n } });
  const page = await readPilotLedger(client, d, { blockNumber: 902n, size: 2, page: 1 });
  assert.equal(page.hasMore, false);
  assert.equal(page.ownedCount, null);
  assert.deepEqual(page.chips.map(c => c.tokenId), [2n, 1n]);
  assert.deepEqual(page.orders, []);
  assert.equal(calls.some(c => ["orders", "balanceOf"].includes(c.functionName)), false);
  const large = 2n ** 105n;
  const deep = rpc({ values: { nextChipId: large, nextOrderId: large } });
  const latest = await readPilotLedger(deep.client, d, { size: 2 });
  assert.ok(latest.hasMore);
  assert.equal(latest.chips[0].tokenId, large - 1n);
  assert.equal(latest.orders[1].orderId, large - 2n);
  assert.ok(deep.calls.length < 40);
});

test("pilot listings require current holder, transfer state, approval and a future expiry", async () => {
  for (const values of [
    { listings: [1n, buyer, 500n, 99n, state] }, { listings: [1n, maker, 800n, 99n, state] },
    { listings: [1n, buyer, 800n, 99n, spec] }, { getApproved: zeroAddress }, { tradeState: zeroHash },
  ]) {
    const chip = await readPilotChip(rpc({ values }).client, d, 3n);
    assert.equal(chip.listing.active, false);
    assert.equal(chip.listing.expired, chip.listing.expiresAt <= 500n);
  }
  const operator = rpc({ values: { getApproved: zeroAddress, isApprovedForAll: true } });
  assert.ok((await readPilotChip(operator.client, d, 3n)).listing.active);
  assert.equal((await readPilotOrder(rpc().client, d, 3n)).status, "expired");
});

test("pilot reads fall back to at most four pinned calls and reject stale, wrong-chain or incomplete snapshots", async () => {
  const { client, stats, batches } = rpc({ direct: true });
  assert.equal((await readPilotLedger(client, d)).chips.length, 4);
  assert.equal(batches.length, 1);
  assert.equal(stats.max, 4);
  await assert.rejects(readPilotLedger(rpc({ chain: 1952 }).client, d), /mainnet/);
  await assert.rejects(readPilotLedger(rpc({ reorg: true }).client, d), /block changed/);
  await assert.rejects(readPilotLedger(rpc({ fail: "orders" }).client, d), /Unavailable RPC/);
  await assert.rejects(readPilotLedger(rpc().client, d, { size: 25 }), /page/);
  await assert.rejects(readPilotLedger(rpc().client, { ...d, market: d.fab }), /deployment/);
  await assert.rejects(readPilotChip(rpc({ status: 0 }).client, d, 0n), /chip/);
  await assert.rejects(readPilotOrder(rpc({ values: { orders: [buyer, 0n, 0, maker, 0n, spec, 0n, 0n] } }).client, d, 0n), /order/);
});

test("two wallets see one ledger; a dry-run cannot mark a sale or a delivery as settled", async () => {
  const config = { ...d, registry: address("6"), sil: address("7") };
  const values = {
    boards: config.registry, boardRules: address("8"), REGISTRY: config.registry, chipNFT: d.nft,
    exchange: d.market, sil: config.sil, factory: d.fab, chips: d.nft, currency: config.sil,
    designOf: spec, orderedAt: 50n, lockedSilOf: 60n, deliveryReady: true, balanceOf: 0n,
    listings: [20n, maker, 501n, 90n, state], batches: [50n, 120n, 14, 2],
  };
  function view(holder, changes) {
    const { client } = rpc({ integrated: true, holder, values: { ...values, ...changes } });
    const previews = [];
    client.call = async call => {
      assert.equal(call.to, d.market);
      assert.equal(call.blockNumber, block.number);
      previews.push(decodeFunctionData({ abi: chipAbi, data: call.data }));
      return { data: "0x" };
    };
    return { client, previews, api: chipInteractions(client, config) };
  }
  // At a single snapshot both wallets read the same executable quote, but only the maker owns the NFT.
  const a = view(maker, { balanceOf: 2n });
  const b = view(maker, {});
  const [mine, theirs] = await Promise.all([
    readPilotLedger(a.client, d, { account: maker }), readPilotLedger(b.client, d, { account: buyer }),
  ]);
  assert.deepEqual(mine.listings, theirs.listings);
  assert.equal(mine.ownedCount, 2n);
  assert.equal(theirs.ownedCount, 0n);
  const { owner, tokenId, state: pinned, listing: ask } = theirs.listings[0];
  const buy = { kind: "buy", tokenId, owner, state: pinned, listingId: ask.listingId, maxPrice: ask.price };
  await b.api.prepare(buyer, buy);
  assert.deepEqual(b.previews[0].args, [3n, 20n, 90n]);
  assert.equal((await readPilotChip(b.client, d, tokenId)).owner, maker);
  const order = theirs.orders[0];
  await a.api.prepare(maker, { kind: "deliver", tokenId, owner, state: pinned, orderId: order.orderId });
  assert.deepEqual(a.previews[0].args, [4n, 3n]);
  assert.equal((await readPilotOrder(a.client, d, order.orderId)).status, "funded");

  // Inject a later, confirmed delivery. No cached action or unsigned preparation changes ownership.
  const after = view(buyer, {
    listings: [0n, zeroAddress, 0n, 0n, zeroHash], getApproved: zeroAddress,
    orders: [buyer, 40n, 2, maker, 501n, spec, 101n, tokenId],
    tradeState: spec, deliveryReady: false, escrowed: 0n,
  });
  const next = await readPilotChip(after.client, d, tokenId);
  assert.equal(next.owner, buyer);
  assert.equal(next.manufacturer, maker);
  assert.equal(next.listing, null);
  assert.equal(next.deliveryReady, false);
  assert.equal((await readPilotOrder(after.client, d, 4n)).deliveredId, tokenId);
  await assert.rejects(after.api.prepare(buyer, buy), /Stale/);
  assert.equal(after.previews.length, 0);
});
