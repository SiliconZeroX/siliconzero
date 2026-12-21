# Offline chip ledger

Replay one finalized deployment from its first block. Use Node 24 and the pinned
`examples/` dependencies. No RPC, wallet, signing key or private configuration
is used. Supply the four distinct contract addresses from the same rehearsal or
deployment, never a mixture of deployments.

```sh
node ops/chip-ledger.mjs --logs receipts.json --factory 0x... --nft 0x... --market 0x... --sil 0x... > ledger.json
node --test ops/chip-ledger.test.mjs
```

Input can be a JSON array of raw logs, a receipt with `logs`, or a Foundry
`{ "receipts": [ ... ] }` export. Include all four emitters. Logs need
`address` (or `emitter`), `topics`, `data`, the block-wide `logIndex`,
`blockNumber` and `transactionHash`. The last two and optional `blockHash` and
`blockTimestamp` (Unix seconds) can be inherited from a receipt. Numbers may
be decimal or hex. Bare `vm.recordLogs()` output lacks transaction boundaries.
Add actual receipt metadata before replay. Unrelated events are ignored.

The report shows chip history by ID, last observed NFT ownership, outstanding
listing records, maker orders and escrow. It sorts by block and log index,
deduplicates identical logs and checks request, listing and order sequences.
Mint and retirement need matching factory events. Sales and deliveries need a
matching NFT transfer and exact SIL payment in the same transaction. Deposits
and refunds reconcile against net observed market transfers after each
transaction. A direct donation to the market also triggers review.

- Weekly totals use Monday 00:00 UTC. Supply timestamps for time checks.
  Missing dates appear under `undated`. SIL amounts are raw integer units.
  Requested SIL is quoted cost including any credits. Transfer counts include
  trades, and exclude mint and burn.
- Exit code 0 means the supplied events reconciled, 2 means review
  `anomalies`, and 1 means invalid input. Keep reports local because they
  contain addresses. Replay the entire corrected export after a reorg.
- A log replay cannot prove RPC completeness, detect every omitted tail or
  verify silent state changes. Compare final counters and escrow to an
  independent snapshot at the same block. `requested` and `issued` denote
  observed events only. Older factories may omit cancellation and annealing
  events. Recorded listings may have expired or become stale.
