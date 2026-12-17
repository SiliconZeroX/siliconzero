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

## Before enabling settlement

`Test1BoardRulesV2` is a local, read-only adapter. Its `profileOf` returns
unscaled design data. Its `genesisHashrate` requires a live active holder
and returns the board weight scaled by 10,000. The adapter does not replace
the deployed Registry or connect a reward pool.

Mining and dividend accounting must use the same weights and scale for each
board and the aggregate. Never divide these weights by the Registry's existing
`totalRegisteredWeight` or apply its raw weight deltas to the new accumulator.
Before binding any pools, test initialization from existing valid registrations,
stake and unregister callbacks, transfers and stale-record cleanup, as well
as MPW capacity checks against the new slot count. Recheck the release
directory hash on X Layer before fixing a settlement configuration.
