# Test1 board rules before Genesis

The X Layer Registry remains the source for ownership, active registrations,
listing consent and rental fees. An existing registration counts while the
registered wallet still owns that NFT. Changing the weight calculation requires
no new signature. A transfer stops the previous holder's eligibility immediately.
The new owner can register under the same rules as any other holder.

## Reproducible parameters

Initial board weight in protocol H/s equals the number of NAND gates plus
the number of latches in the released netlist. There is no rarity multiplier
or percentile cap. These units measure protocol weight, not hardware speed.

| Official image rarity | Boards | Production slots per board |
| --- | ---: | ---: |
| 普通 · Common | 4,380 | 1 |
| 稀有 · Rare | 1,400 | 2 |
| 史诗 · Epic | 850 | 3 |
| 传奇 · Legendary | 288 | 4 |
| 独立设计 · Independent design | 82 | 5 |

The [release directory](https://nft.taperelay.com/tct1/1ac12328e579f247b66594163f0fcd833d08c3d15304f4ea4c7237c5390ad1a8/directory.json)
maps 7,000 eligible IDs across 10,000 possible positions to 104 distinct netlists.
The full catalog sums to 861,431 H/s and 11,292 slots. Only current, verified
registrations count toward the active totals. A partial scan cannot establish
totals. Production capacity alone says nothing about MPW listing availability.

From `frontend/` with Node 24, use a local snapshot laid out as described in
`scripts/build-test1-catalog.mjs`. Both checks are offline and read-only.

```sh
node scripts/build-test1-catalog.mjs <snapshot-directory> --check
node scripts/pack-test1-rules.mjs --check
npm test
```

From `contracts/` run `forge test --match-contract Test1BoardRulesV2Test`.
The Solidity and frontend tests check all 10,000 positions against pinned
digests. No wallet inventory is included in the catalog.

## Settlement candidate on X Layer 196

This code is for a future rollout. The deployed Registry and its neutral scorer
stay unchanged. The Genesis vault creates the immutable Test1 catalog and its
shared registration index alongside SIL. Mining, SIL dividends, OKB/BEM
dividends and the fab use the same `boardRules()` address. Each ledger uses
`(NAND + LATCH) × 10,000` for the numerator and the sum of these weights
for the denominator. The Registry's legacy weight never enters V2 settlement.
IDs outside the published designs have zero weight and zero slots.

1. Review the unsigned core plan. Step 1 contains no Registry write, import
   or clock change. The Quicknet bindings in that plan require separate
   approval before any future broadcast.
2. Only after separate approval and actual pool wiring, resolve the rules
   address via the vault and all four consumers. Verify the deployed code,
   collection, Registry and directory hash. See [operator checks](../ops/README.md).
3. Reconcile stale registrations, then call `importBoards` on the rules
   contract in bounded batches. Anyone can pay gas. An active holder keeps
   the registration version, listing consent and fee. Replaying batches is
   idempotent. No holder has to sign again. `ready()` checks pool wiring and
   index coverage. A complete index alone cannot establish live ownership.
4. On every Registry change the three callbacks account for the outgoing
   version first. The last callback stages one ID. Views and the next update
   check the final Registry version and membership, including same-block
   replacements. Neither a transfer nor a burn notifies the Registry.
   A stale position cannot claim while ownership differs. Its weight stays
   reserved until `syncBoard`, removal or re-registration. A sale followed
   by a return before observation cannot be detected by this Registry.
5. Reconcile all IDs before scheduling. The vault checks that the bound
   V2 index is ready and at least one eligible board still has its registered
   owner. There is no fixed public milestone or notice period. The administrator
   may announce a time voluntarily. If announced, the final lock must match it.
   Only a separate one-time schedule for a future timestamp starts the clock.

Unclaimed credits from an outgoing version return to remaining boards.
If it was the last board, V2 holds those credits separately until another
ID can receive them. The outgoing ID cannot inherit them by re-registering.
Unallocated revenue received with no boards remains a separate reserve.

## Changing a candidate before launch

The live state to preserve today is holder registration and MPW terms. There is
no live SIL mining history or production backlog to migrate. During development,
edit the catalog generator or settlement modules and rerun the catalog checks,
full suite, pinned fork and plan review. Keep the approved directory digest
and slot counts pinned until a deliberate new release. Review the six build
hashes in `settlementBuild` separately from nonce-dependent transaction hashes.
Repeat the ownership scan at the chosen block to compare versions.

A new frontend cannot change deployed contract logic. The catalog is fixed
at construction. Quicknet and Registry bindings are one-time choices. There
is no admin override or hot swap. If post-binding upgrades become a requirement,
review a migration design before signing either irreversible binding.

## Production and rent

Each mounted order holds one rarity slot from request through resolution.
Success, failure and an eligible timeout cancellation each release it once.
Anyone can clear an unresolved mounted order after 24 hours if randomness
is unavailable. Only the original maker receives refunds. A ready result
must be resolved. Standalone orders consume no slot. There is no added
cooldown. Melting or slashing a completed chip cannot release another job's
slot. Registry yield bonuses and daily IRIS eligibility retain their own rules.

A completed rental keeps its captured terms beyond slot release. Rent
settlement advances in pages of 16. Anyone can advance a page or settle a
chip. Only the entitled wallet can withdraw. Voluntary deregistration fixes
the rent cutoff at that checkpoint and preserves earned rent as liquid
credit, including pages settled later. Observed ownership changes invalidate
the old rent book. A successor cannot claim the previous version's rent.
A holder should settle and claim before selling. Synchronize after transfer.
