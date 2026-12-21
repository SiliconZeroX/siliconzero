#!/usr/bin/env node
// Offline only. Run with finalized raw logs from deployment, see CHIP_LEDGER.md.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { json, lower, viem } from './chain.mjs';

const { zeroAddress: zero, zeroHash } = viem;
const signatures = {
  factory: [
    'ProductionScheduled(uint256 indexed chipId, uint64 readyAt, uint8 lanes, uint16 cells)',
    'TermsPinned(uint256 indexed chipId, uint64 indexed policyVersion, uint32 indexed generation, uint32 throughputBps)',
    'FabricationRequested(uint256 indexed chipId, address indexed owner, uint8 node, uint256 cost)',
    'FabricationResolved(uint256 indexed chipId, bool success, uint256 lockedSil)',
    'ProductionCancelled(uint256 indexed chipId)',
    'AnnealingStarted(uint256 indexed chipId, uint64 withdrawAt)',
    'Melted(uint256 indexed chipId, uint8 exitType, uint256 returnedSil)',
    'AuditSlashed(uint256 indexed chipId, uint256 totalRecovered)',
  ],
  nft: ['Transfer(address indexed from, address indexed to, uint256 indexed tokenId)'],
  market: [
    'Listed(uint256 indexed tokenId, uint256 indexed listingId, address indexed seller, uint256 price, uint64 expiresAt, bytes32 state)',
    'ListingRemoved(uint256 indexed tokenId, uint256 indexed listingId)',
    'Sold(uint256 indexed tokenId, uint256 indexed listingId, address indexed buyer, address seller, uint256 price)',
    'OrderFunded(uint256 indexed orderId, address indexed buyer, address indexed manufacturer, bytes32 design, uint256 price, uint64 expiresAt)',
    'Delivered(uint256 indexed orderId, uint256 indexed tokenId, address indexed manufacturer, uint256 price)',
    'Refunded(uint256 indexed orderId, address indexed buyer, address indexed recipient, uint256 price)',
  ],
  sil: ['Transfer(address indexed from, address indexed to, uint256 amount)'],
};
const roles = Object.keys(signatures);
const events = Object.fromEntries(roles.map(role => [role, new Map(signatures[role].map(text => {
  const item = viem.parseAbiItem('event ' + text);
  return [viem.toEventSelector(item), item];
}))]));

function number(value) {
  if (!/^(0x[\da-f]+|\d+)$/i.test(String(value)) || !Number.isSafeInteger(Number(value))) throw Error();
  return Number(value);
}

