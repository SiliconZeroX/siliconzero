import test from 'node:test';
import assert from 'node:assert/strict';
import { viem } from './chain.mjs';
import { reconcile } from './chip-ledger.mjs';

const hex = n => viem.toHex(n);
const address = n => viem.toHex(n, { size: 20 });
const word = value => viem.padHex(typeof value === 'string' ? value : hex(value), { size: 32 });
const targets = { factory: address(1), nft: address(2), market: address(3), sil: address(4) };
const { market, factory } = targets;
const [zero, maker, buyer, other] = [0, 5, 6, 7].map(address);
const start = Date.UTC(2026, 0, 4) / 1000; // Sunday
const design = viem.keccak256(viem.encodeAbiParameters(
  viem.parseAbiParameters('string, uint8, uint8, uint32'), ['SiliconZero.Chip.v1', 3, 1, 1],
));
const price = 111n * 10n ** 18n;
const deadline = start + 10 * 86400;
const log = (role, signature, topics, values = []) => ({
  address: targets[role], topics: [viem.toEventSelector(signature), ...topics.map(word)],
  data: viem.concatHex(values.map(word)),
});
const tx = (block, ...logs) => ({
  transactionHash: word(block + 1000), blockNumber: hex(block), blockTimestamp: start + block * 86400,
  logs: logs.map((row, i) => ({ ...row, logIndex: hex(i) })),
});
const nft = (from, to, id) => log('nft', 'Transfer(address,address,uint256)', [from, to, id]);
const sil = (from, to, amount) => log('sil', 'Transfer(address,address,uint256)', [from, to], [amount]);
const request = (id, node = 3) => [
  log('factory', 'ProductionScheduled(uint256,uint64,uint8,uint16)', [id], [start + 86400, 1, 10]),
  log('factory', 'TermsPinned(uint256,uint64,uint32,uint32)', [id, 1, 1], [10000]),
  log('factory', 'FabricationRequested(uint256,address,uint8,uint256)', [id, maker], [node, 100]),
];
const resolve = (id, locked = 60) =>
  log('factory', 'FabricationResolved(uint256,bool,uint256)', [id], [locked ? 1 : 0, locked]);
const melt = (id, exitType, amount) => log('factory', 'Melted(uint256,uint8,uint256)', [id], [exitType, amount]);
const mint = id => [nft(zero, maker, id), resolve(id)];
const listed = log('market', 'Listed(uint256,uint256,address,uint256,uint64,bytes32)', [1, 1, maker], [price, deadline, word(9)]);
const sale = [
  log('market', 'ListingRemoved(uint256,uint256)', [1, 1]), nft(maker, buyer, 1), sil(buyer, maker, price),
  log('market', 'Sold(uint256,uint256,address,address,uint256)', [1, 1, buyer], [maker, price]),
];
const fund = (id, recipe = design) => [
  sil(buyer, market, price),
  log('market', 'OrderFunded(uint256,address,address,bytes32,uint256,uint64)', [id, buyer, maker], [recipe, price, deadline]),
];
const delivery = [
  nft(maker, buyer, 1), sil(market, maker, price),
  log('market', 'Delivered(uint256,uint256,address,uint256)', [1, 1, maker], [price]),
];
const refund = (id, to) => [
  sil(market, to, price), log('market', 'Refunded(uint256,address,address,uint256)', [id, buyer, to], [price]),
];
const replay = (...receipts) => reconcile({ receipts }, targets);
function flags(result, ...codes) {
  assert.equal(result.ok, false);
  for (const code of codes) assert.ok(result.anomalies.some(a => a.code === code), code);
}

test('receipt replay sorts and deduplicates, tracks title, sale and UTC weeks', () => {
  const ordered = [tx(0, ...request(1)), tx(1, ...mint(1), listed), tx(2, ...sale)];
  const result = replay(ordered[2], ordered[0], ordered[1], ordered[0]);
  assert.deepEqual(result.anomalies, []);
  assert.equal(result.chips[1].owner, buyer);
  assert.equal(result.weekly['2025-12-29'].requested, 1);
  assert.equal(result.weekly['2026-01-05'].soldSil, price);
  assert.equal(result.weekly['2026-01-05'].transfers, 1);
  assert.equal(result.duplicates, 3);
  const logs = ordered.flatMap(({ logs, ...receipt }) => logs.map(l => ({ ...receipt, ...l })));
  assert.deepEqual(reconcile(logs.reverse(), targets), { ...result, duplicates: 0 });
  const callback = tx(2, sale[0], sale[1], nft(buyer, other, 1), nft(other, buyer, 1), sale[2], sale[3]);
  assert.deepEqual(replay(ordered[0], ordered[1], callback).anomalies, []);
});

