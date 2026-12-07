# SiliconZero · TapeOut Accelerate

SiliconZero verifies TapeCode-Test1 circuits on X Layer and turns measured gate counts into chip fabrication quotes. Test1 holders can pre-activate their boards on mainnet. Judges can explore fabrication, IRIS audits, and circuit optimization in a wallet-free sandbox.

## Review links

| Resource | Link |
| --- | --- |
| Live Mainnet | [X Layer pre-activation](https://siliconzero.xyz/) |
| Wallet-free Judge Sandbox | [Open the interactive demo](https://siliconzero.xyz/?demo=1) |
| Demo Video | YouTube (primary link pending) · [1080p MP4 mirror (2:43)](https://siliconzero.xyz/SiliconZero-Demo-1080p.mp4) |
| Whitepaper v1.0 | [Chinese PDF](https://siliconzero.xyz/SiliconZero-Whitepaper-v1.0-ZH.pdf) · [English PDF](https://siliconzero.xyz/SiliconZero-Whitepaper-v1.0-EN.pdf) |

## X Layer Mainnet (Chain ID 196) Deployments

| Contract | Address | Verification | Creation block |
| --- | --- | --- | ---: |
| `TCT1MotherboardRegistry` | `0x21f89cF1622a10E4795D689E81109B558118c09B` | [OKLink Verified](https://www.oklink.com/x-layer/evm/address/0x21f89cF1622a10E4795D689E81109B558118c09B/contract) | 77,843,145 |
| `PreLaunchNetlistScore` | `0x42Af8fa79C199AC2F641d60FbA0D020b7bcDc214` | [OKLink Verified](https://www.oklink.com/x-layer/evm/address/0x42Af8fa79C199AC2F641d60FbA0D020b7bcDc214/contract) | 77,843,135 |
| TapeCode-Test1 NFT | `0x0e91460d6823c711643e650a9a4c0cc21de41614` | [Existing collection on OKLink](https://www.oklink.com/x-layer/evm/address/0x0e91460d6823c711643e650a9a4c0cc21de41614) | — |

**Mainnet status.** The Pre-Launch Registry and its score adapter are live. Test1 holders can soft-register their boards and set MPW rental terms. SIL issuance and mainnet fabrication are planned. The sandbox simulates those workflows and uses live X Layer reads for Test1 verification.

During pre-activation, `PreLaunchNetlistScore` is bound immutably to the Registry and returns a fixed 1.0× score (`10_000 bps`), so no administrator can alter the score. Differentiated netlist scoring and funding pools are planned for v1.1.

## Architecture & Protocol Highlights

- **TAP-721 soft-staking.** The Registry checks current ERC-721 ownership, records activation weight and lets holders set MPW terms. The Test1 NFT stays in its owner's wallet with zero lockup. The pre-launch adapter supplies a neutral registration score.
- **Verifiable netlists.** The browser reads `ownerOf` and `tokenURI` on X Layer, checks the TapeRelay netlist bytes against the SHA-256 digest in the metadata, and evaluates a TAP-02 circuit beat. Try Test1 `#421` for 100 NAND gates and logic depth 10.
- **Fabrication and IRIS.** In the prototype, 25nm open-silicon chips are exempt from IRIS slashing. The 7nm and 2nm blackbox nodes have higher modeled hashrate and can be audited. An active Metal Shield doubles the paid audit's pack and fee requirements.
- **Proof of AI Design (PoAD).** The design workbench compares candidates on a three-dimensional Pareto frontier of gate count, logic depth and area.
- **Planned SIL issuance.** The protocol specifies a 21 million SIL hard cap, zero pre-mine releases and scheduled halvings. Genesis timing and the mainnet fabrication engine are part of the full protocol deployment.

## Repository Structure

| Path | Contents |
| --- | --- |
| [`contracts/src/`](contracts/src/) | Registry, scoring adapter and prototype protocol contracts |
| [`contracts/test/`](contracts/test/) | Foundry unit and invariant tests |
| [`contracts/script/`](contracts/script/) | Standalone registry deployment, full-stack deployment and genesis scheduling |
| [`frontend/`](frontend/) | Next.js static app, public-chain readers, judge sandbox and tests |
| [`docs/`](docs/) | Whitepaper and hackathon reviewer notes |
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
npm run lint
npm run build
npm run dev
```

Open `http://localhost:3000/?demo=1` to try the sandbox locally. For a mainnet-configured local build, copy [`frontend/env.example`](frontend/env.example) to `frontend/.env.local` to use the public Registry address and creation block shown above. The static production build is in `frontend/out/`.

**Verified test counts.** Foundry: 48 tests across 10 suites, including invariants. Frontend: 40 tests. The frontend also passes lint and static production build checks.

## License

[MIT](LICENSE)