function normalize(input, addresses, anomalies) {
  const sources = new Map();
  for (const role of roles) {
    const address = lower(addresses[role]);
    if (!viem.isAddress(address) || address === zero || sources.has(address)) throw Error();
    sources.set(address, role);
  }
  const raw = Array.isArray(input) ? input : input.receipts ?? [input];
  const seen = new Map(), blocks = new Map(), rows = [];
  let duplicates = 0;
  for (const item of raw) {
    for (const log of item.logs ?? [item]) {
      const role = sources.get(lower(log.address ?? log.emitter));
      if (!role) continue;
      const block = number(log.blockNumber ?? item.blockNumber);
      const index = number(log.logIndex);
      const tx = lower(log.transactionHash ?? item.transactionHash);
      const hash = log.blockHash ?? item.blockHash;
      const time = log.blockTimestamp ?? log.timestamp ?? item.blockTimestamp ?? item.timestamp;
      if (!viem.isHash(tx) || tx === zeroHash || (hash != null && !viem.isHash(hash))) throw Error();
      const pos = { block, index, tx };
      if (log.removed) {
        anomalies.push({ code: 'removed-log', ...pos });
        continue;
      }
      const header = blocks.get(block) ?? {};
      for (const [key, value] of [['hash', hash == null ? null : lower(hash)], ['time', time == null ? null : number(time)]]) {
        if (value == null) continue;
        if (header[key] != null && header[key] !== value) anomalies.push({ code: 'conflicting-block', ...pos });
        header[key] = value;
      }
      blocks.set(block, header);
      const topics = log.topics.map(lower), data = lower(log.data);
      const key = block + ':' + index, signature = json([tx, role, topics, data]);
      if (seen.has(key)) {
        if (seen.get(key) !== signature) anomalies.push({ code: 'conflicting-log', ...pos });
        else duplicates++;
        continue;
      }
      seen.set(key, signature);
      const event = events[role].get(topics[0]);
      if (!event) continue; // unrelated event, e.g. Approval
      try {
        const indexed = event.inputs.filter(i => i.indexed).length;
        if (topics.length !== indexed + 1 || !topics.every(t => viem.isHash(t)) ||
          !/^0x[\da-f]*$/.test(data) || data.length !== 2 + 64 * (event.inputs.length - indexed)) throw Error();
        const { args } = viem.decodeEventLog({ abi: [event], topics, data, strict: true });
        for (const i of event.inputs) if (i.type === 'address') args[i.name] = lower(args[i.name]);
        rows.push({ ...pos, header, role, name: event.name, a: args });
      } catch {
        anomalies.push({ code: 'malformed-event', ...pos });
      }
    }
  }
  rows.sort((a, b) => a.block - b.block || a.index - b.index);
  if (!rows.length) anomalies.push({ code: 'no-matching-events' });
  return { rows, duplicates };
}

function week(time) {
  if (time == null) return 'undated';
  const date = new Date(time * 1000);
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().slice(0, 10);
}

function recipe(chip) {
  return viem.keccak256(viem.encodeAbiParameters(
    viem.parseAbiParameters('string, uint8, uint8, uint32'),
    ['SiliconZero.Chip.v1', chip.node, chip.lanes, chip.generation],
  ));
}