test('deposits, first delivery, decline and redirected post-expiry refund reconcile exactly', () => {
  const result = replay(tx(0, ...fund(1), ...fund(2), ...fund(3), ...fund(4)), tx(1, ...request(1)),
    tx(2, ...mint(1), ...delivery, ...refund(2, buyer)), tx(10, ...refund(3, other)));
  assert.deepEqual(result.anomalies, []);
  assert.equal(result.orders[1].state, 'delivered');
  assert.equal(result.orders[2].state, 'refunded');
  assert.equal(result.orders[3].recipient, other);
  assert.equal(result.orders[4].state, 'funded');
  assert.equal(result.observedMarketSil, price);
  assert.equal(result.escrowedSil, price);
  assert.equal(result.weekly['2026-01-05'].deliveredSil, price);
});

test('failed, cancelled, instant, annealed, reforge and slashed outcomes stay distinct', () => {
  const result = replay(tx(0, ...request(1), ...request(2), ...request(3), ...request(4), ...request(5), ...request(6, 5)),
    tx(1, resolve(1, 0), log('factory', 'ProductionCancelled(uint256)', [2]), ...mint(3), ...mint(4), ...mint(5),
      nft(zero, maker, 6), resolve(6, 50)),
    tx(2, nft(maker, zero, 3), sil(factory, maker, 51), melt(3, 2, 51),
      log('factory', 'AnnealingStarted(uint256,uint64)', [4], [start + 5 * 86400]),
      nft(maker, zero, 5), melt(5, 0, 60),
      nft(maker, zero, 6), log('factory', 'AuditSlashed(uint256,uint256)', [6], [58])),
    tx(5, nft(maker, zero, 4), sil(factory, maker, 60), melt(4, 1, 60)));
  assert.deepEqual(result.anomalies, []);
  assert.deepEqual(Object.values(result.chips).map(c => c.state), ['failed', 'cancelled', 'melted', 'melted', 'melted', 'slashed']);
  assert.equal(result.weekly['2026-01-05'].retired, 4);
});

test('missing history, broken lifecycle, improper transfer and wrong payout are flagged', () => {
  flags(replay(tx(0, ...request(2)), tx(1, resolve(2))), 'chip-sequence-gap', 'transfer-mismatch');
  flags(replay(tx(0, ...request(1)), tx(1, ...mint(1), nft(other, zero, 1))), 'owner-mismatch', 'orphan-mint-or-burn');
  flags(replay(tx(0, ...request(1)), tx(1, ...mint(1), melt(1, 2, 60))), 'invalid-melt', 'payment-mismatch', 'transfer-mismatch');
  flags(replay(tx(0, ...request(1, 5)), tx(1, nft(zero, maker, 1), resolve(1, 50), nft(maker, buyer, 1))), 'ineligible-transfer');
  flags(replay(tx(0, ...request(1)), tx(1, ...mint(1), listed), tx(2, nft(maker, other, 1), nft(other, maker, 1)),
    tx(3, ...sale)), 'transfer-mismatch');
});

test('cash cannot be reused, substituted across transactions or hidden by the net balance', () => {
  flags(replay(tx(0, ...fund(1), fund(2)[1])), 'payment-mismatch', 'escrow-mismatch');
  flags(replay(tx(0, ...fund(1)), tx(1, ...refund(1, other)), tx(2, ...refund(1, buyer))),
    'refund-mismatch', 'unfunded-order', 'unmatched-escrow-transfer');
  flags(replay(tx(0, ...request(1)), tx(1, ...mint(1), listed, sale[2]), tx(2, sale[0], sale[1], sale[3])), 'payment-mismatch');
  flags(replay(tx(0, ...fund(1, word(9)), ...request(1)), tx(1, ...mint(1), ...delivery)), 'delivery-mismatch');
  flags(replay(tx(0, ...fund(1)), tx(1, ...request(1)), tx(2, ...mint(1)), tx(3, ...delivery)), 'delivery-mismatch');
});

test('reorgs, conflicting duplicates, malformed events and absent timestamps are explicit', () => {
  const deposit = tx(0, ...fund(1));
  const conflict = tx(0, sil(buyer, market, price - 1n));
  flags(replay(deposit, conflict), 'conflicting-log');
  flags(replay(deposit, { ...deposit, blockTimestamp: start + 1 }), 'conflicting-block');
  flags(replay(tx(0, { ...fund(1)[0], removed: true })), 'removed-log');
  flags(replay(tx(0, { ...fund(1)[1], data: '0x00' })), 'malformed-event');
  assert.equal(replay({ ...deposit, blockTimestamp: undefined }).weekly.undated.funded, 1);
  assert.throws(() => reconcile([deposit], { ...targets, sil: market }));
  assert.throws(() => reconcile([deposit], { ...targets, factory: zero }));
  assert.throws(() => reconcile(deposit.logs, targets));
  flags(replay(), 'no-matching-events');
});
