# SiliconZero · TapeOut Accelerate

SiliconZero verifies TapeCode-Test1 circuits on X Layer and turns measured gate counts into chip fabrication quotes. Test1 holders can pre-activate their boards on mainnet. Judges can explore fabrication, IRIS audits, circuit optimization and EDA bounties in a wallet-free sandbox.

## Review links

| Resource | Link |
| --- | --- |
| Live Mainnet | [X Layer pre-activation](https://siliconzero.xyz/) |
| Wallet-free Judge Sandbox | [Open the interactive demo](https://siliconzero.xyz/?demo=1) |
| Pioneer Season · X Layer 196 | [Production](https://siliconzero.xyz/#season) · [My chips](https://siliconzero.xyz/#season?tab=assets) · [Listings](https://siliconzero.xyz/#season?tab=market) · [Foundry orders](https://siliconzero.xyz/#season?tab=orders) |
| Demo Video | YouTube (primary link pending) · [1080p MP4 mirror (2:43)](https://siliconzero.xyz/SiliconZero-Demo-1080p.mp4) |
| Whitepaper v1.2 | [Chinese PDF](https://siliconzero.xyz/SiliconZero-Whitepaper-v1.2-ZH.pdf) · [English PDF](https://siliconzero.xyz/SiliconZero-Whitepaper-v1.2-EN.pdf) |
| Whitepaper v1.0 archive | [Chinese PDF](https://siliconzero.xyz/SiliconZero-Whitepaper-v1.0-ZH.pdf) · [English PDF](https://siliconzero.xyz/SiliconZero-Whitepaper-v1.0-EN.pdf) |
| EDA Bounties | [Mainnet verifier tracks](https://siliconzero.xyz/#eda) · [Wallet-free bounty demo](https://siliconzero.xyz/?demo=1#eda) |

**Pioneer Season is the mainnet release.** Today, valid Test1 registrations and MPW rental settings are on X Layer. Production, chip transfers, SIL trading and escrow stay locked. The website reads the existing Registry and uses the same production contracts for every participant once Genesis is live. No simulated account, token or order carries over. Legacy season bookmarks redirect to the mainnet workspace.

**Launch authority.** The deployment administrator can lock one future start time after binding, V2 import and ownership checks. Announcement is optional. The displayed registration target cannot start mining. A separate multisig governs bounded expansion. See the [release checks and signing stages](docs/MAINNET_PILOT.md).

## X Layer Mainnet (Chain ID 196) Deployments

| Contract | Address | Verification | Creation block |
| --- | --- | --- | ---: |
| `TCT1MotherboardRegistry` | `0x21f89cF1622a10E4795D689E81109B558118c09B` | [OKLink Verified](https://www.oklink.com/x-layer/evm/address/0x21f89cF1622a10E4795D689E81109B558118c09B/contract) | 77,843,145 |
| `PreLaunchNetlistScore` | `0x42Af8fa79C199AC2F641d60FbA0D020b7bcDc214` | [OKLink Verified](https://www.oklink.com/x-layer/evm/address/0x42Af8fa79C199AC2F641d60FbA0D020b7bcDc214/contract) | 77,843,135 |
| TapeCode-Test1 NFT | `0x0e91460d6823c711643e650a9a4c0cc21de41614` | [Existing collection on OKLink](https://www.oklink.com/x-layer/evm/address/0x0e91460d6823c711643e650a9a4c0cc21de41614) | — |
| `TapMul4x6Verifier` | `0xC176Dc2cf303AEb7F44e1dD694d48E6aF35355Df` | [OKLink Verified](https://www.oklink.com/x-layer/evm/address/0xC176Dc2cf303AEb7F44e1dD694d48E6aF35355Df/contract) | 78,062,012 |
| `TapAesSboxVerifier` | `0xEbd5c1464a4ab6F48c44925112450C01a3fc4249` | [OKLink Verified](https://www.oklink.com/x-layer/evm/address/0xEbd5c1464a4ab6F48c44925112450C01a3fc4249/contract) | 78,062,019 |
| `TrackParetoVerifier` | `0x9AF92cc6253DE6FF6FdCd2a8b1050f5dC3E6c8f2` | [OKLink Verified](https://www.oklink.com/x-layer/evm/address/0x9AF92cc6253DE6FF6FdCd2a8b1050f5dC3E6c8f2/contract) | 78,062,025 |
| `TapeSwarmBemEligibility` | `0x522f5CcF6c8D16e840AD064b221972DA56762053` | [OKLink Verified](https://www.oklink.com/x-layer/evm/address/0x522f5CcF6c8D16e840AD064b221972DA56762053/contract) | 78,062,037 |
| `DrandQuicknetEntropy` | `0x192BD07159f7EaDf83B49dAae23285d50b67a6e0` | [OKLink contract](https://www.oklink.com/x-layer/evm/address/0x192BD07159f7EaDf83B49dAae23285d50b67a6e0/contract), explorer verification unconfirmed, exact creation bytecode reproduced | 78,062,045 |

**Mainnet status.** Pre-Launch infrastructure is deployed. The verifier router has registered [Mul4×6](https://www.oklink.com/x-layer/tx/0x12c5c21e1946550ce8e6816f6833a4c55ab43490f36ee6f66c9e8b38bde2184e) and [AES S-Box](https://www.oklink.com/x-layer/tx/0x34c03f41efa9ce972bf069ea8cb962a06ee5ba1b3c732708eb21593909583fd1). Test1 holders can soft-register their boards and set MPW rental terms. The Registry's mining, SIL dividend, external dividend and IRIS bindings are unset. Quicknet's Fab and Arena bindings are unset. Genesis remains unscheduled, with no SIL mining or issuance. The wallet-free sandbox still demonstrates the full workflows.

The core deployment Step 1 dry run reuses the existing Registry, both registered verifiers, their router, the TapeSwarm BEM eligibility adapter and the deployed Quicknet entropy adapter. The script leaves the Registry setters and Genesis scheduling for later steps. See the [current Step 1 PowerShell recipe and mainnet fees](docs/XLAYER_PRELAUNCH_PARAMETERS.md#step-1-主网核心合约只读预演) and the [deployment checklist](DEPLOY_CHECKLIST.md). The [initial rehearsal](docs/XLAYER_PRELAUNCH_REHEARSAL.md) preserves the prior fixture-backed checks.

See the [v1.2 core contract security review](docs/SiliconZero-mainnet-v1.2-security-check.md) for the latest test evidence, Orand access checks and remaining dependencies.

The [IRIS difficulty and X Layer randomness review](docs/SiliconZero-IRIS-XLayer-randomness-review.md) records the newer audit thresholds, verified 1952 and 196 beacon support, and the 1952 blackbox rehearsal.

The [Quicknet deployment review](docs/SiliconZero-Quicknet-Deployment-Review.md) records the seven mainnet infrastructure receipts, permissionless beacon and block-hash settlement, and the isolated X Layer testnet beta dry run.

`PreLaunchNetlistScore` is bound immutably to the Registry and returns a fixed 1.0× score (`10_000 bps`). The [Test1 V2 settlement candidate](docs/TEST1_BOARD_RULES.md) preserves registrations and uses NAND + LATCH for mining and all three dividend assets. Official rarity determines 1–5 concurrent production slots. Each mounted order releases its slot at completion or valid cancellation. The mainnet pools remain unbound.

The [extension architecture](docs/EXTENSIBILITY.md) covers bounded pricing, optional process generations and separately versioned game modules. The [G01 candidate and test report](docs/CHIP_OWNERSHIP.md) describe S/M specifications, timed production and ERC-721 ownership. Transfers settle the previous owner's accrued mining credit and preserve the chip's age, rental terms and remaining recovery rights. The candidate restricts trading to eligible open-process chips. These contracts are undeployed. The Pioneer workspace requires verified deployment addresses. The current production build has no live foundry addresses.

## Architecture & Protocol Highlights

- **TAP-721 soft-staking.** The Registry checks current ERC-721 ownership, records activation weight and lets holders set MPW terms. The Test1 NFT stays in its owner's wallet with zero lockup. The pre-launch adapter supplies a neutral registration score.
- **Verifiable netlists.** The browser reads `ownerOf` and `tokenURI` on X Layer, checks the TapeRelay netlist bytes against the SHA-256 digest in the metadata, and evaluates a TAP-02 circuit beat. Try Test1 `#421` for 100 NAND gates and logic depth 10.
- **Fabrication and IRIS.** The open process nodes are fixed at 180nm, 130nm, 55nm and 25nm. The 7nm and 2nm nodes use blackbox licensing and a public, wallet-bound hash challenge. An active Metal Shield doubles the paid audit's pack and fee requirements.
- **EDA Bounty Market.** The wallet-free sandbox demonstrates OKB/BEM escrow and the one-block commit–reveal workflow. The first verified design that meets the targets pays 85% to the solver and 15% to the POL vault. The vault allocates ordinary external revenue 50% to SIL buyback and burn, 30% to permanent liquidity and 20% to active Test1 holders. Unsolved bounties can be refunded after expiry. Both verifier tracks are registered on mainnet, and the escrow contract is planned for the core rollout.
- **Proof of AI Design (PoAD).** The design workbench compares candidates on a three-dimensional Pareto frontier of gate count, logic depth and area.
- **Planned SIL issuance.** The protocol specifies a 21 million SIL hard cap, zero pre-mine releases and scheduled halvings. Genesis timing and the mainnet fabrication engine are part of the full protocol deployment.

## Repository Structure

| Path | Contents |
| --- | --- |
| [`contracts/src/`](contracts/src/) | Registry, scoring adapter and prototype protocol contracts |
| [`contracts/test/`](contracts/test/) | Foundry unit and invariant tests |
| [`contracts/script/`](contracts/script/) | Standalone registry deployment, full-stack deployment and genesis scheduling |
| [`frontend/`](frontend/) | Next.js static app, public-chain readers, judge sandbox and tests |
| [`experiments/`](experiments/) | Browser-local Pioneer Season and offline EDA acceptance checks |
| [`docs/`](docs/) | Whitepaper and hackathon reviewer notes |
| [`examples/`](examples/) | Read-only and offline developer tools for Quicknet, IRIS and EDA bounties |
| [`challenges/`](challenges/) | Mul4×6 challenge rules, reproducible benchmark and reviewed public entries |
| [`ops/`](ops/) | Unsigned launch checks, deployment recovery and Quicknet monitoring |
| [`DEPLOY_CHECKLIST.md`](DEPLOY_CHECKLIST.md) | Deployment and environment setup |

## Quick Start & Verification

Clone the repository and run these commands from its root in separate shells.

### Foundry

Use Foundry with Solidity 0.8.24. Run the tests with one worker so deployment fixtures can set process environment variables safely.

```bash
cd contracts
forge install --no-git OpenZeppelin/openzeppelin-contracts@v5.0.2 foundry-rs/forge-std@v1.9.6
forge test -vvv --threads 1
```

### Next.js

Use Node.js 22.18 or later and npm. The suite was verified with Node.js 24.

```bash
cd frontend
npm ci
npm test
npm run typecheck
npm run lint
npm run build
npm run dev
```

Open `http://localhost:3000/?demo=1` to try the sandbox locally. For a mainnet-configured local build, copy [`frontend/env.example`](frontend/env.example) to `frontend/.env.local` to use the public Registry address and creation block shown above. The static production build is in `frontend/out/`.

**Verification.** Use the default Paris profile for the original Registry and the `xlayer196` profile for the deployed infrastructure. The latter compiles for Cancun and runs with Prague execution rules. The [rehearsal notes](ops/README.md) distinguish local tests, historical vectors and live RPC reads. Run the tests against the current checkout and include the conditional fork suites described in the rehearsal notes.

The mainnet dashboard shows the on-chain registration count and NAND + LATCH weight of active boards. A failed read leaves a metric unavailable. Quicknet job preparation produces unsigned calls only. Mainnet financial actions stay gated by the configured contracts and their Genesis state.

### Offline experiments and operations

Run from the repository root with Node.js 24. The operations checks use the dependencies pinned in `examples/`.

```bash
npm ci --prefix examples --ignore-scripts
node --test ops/*.test.mjs experiments/season0/season.test.cjs experiments/eda-acceptance/check.test.mjs
```

## AI Agent and Developer Quick Start

Start with a local circuit. Open `/#eda` on your development server or run the [offline lab](challenges/README.md) from the repository root. The lab verifies all 1,024 Mul4×6 inputs or all 256 AES S-box inputs. The [public benchmark](challenges/) accepts Mul4×6 designs with fewer than 194 NAND gates and depth at most 27. Only reviewed entries are ranked. It has no live reward pool.

```sh
npm ci --prefix examples --ignore-scripts
node examples/eda-lab.mjs score --track PoD-Mul4x6 --netlist examples/fixtures/mul4x6.tapnet
npm --prefix examples test
```

The [bilingual examples guide](examples/README.md) shows how to fetch a public Quicknet signature, generate an IRIS witness for a specified hunter and chip, and prepare EDA commit and reveal calldata for a `tapnet/1` design. The examples use public reads or local computation and produce unsigned calldata. Try the simulated sponsor and solver flow first. [EDA Bounties sandbox](https://siliconzero.xyz/?demo=1#eda)

## License

[MIT](LICENSE)