export function reconcile(input, addresses) {
  const anomalies = [], weekly = {}, chips = {}, orders = {}, listings = {};
  const { rows, duplicates } = normalize(input, addresses, anomalies);
  const market = lower(addresses.market);
  const next = { chip: 1n, listing: 1n, order: 1n };
  let held = 0n, escrow = 0n;
  const transactions = new Set();
  for (let start = 0; start < rows.length;) {
    const { tx, block, header: { time } } = rows[start];
    const w = weekly[week(time)] ??= {
      requested: 0, requestedSil: 0n, minted: 0, failed: 0, cancelled: 0, retired: 0,
      transfers: 0, sold: 0, soldSil: 0n, funded: 0, fundedSil: 0n,
      delivered: 0, deliveredSil: 0n, refunded: 0, refundedSil: 0n,
    };
    if (transactions.has(tx)) anomalies.push({ code: 'split-transaction', tx, block });
    transactions.add(tx);
    const payments = [], transfers = [], removed = {}, scheduled = {}, terms = {};
    while (start < rows.length && rows[start].tx === tx && rows[start].block === block) {
      const { index, role, name, a } = rows[start++];
      const id = a.chipId ?? a.tokenId, chip = chips[id], order = orders[a.orderId];
      const flag = code => anomalies.push({ code, block, index, tx, tokenId: id, orderId: a.orderId });
      function sequence(kind, value) {
        if (next[kind] !== value) flag(kind + '-sequence-gap');
        next[kind] = value + 1n;
      }
      function consume(list, from, to, value, code, nonce) {
        const i = list.findIndex(r => r.from === from && r.to === to && (r.amount ?? r.tokenId) === value &&
          (nonce == null || nonce === r.nonce));
        if (i === -1) flag(code);
        else list.splice(i, 1);
      }
      const pay = (from, to, amount) => consume(payments, from, to, amount, 'payment-mismatch');
      const move = (from, to, nonce) => consume(transfers, from, to, id, 'transfer-mismatch', nonce);

      if (role === 'sil') {
        payments.push(a);
        if (a.to === market) held += a.amount;
        if (a.from === market) held -= a.amount;
      } else if (role === 'nft') {
        // Capture the pre-transfer nonce. A smart receiver may move a chip out
        // and back inside onERC721Received before the exchange emits Sold.
        transfers.push({ ...a, nonce: chip?.transfers });
        if (!chip || (chip.owner ?? zero) !== a.from) flag('owner-mismatch');
        if (!chip) continue;
        if (a.from === zero) {
          if (chip.state !== 'requested' || a.to !== chip.manufacturer) flag('invalid-mint');
        } else if (a.to !== zero) {
          if (chip.state !== 'issued' || chip.node > 3 || [market, lower(addresses.factory), lower(addresses.nft)].includes(a.to))
            flag('ineligible-transfer');
          chip.transfers++;
          w.transfers++;
        }
        chip.owner = a.to === zero ? null : a.to;
      } else if (name === 'ProductionScheduled' || name === 'TermsPinned') {
        const target = name === 'ProductionScheduled' ? scheduled : terms;
        if (target[id]) flag('duplicate-production-terms');
        target[id] = a;
      } else if (name === 'FabricationRequested') {
        sequence('chip', id);
        if (chip || !terms[id]?.generation || !scheduled[id] || scheduled[id].lanes > 2 ||
          a.node > 5 || a.owner === zero) flag('invalid-request');
        chips[id] = { ...scheduled[id], ...terms[id], manufacturer: a.owner, owner: null, orderedAt: time,
          node: a.node, cost: a.cost, state: 'requested', transfers: 0 };
        delete scheduled[id];
        delete terms[id];
        w.requested++;
        w.requestedSil += a.cost;
      } else if (name === 'FabricationResolved' || name === 'ProductionCancelled') {
        if (chip?.state !== 'requested') { flag('unexpected-resolution'); continue; }
        if (time != null && time < chip.readyAt) flag('early-resolution');
        if (a.success) {
          move(zero, chip.manufacturer);
          const pct = chip.node < 4 && chip.lanes ? 60n : 50n;
          if (chip.lanes && a.lockedSil !== chip.cost * pct / 100n) flag('locked-sil-mismatch');
          Object.assign(chip, { state: 'issued', issuedAt: time, lockedSil: a.lockedSil });
          w.minted++;
        } else {
          if (chip.owner || a.lockedSil) flag('invalid-failure');
          chip.state = name === 'ProductionCancelled' ? 'cancelled' : 'failed';
          w[chip.state]++;
        }
      } else if (name === 'AnnealingStarted') {
        if (chip?.state !== 'issued') { flag('unexpected-anneal'); continue; }
        Object.assign(chip, { state: 'annealing', withdrawAt: a.withdrawAt });
      } else if (name === 'Melted' || name === 'AuditSlashed') {
        if (!['issued', 'annealing'].includes(chip?.state)) { flag('unexpected-retirement'); continue; }
        const holder = transfers.find(t => t.tokenId === id && t.to === zero)?.from;
        move(holder, zero);
        if (name === 'Melted') {
          const returned = chip.lockedSil - (a.exitType === 2 ? chip.lockedSil * 15n / 100n : 0n);
          if (a.exitType > 2 || a.returnedSil !== returned || (a.exitType === 1 && time < chip.withdrawAt) ||
              (chip.state === 'annealing' && a.exitType !== 1)) flag('invalid-melt');
          if (a.exitType !== 0) pay(lower(addresses.factory), holder, returned);
        } else if (chip.node < 4 || a.totalRecovered < chip.lockedSil) flag('invalid-slash');
        chip.state = name === 'Melted' ? 'melted' : 'slashed';
        w.retired++;
      } else if (name === 'Listed') {
        sequence('listing', a.listingId);
        if (listings[id] || chip?.owner !== a.seller || chip.state !== 'issued' || chip.node > 3 ||
            !a.price || time >= a.expiresAt || a.state === zeroHash) flag('invalid-listing');
        listings[id] = { ...a, nonce: chip?.transfers };
      } else if (name === 'ListingRemoved') {
        if (listings[id]?.listingId !== a.listingId) flag('unknown-listing');
        removed[a.listingId] = listings[id];
        delete listings[id];
      } else if (name === 'Sold') {
        const ask = removed[a.listingId];
        if (ask?.tokenId !== id || ask.seller !== a.seller || ask.price !== a.price ||
            time >= ask.expiresAt || chip?.owner !== a.buyer ||
            a.seller === a.buyer) flag('sale-mismatch');
        delete removed[a.listingId];
        move(a.seller, a.buyer, ask?.nonce);
        pay(a.buyer, a.seller, a.price);
        w.sold++;
        w.soldSil += a.price;
      } else if (name === 'OrderFunded') {
        sequence('order', a.orderId);
        if (order || !a.price || a.design === zeroHash || a.buyer === a.manufacturer ||
            [zero, market].includes(a.manufacturer) || time >= a.expiresAt) flag('invalid-order');
        orders[a.orderId] = { ...a, state: 'funded', openedAt: time };
        pay(a.buyer, market, a.price);
        escrow += a.price;
        w.funded++;
        w.fundedSil += a.price;
      } else if (name === 'Delivered' || name === 'Refunded') {
        if (order?.state !== 'funded') { flag('unfunded-order'); continue; }
        if (order.price !== a.price) flag('order-price-mismatch');
        escrow -= order.price;
        if (name === 'Delivered') {
          if (a.manufacturer !== order.manufacturer || time >= order.expiresAt ||
              chip?.manufacturer !== order.manufacturer || chip.owner !== order.buyer ||
              chip.state !== 'issued' || !chip.lanes || !chip.generation || chip.orderedAt < order.openedAt ||
              chip.issuedAt <= order.openedAt || Math.floor(chip.issuedAt / 86400) < Math.floor(time / 86400) ||
              recipe(chip) !== order.design || listings[id]) flag('delivery-mismatch');
          move(order.manufacturer, order.buyer, 0);
          pay(market, order.manufacturer, order.price);
          Object.assign(order, { state: 'delivered', tokenId: id });
        } else {
          if (a.buyer !== order.buyer || [zero, market].includes(a.recipient) ||
            (a.recipient !== order.buyer && time < order.expiresAt)) flag('refund-mismatch');
          pay(market, a.recipient, order.price);
          Object.assign(order, { state: 'refunded', recipient: a.recipient });
        }
        w[order.state]++;
        w[order.state + 'Sil'] += a.price;
      }
    }
    if (Object.keys(scheduled).length || Object.keys(terms).length) anomalies.push({ code: 'missing-request', block, tx });
    for (const t of transfers) if (t.from === zero || t.to === zero)
      anomalies.push({ code: 'orphan-mint-or-burn', block, tx, tokenId: t.tokenId });
    for (const p of payments) if (p.from === market || p.to === market)
      anomalies.push({ code: 'unmatched-escrow-transfer', block, tx, amount: p.amount });
    if (held !== escrow) anomalies.push({ code: 'escrow-mismatch', block, tx, observed: held, required: escrow });
  }
  return { ok: anomalies.length === 0, events: rows.length, duplicates, anomalies,
    observedMarketSil: held, escrowedSil: escrow, weekly, chips, listings, orders };
}

if (import.meta.main) {
  try {
    const options = Object.fromEntries(['logs', ...roles].map(name => [name, { type: 'string' }]));
    const { values } = parseArgs({ options });
    const result = reconcile(JSON.parse(readFileSync(values.logs, 'utf8')), values);
    console.log(json(result));
    if (!result.ok) process.exitCode = 2;
  } catch {
    console.error('Invalid input. Provide --logs FILE --factory ADDRESS --nft ADDRESS --market ADDRESS --sil ADDRESS. See ops/CHIP_LEDGER.md.');
    process.exitCode = 1;
  }
}
