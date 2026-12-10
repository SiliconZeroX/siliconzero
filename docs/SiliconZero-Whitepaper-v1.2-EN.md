# SiliconZero Protocol Whitepaper

![SiliconZero Logo](../frontend/public/logo-siliconzero.svg)

**v1.2 · December 10, 2026 · English**

Verifiable Circuit Design and Open Silicon Security<br>
Protocol Design and Hackathon Prototype on X Layer

## Contents

- [01 Abstract and Project Overview](#chapter-01)
- [02 Industry Problems and Design Goals](#chapter-02)
- [03 Protocol Architecture and Technical Stack](#chapter-03)
- [04 TapeCode-Test1 Genesis Lithography Motherboard](#chapter-04)
- [05 Process Scaling and the 25nm Open-Silicon Redline](#chapter-05)
- [06 Two-Tier Security Challenges and Effective Weight Updates](#chapter-06)
- [07 PoAD, Post-Quantum Tracks, and the IP Blueprint Store](#chapter-07)
- [08 Tokenomics and Settlement](#chapter-08)
- [09 Protocol Evolution and Roadmap](#chapter-09)
- [10 Security Analysis, Attack Surface, and Stress Testing](#chapter-10)

- [Appendix A. X Layer Mainnet Deployments](#appendix-deployments)

<a id="chapter-01"></a>

## 01 Abstract and Project Overview

**Fewer gates leave less room for hardware Trojans to hide.** When two designs are functionally equivalent and have the same test coverage and verification scope, a smaller implementation can narrow the scope of review. SiliconZero puts that principle into a reproducible circuit workflow spanning asset reads, netlist verification, design evaluation, simulated tape-out, and audit evidence retention. Circuits still require equivalence checks, tests for anomalous behavior, and hardware verification appropriate to the use case.

SiliconZero targets X Layer TapeOut Accelerate. X Layer mainnet uses chain ID **196** and native **OKB**. TapeCode-Test1 (TCT1) holders can now register without surrendering custody and manage Multi-Project Wafer (MPW) settings. Proof of AI-Optimized Design (PoAD) evaluates gate count, logic depth, and a proxy for area. The planned SIL emission has a **21 million** hard cap with approximately annual halvings. Separate budgets fund active fabrication weight and verified useful computation. [1] [2] [3] [4]

**Prototype verification.** The workbench reads TCT1's `ownerOf` and `tokenURI` at the same X Layer block, checks the TapeRelay netlist file against the SHA-256 digest in the metadata, and executes one TAP-02 circuit beat. This paper verifies the `#421` example at mainnet block **77,718,419**. The 716-byte file decodes to 17 inputs, 9 outputs, 100 NAND gates, 0 LATCH gates, and a logic depth of 10. Its digest is `d65170e741545467fda3c15288f6000521f0ba9b4c15cf1136b2f9df3ba47bb6`. [2] [3] [10]

In the fabrication model, a 100-gate circuit requires $\lceil 100/16\rceil=7$ standard cells and one photomask at both 180nm and 130nm (Chapter 05). v1.2 adds dual-anchor Quicknet randomness, a public and reproducible IRIS challenge, and EDA bounties with exhaustive AES S-Box verification. Both verifier tracks are registered on mainnet. Fabrication, reclamation, IRIS and bounty escrow are available in the sandbox. Mainnet settlement requires the core engine release.

<a id="chapter-02"></a>

## 02 Industry Problems and Design Goals

### The Limits of Static PoD

If Proof of Design (PoD) assigns weight to a fixed netlist by gate count alone, the metric loses its ability to distinguish implementations that improve critical paths or reduce area once the design reaches a local minimum. PoAD compares gate count, logic depth, and area across equivalent implementations of the same versioned problem. The PoAD tracks and effective hashrate each have a fixed budget. Competition changes allocation weights within each pool while the issuance curve stays fixed.

### Open Silicon and Closed ASICs

On November 26, 2026, Vitalik Buterin wrote “Not your silicon, not your keys,” arguing for design visibility from Verilog through the netlist and down to the GDS layout. The article discusses node naming and inspectability around 25nm, describes shared fabrication through Tiny Tapeout, and cites in situ infrared imaging (IRIS) and focused ion beam scanning electron microscopy (FIB-SEM) as specialist techniques for physical inspection. The 25nm open-silicon redline is a SiliconZero protocol classification. The article's estimate of an efficiency gap of roughly 10× or more reflects an industry outlook. Measured differences depend on the task, process, toolchain, and test conditions. In SiliconZero, the 180nm–25nm open zone and 7nm/2nm closed zone define disclosure and audit requirements. Chapter 05 specifies their protocol multipliers. [4]

### A Read-Only Trust Anchor for an Existing NFT

The TCT1 contract address is `0x0e91460d6823c711643e650a9a4c0cc21de41614`. Holders opt in. The companion registry reads NFT ownership and verifies the netlist commitment and applicable version. Proof of ownership establishes eligibility to operate a motherboard within the protocol. The netlist digest verifies that the downloaded bytes match the metadata commitment. Design attribution, functional correctness, and conformity of physical silicon each require independent evidence. [2] [3]

<a id="chapter-03"></a>

## 03 Protocol Architecture and Technical Stack

```mermaid
flowchart TB
    A["AI Swarm / PQC Solvers"] --> B["PoAD / 3D Pareto Verification"]
    B --> C["VRGDA Materials / ERC-1155"]
    C --> D["TCT1 Genesis Lithography Motherboard / TAP-721 Draft"]
    D --> E["Open Silicon / 180–25 nm"]
    D --> F["Blackbox / 7–2 nm"]
    F --> G["IRIS Hunt / Security Slashing"]
    E --> H["DeWEB / GDS Passport"]
    E --> I["POLBuybackVault / OKB and BEM"]
    G --> H
    G --> I
```

A verified netlist or licensed blueprint can enter the fabrication quoting workflow. The materials ledger records consumption, and a genesis motherboard can provide MPW slots for eligible jobs. The open process requires a verifiable GDS Passport. The closed process registers the agreed exposure and undergoes independent review against synthetic samples. The settlement vault accounts for licensing and service fees from both paths by source. On-chain settlement verifies fees and ownership. Content digests link off-chain artifacts, and evidence records distinguish synthetic samples, design evidence, and physical inspection.

| Proposed Module | Responsibilities and settlement scope |
| --- | --- |
| `SILToken` | Enforces the SIL hard cap, initializes the genesis reserve, and supports permanent burns. |
| `GenesisEmissionVault` | Calculates issuance and halvings by epoch and accounts for fabrication and AI optimization budgets separately. |
| `TCT1MotherboardRegistry` | Reads ownership from the original collection and manages soft registration, tiers, slots, and audit tickets. |
| `SiliconMaterials1155` | Manages standard cells, photomasks, calibration credits, audit materials, and scrap. |
| `LithoFabEngine` | Verifies process, slot, and materials requirements and accounts for simulated tape-outs, reclamation, and per-chip reserves. |
| `IRISHuntArena` | Verifies synthetic review evidence and settles agreed protocol exposure and security slashing. |
| `PoADParetoAndIP` | Manages track specifications, design frontiers, structural netlist digests, blueprint licenses, and royalties. |
| `DrandQuicknetEntropy` | Verifies a Quicknet signature and fixes a future block hash to derive fabrication and probe randomness. |
| `TrackParetoVerifier` / `EDABountyMarket` | Verifies netlists against immutable track mappings and settles externally funded bounties subject to targets and deadlines. |
| `POLBuybackVault` | Accounts for external fees by asset and executes buybacks, burns, protocol-owned liquidity, and fee sharing. |

`ITapCompanion` and `ITapNetlistEval` follow the Netlist-Bound NFT draft, for which the number TAP-721 was requested. They cover companion attestations for an existing ERC-721 collection and TAP-02 circuit-beat evaluation, respectively. Under the draft, L1 companion certification requires endorsement by the collection operator under the upstream rules. Structural Hash deduplicates structures within a specified format. A file's SHA-256 digest binds its bytes. SiliconZero plans to archive public layouts or other verifiable artifacts on DeWEB. The Passport records the netlist digest, tool and PDK versions, GDS digest, review status, and storage locator. Open licensing and retrievability require separate verification. [3] [9] [10]

The protocol is designed to operate independently at launch. `ITapeSwarmAdapter` is reserved for a future integration. Once validated, the adapter could connect to the UTXO-style task claim ledger in the TapeSwarm proposal to reduce redundant search by AI agents and CPU solvers and accept BEM bounty tasks. External tasks remain subject to local verification rules, the track version, and independent settlement. [6]

### 3.1 Public Quicknet Beacon and Block Hash

The default v1.2 entropy path uses drand Quicknet. Fabrication and Probe requests select a fixed future round at creation, at least 60 seconds away. Once that round is published, anyone can submit its BLS signature for verification through the native BLS12-381 precompiles on X Layer mainnet. The first accepted proof fixes the target at two blocks after the proof transaction's block. Anyone can store the target's hash within the next 256 blocks. The round and target are fixed.

The contract derives domain-separated randomness from the round signature digest and the fixed block hash. A valid anchor must be stored before the request's 24-hour deadline for random settlement. When the deadline passes without the anchor, the applicable refund path becomes available. Quicknet needs no submission allowlist or operator-supplied puzzle. Settlement still depends on a valid beacon, X Layer block availability, and timely anchoring. Orand V3 remains an optional adapter with independently verified access requirements. [11] [12]

<a id="chapter-04"></a>

## 04 TapeCode-Test1 Genesis Lithography Motherboard

### Zero Lockup and Weight Calculation

Holders opt in through soft registration, and each NFT stays in its holder's wallet. For new fee or weight settlement, the protocol checks the registrant against the current `ownerOf(tokenId)`. If ownership differs or the check fails, the registration is ineligible. After a transfer, the new holder can reactivate the motherboard. Settlement uses ownership checkpoints to divide accrual periods and avoid double counting. A motherboard enters dormancy if its registration remains unrenewed or it loses eligibility. Reactivation uses the original NFT. New fees stop accruing to registrations the protocol can identify as invalid. If a holder loses the private key to an otherwise valid address, `ownerOf` alone cannot establish inactivity. Production contracts need rules for renewal, failed checks, and proof of historical ownership. [2] [3]

The formula below sets the initial motherboard weight. H/s is a protocol accounting unit for allocation weight. Tier percentages describe the mapping's design distribution. The distribution among activated NFTs depends on on-chain results.

$$
H_{\text{genesis}}=100\,\text{H/s}\times M_{\text{netlist}}\times M_{\text{rarity}},
\qquad M_{\text{netlist}}\in[1.00,1.50].
$$

The proposed protocol fixes the netlist scoring rules by version. Given a normalized structural score $S\in[0,100]$, $M_{\text{netlist}}=1+S/200$. Settlement uses the exact weight. Display values may be rounded. Yield increases in the table are percentage points.

| Tier | Design share | Rarity multiplier | Genesis weight (H/s) | MPW slots | Yield increase | Free daily IRIS tickets |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Standard DUV | 60% | 1.00× | 100–150 | 1 | +5 | 0 |
| Advanced DUV | 25% | 1.25× | 125–187.5 (about 188) | 2 | +10 | 0 |
| Immersion DUV | 12% | 1.50× | 150–225 | 3 | +15 | 1 |
| Flagship EUV | 3% | 1.80× | 180–270 | 5 | +20 | 1 |
| Total | 100% | — | — | — | — | — |

If all 144 day-one epochs settle, the fabrication issuance budget is $200\times144\times85\%=24{,}480$ SIL. The table assumes all eligible motherboards have equal weight and receive the full day-one fabrication budget. If active child chips also participate, settlement uses the total effective pool weight. The production contract design uses an **O(1) accumulator** for settlement. All **7,000 eligible TCT1 NFTs** can be soft-activated without an additional registration cap, and allocations reflect effective weights in real time. The table simulates day-one allocation with 200 or 500 activations.

| Activated motherboards | Daily pool issuance | Daily issuance per equal-weight motherboard | Per-motherboard share of pool |
| ---: | ---: | ---: | ---: |
| 200 | 24,480 SIL | 122.40 SIL | 0.50% |
| 500 | 24,480 SIL | 48.96 SIL | 0.20% |

### Weight-Based Settlement

Let $R_e$ be fabrication issuance for epoch $e$, $w_{i,e}$ the effective weight of participant $i$, and $W_e=\sum_j w_{j,e}$ the pool's total weight. When $W_e>0$, the participant's theoretical share is $R_e w_{i,e}/W_e$. Actual settlement uses the smallest token unit. TCT1 weight follows activation status and the formula above. Child-chip weights also factor in process multipliers, decay, and any applicable PoAD downgrade. Ownership changes take effect from the relevant checkpoint. Fee sharing is accounted for separately. If total pool weight is zero, the epoch amount is handled under the pool's rules and the issuance schedule continues.

### Seven Applications

| Application | Motherboard capabilities |
| --- | --- |
| 1. Genesis fabrication motherboard | Base weight depends on registration and active eligibility. Decay applies to ordinary child chips. Motherboard weight is enabled while eligible. |
| 2. Built-in lithography engine | The top-tier motherboard can reach an 85% uncalibrated simulation yield for open MPW fabrication. On success, 60% of the SIL spent backs the chip's reclamation reserve. |
| 3. MPW slot management | Holders can rent out slots and charge an agreed 10%–15% service fee. Separate ledgers settle closed-process slashing for a tenant and isolate the motherboard and other tenants' reserves. |
| 4. Dual-track fee sharing | Accounts for eligible fees separately in SIL and in OKB/BEM. The active TCT1 sharing pool receives 20% under the external fee split. |
| 5. On-chain audit eligibility | Immersion DUV and Flagship EUV each receive one free daily IRIS ticket for synthetic-sample security reviews. |
| 6. Standard-cell IP registry | Records standard-cell authorship, lineage, and license terms, drawing on the ARM model for licensing reusable IP. The TCT1 standard-cell patent pool receives 5% of blueprint fees. |
| 7. EDA participation | Holders can join other sponsors and solvers to fund registered tracks or submit verifiable circuit designs. |

<a id="chapter-05"></a>

## 05 Process Scaling and the 25nm Open-Silicon Redline

The process classification is permanent. The 180nm, 130nm, 55nm, and 25nm nodes form the open-silicon zone. Open designs use public materials and a verifiable DeWEB GDS Passport. Open nodes are exempt from Blackbox IRIS slashing of principal. The 7nm and 2nm nodes remain Blackbox and require an OKB/BEM process license and synthetic IRIS audits. Multipliers determine protocol weight. Physical fabrication parameters depend on the applicable PDK and measurement conditions. [4] [9]

| Process node | Protocol multiplier | Classification and review | SIL reclamation reserve after successful fabrication | PhotoMask units |
| --- | ---: | --- | ---: | ---: |
| 180nm | 1.0× | Open silicon, public design documentation | 50%–60% | 1 |
| 130nm | 1.5× | Open silicon, public design documentation | 50%–60% | 1 |
| 55nm | 2.2× | Open silicon, public design documentation | 50%–60% | 2 |
| **25nm** | **3.2×** | **Open-silicon redline, full GDS Passport** | **50%–60%** | **2** |
| 7nm | 6.0× | Closed process, licensing fee and IRIS review | 50%, subject to applicable slashing | 4 |
| 2nm | 10.0× | Closed process, licensing fee and IRIS review | 50%, subject to applicable slashing | 6 |

An ordinary child chip scales its starting weight by the process multiplier $m_n$. Simulated electromigration then compounds the decay for every full 24-hour period $d$. Given a base weight $H_0$, $H(d)=H_0m_n(0.97)^d$. A 25nm child chip with a base weight of 100 H/s would have approximately 258.55 H/s after seven full days. If another design supersedes it under PoAD, the frontier downgrade factor in Chapter 06 also applies.

### Simulated Yield and Scrap Recovery

A standard simulated tape-out has a 65% success rate. An eligible MPW motherboard adds 5–20 percentage points according to its tier, up to 85% without calibration. Consuming one `EDACalib` raises the simulated yield to 100% for a sandbox job that meets the input requirements. Failed tape-outs generate `Scrap`. Three units of `Scrap` can be exchanged for one `EDACalib`. The model simulates lithography yield and materials recovery. Physical silicon yield depends on measured results from the foundry and laboratory.

Photomask consumption rises in steps as process nodes shrink, modeling the cost of multi-patterning at advanced nodes. The schedule keeps entry costs lower at 180nm and 130nm and raises material consumption at high-multiplier nodes.

For gate count $G$, a tape-out burns $\lceil G/16\rceil$ units of `StandardCell`. For example, reducing a functionally equivalent design from 100 gates to 96 reduces standard-cell consumption from seven units to six. Consumption drops when the gate count crosses a 16-gate boundary. Gate count, depth, and area remain distinct metrics.

<a id="chapter-06"></a>

## 06 Two-Tier Security Challenges and Effective Weight Updates

IRIS Decap and High-Voltage Probe operate in authorized synthetic test environments. Registration records the applicable challenge rules, verifier version, and settlement scope. Verification covers simulated chips and their protocol rewards. The registered assets and challenge terms bound each participant's exposure.

### 6.1 IRIS Decap and Blackbox Slashing

Successful 7nm and 2nm Blackbox tape-outs derive a public `trojanSeed` from protocol randomness. The v1.2 Quicknet path needs no puzzle supplied by an operator. The auditor first commits to the chain ID, Arena, chip ID, wallet, `witness` and `salt`. The auditor can reveal in a later block. The contract recomputes the commitment and the fault-vector hash for the submitting address. Revealing from a different wallet cannot reuse the original commitment.

The fault vector is `keccak256(abi.encode(chainId, arena, chipId, trojanSeed, hunter, witness))`. The unsigned hash must be strictly less than $2^{232}$ at 7nm or $2^{230}$ at 2nm, corresponding to approximately 24 and 26 bits of search work. The challenge verifies a synthetic fault defined by the protocol. Physical hardware still requires separate testing.

**Ongoing `Metal Shield` consumption.** The holder of an active 7nm or 2nm Blackbox chip can consume one `Metal Shield` to extend protection by 48 hours from the later of the present time or the current expiry. Remaining protection is capped at 144 hours. Active shielding requires **two `IRIS Pack` units and twice the fee for a paid audit**. The eligible TCT1 daily free ticket follows its existing rules.

A successful synthetic audit slashes locked SIL and unclaimed rewards recorded in the round's settlement snapshot. The auditor receives 50%, vested linearly over 72 hours. Eligible active TCT1 positions receive 30%, and 20% is burned permanently. A 1,000 SIL slash allocates 500, 300, and 200 SIL, respectively. After 36 hours, the auditor can claim a cumulative 250 SIL. Slashed assets fund the entire reward. When an audit fails and the protocol collected a SIL audit fee, the audited party receives 50% and the protocol burns 50%. Settlement of a free ticket reflects any fee actually paid.

### 6.2 High-Voltage Probe and Future Reward Allocation

Probe applies to custom circuits authorized for synthetic verification. When the verifier confirms a failure against a predefined reliability condition, the reward ledger allocates 25% of newly accrued mining rewards to the challenger for up to 24 hours from activation. The chip holder can pay a SIL patch fee and pass patch verification to end the allocation early. Previously accrued rewards and the 50%–60% locked principal retain their original ownership. The ledger applies the split as rewards accrue, so claim timing and frequency leave accrued allocations intact. If 160 SIL accrues in the first 8 hours and the patch then passes verification, the challenger receives 40 SIL and the holder receives 120 SIL. Later rewards follow the standard accrual rules.

For each Probe fee, the protocol burns 35% and distributes 35% to eligible active TCT1 positions. It pays the remaining 30% to the audited party on a failed challenge or credits it to a dedicated Probe tool reserve on a successful challenge. The tool reserve is reconciled separately from the shared emission pool. The 25% allocation of future rewards settles separately. Each period permits one active allocation, which keeps the aggregate share within the 25% cap.

### 6.3 Three-Dimensional Pareto Supersedence

For designs that share a function, benchmark, and measurement version, a new design may supersede an existing frontier design after passing functional equivalence verification and demonstrating Pareto dominance. At the next settlement boundary, the old design's effective weight falls to 20% of its original weight. This update applies to subsequent reward calculations. A design that improves one metric while worsening others may still join the frontier. The weight reduction applies only to designs it dominates.

<a id="chapter-07"></a>

## 07 PoAD, Post-Quantum Tracks, and the IP Blueprint Store

### 7.1 Three-Dimensional Pareto Admission and Hypervolume

Proof of AI-Optimized Design (PoAD) evaluates candidates against the same standard cell library, synthesis conditions, and functional requirements. All three objectives are minimized. $G$ is gate count, $D$ is normalized logic depth, and $A$ is relative area. Each track publishes its functional specifications, equivalence proof requirements, and integer measurement rules. It fixes a reference point $r=(r_G,r_D,r_A)$. Feasible metrics satisfy $1\le G<r_G$, $1\le D<r_D$, and $1\le A<r_A$. A new track version establishes a separate benchmark. Earlier results remain reproducible under their original rules.

Given two feasible designs $x$ and $y$, $x$ dominates $y$ if $x_i\le y_i$ for every metric and the inequality is strict for at least one. Let $\mathcal{F}$ denote the current frontier. $HV_r(\mathcal{F})$ is the volume of the union of the boxes extending from each frontier point to the common reference point.

$$
HV_r(\mathcal{F}) =
\operatorname{Vol}\!\left(\bigcup_{p\in\mathcal{F}}
[p_G,r_G]\times[p_D,r_D]\times[p_A,r_A]\right)
$$

The contribution of candidate $x$ is $\Delta HV=HV_r(\operatorname{ND}(\mathcal{F}\cup\{x\}))-HV_r(\mathcal{F})$, where $\operatorname{ND}$ returns the nondominated set. Frontier and reward eligibility require proof verification, a successful provenance check, and $\Delta HV>0$. The verifier processes submissions in finalized order and counts each increment once. Under the proposed policy, each epoch's PoAD allocation is distributed in proportion to eligible marginal contributions. Governance-approved track weights take effect by version. The normalized weights keep total allocations within the epoch budget.

Consider the sandbox reference point $(256,48,320)$. With just the existing design $(128,24,160)$, hypervolume is $128\times24\times160=491{,}520$. The equivalent new design $(112,22,144)$ dominates it, raising hypervolume to $144\times26\times176=658{,}944$, an increase of $167{,}424$. Gate count falls from 128 to 112 and base StandardCell consumption falls from 8 to 7.

Structural Hash binds the normalized netlist, compilation rules version, and design registration. It blocks duplicate registrations of the same structure. Equivalent designs with different structures may share the same origin, so the protocol also records authorship and license declarations, requires reproducible builds, and supports dispute review. Hash consistency and functional equivalence are verified independently.

### 7.2 Verifiable Challenge Tracks

| Track | Task | Acceptance criteria |
| --- | --- | --- |
| PQC Dilithium / NTT | Optimize modular arithmetic and number-theoretic transform datapaths for a post-quantum cold-signing prototype | Fixed parameters, reproducible test vectors, functional equivalence, and security constraints |
| Vitalik Minimal Security Signer | Reduce the circuit size of a minimal signer under a public specification | Signature equivalence, defined interface boundaries, and reproducible builds |
| PoD-Mul4×6 | Optimize an unsigned 4-bit × 6-bit multiplier (Demo Problem #1) | Check all $16\times64=1{,}024$ inputs and the full 10-bit result |
| PoD-AES-SBox | Optimize the FIPS 197 forward AES S-Box | Check the complete 8-bit output for every input byte with 256-bit bit-sliced evaluation |
| EVM Gas and Industrial Bin Packing | Reduce the cost of equivalent computation or improve packing efficiency | Fixed transaction semantics, gas measurement or public capacity constraints, and reproducible results |

The Dilithium track uses ML-DSA, defined in NIST FIPS 204, as its reference standard and pins the implementation and parameter versions [7]. The Bitcoin Cold Signer track studies device isolation, auditability, and post-quantum migration interfaces for cold-signing devices. Adoption of new cryptographic algorithms for Bitcoin on-chain signatures depends on the applicable network rules.

### 7.3 TAP-5375 Blueprints and Licensing Fees

The IP Blueprint Store registers reusable StandardCell designs and derivatives by binding each blueprint's version, Structural Hash, author, and license terms. Each settled SIL licensing fee sends 80% to the author as a royalty and 5% to the TCT1 StandardCell patent pool. The protocol burns the remaining 15%. The allocation totals 100%. The patent pool is a shared protocol licensing-fee account. Any legal intellectual property rights derive from the governing rights documents. TAP-5375 interfaces and compatibility depend on specification confirmation and integration testing [5].

### 7.4 Decentralized EDA Bounties

`EDABountyMarket` accepts native OKB or designated BEM in escrow. The sponsor selects the registered Mul4×6 or AES S-Box track subject to a verifier code-hash check, and sets maximum gates, depth, and area proxy plus a deadline. For AES, each wire is represented by a `uint256` whose bit `x` is the signal on input byte `x`. A single gate traversal checks all 256 inputs against the 8-bit outputs specified by FIPS 197. The area proxy is four times the NAND gate count. [13]

The solver first commits to `keccak256(abi.encode(chainId, market, bountyId, solver, keccak256(netlist), salt))`, then reveals the netlist and salt in a later block. The contract validates the commitment, functional equivalence, and all three limits. The first passing reveal in chain order settles immediately. **85% goes to the solver and 15% to the external revenue vault**. The vault allocates its fee **50% to SIL buyback and burn, 30% to permanent POL, and 20% to active TCT1**. The `BountySolved` event publishes the full winning netlist for independent review. If the deadline passes without a winner, the sponsor can reclaim 100% of the escrow.

<a id="chapter-08"></a>

## 08 Tokenomics and Settlement

### Supply Cap and Annual-Scale Halving

`$SIL` has a lifetime cap of **21,000,000**. Allocations to the team, venture investors, and any spendable premine are each **0%**. The prototype mints the cap once into `GenesisEmissionVault` at initialization and releases the scheduled amounts for completed epochs in one direction. Its ERC-20 `totalSupply` therefore starts at 21 million. Released supply and circulating supply are reported separately. Burning tokens creates no minting capacity. Returning released SIL to the vault cannot increase future releases because completed epochs fix the release schedule. Unallocated pool balances remain separately accounted for and cannot replenish genesis emissions.

Each epoch lasts 600 seconds. The reward halves every 52,500 epochs, or 364.5833 days. Let $e$ be the zero-indexed epoch and $q_e$ its scheduled release in base units. The effective hashrate pool receives 85% each epoch, rounded down to the nearest base unit. The PoAD pool receives the remainder, corresponding to a target share of 15%.

$$
q_e=\left\lfloor\frac{200\cdot10^{18}}{2^{\lfloor e/52{,}500\rfloor}}\right\rfloor,\qquad
52{,}500\sum_{i=0}^{\infty}200\cdot2^{-i}=21{,}000{,}000.
$$

| Protocol year | SIL per epoch | Daily equivalent | SIL released in period | Cumulative SIL released |
|---|---:|---:|---:|---:|
| Year 1 | 200 | 28,800 | 10,500,000 | 10,500,000 |
| Year 2 | 100 | 14,400 | 5,250,000 | 15,750,000 |
| Year 3 | 50 | 7,200 | 2,625,000 | 18,375,000 |
| Year 4 | 25 | 3,600 | 1,312,500 | 19,687,500 |

A full day contains 144 epochs. In Year 1, the daily equivalents are 24,480 SIL for the effective hashrate pool and 4,320 SIL for the PoAD pool. Integer rounding leaves lifetime releases 1,365,000 base units ($1.365\times10^{-12}$ SIL) below the theoretical cap. That remainder stays in the unspendable genesis reserve.

Let $S_0$ be released, unburned SIL at the start of a protocol year, $E$ actual releases during the period, and $B$ actual burns. Net released supply closes at $S_1=S_0+E-B$. SIL backing chip redemptions, balances subject to vesting, and SIL in protocol-owned liquidity (POL) remain part of net released supply. Circulation reporting identifies those restrictions separately. Bought-back SIL enters $B$ only after it is burned on-chain.

$$
r_{\mathrm{ann}}=\left(\frac{S_1}{S_0}\right)^{365/T}-1,\qquad
B=E+S_0\left[1-(1+r_{\mathrm{ann}})^{T/365}\right],
\quad T=\frac{52{,}500}{144}.
$$

If every scheduled Year 2 release takes place, burns must exceed **5.25 million SIL** for net released supply to contract. Assuming zero Year 1 burns and $S_0=10{,}500{,}000$ SIL, annualized contraction of **−3% to −10%** would require roughly **5.565 million to 6.299 million SIL** in Year 2 burns. These are stress-test scenarios. Actual results depend on release timing, material and fabrication activity, challenge settlement, and completed buybacks.

### Seven-Day Genesis POL

During the first seven days, users may purchase starter material packs with OKB or BEM. All receipts are earmarked for genesis liquidity in the SIL/OKB and SIL/BEM pairs. The SIL side comes from voluntary contributions of already released tokens or purchases on the open market. The resulting liquidity-provider (LP) shares are locked permanently, while users can continue to swap in the pools. Pair selection, quote protections, locking arrangements, and settlement receipts must be verifiable. Assets remain in the pending settlement ledger until the pairing conditions are met.

The protocol assigns **100%** of genesis receipts to POL and tracks them under separate accounting identifiers. Those receipts are excluded from general revenue when settled.

### VRGDA Pricing and Melt Paths

Each ERC-1155 material maintains a target sales curve $F_j(t)$, units sold $s_j$, and a base price $P_{0,j}$. For unit $s_j+1$, $F_j^{-1}(s_j+1)$ is its scheduled sale time, with $\lambda_j>0$. Prices rise when sales are ahead of schedule and fall when they lag. The protocol publishes price bounds in advance and quotes each unit in a multi-unit purchase separately. The design follows Paradigm’s Variable Rate Gradual Dutch Auction (VRGDA) [8].

$$
P_j(t,s_j)=P_{0,j}\operatorname{clamp}\!\left(
 e^{\lambda_j(F_j^{-1}(s_j+1)-t)},\,L_j,\,U_j\right).
$$

The sandbox Standard Cell uses a base price of 7 SIL, a target of 90 units per day, and a decay parameter of 0.27 per day. A sale one day ahead of schedule is quoted at approximately 9.17 SIL. One day behind, the quote is approximately 5.34 SIL. Lower quotes reduce the cost of materials under soft demand. Actual sales still depend on the price floor, market depth, and user demand.

A melt can return at most the redeemable balance already held in escrow. The chip stops accruing output on exit, and existing audit locks continue to apply. The example below assumes an eligible chip with 60 SIL in escrow.

| Path | Timing and charge | Example |
|---|---|---|
| Reforge within the protocol | Immediate, 0% melt charge | 60 SIL becomes credit restricted to in-protocol fabrication |
| Withdraw to wallet after annealing | 72 hours, 0% melt charge | 60 SIL becomes available to withdraw after settlement |
| Withdraw to wallet immediately | Immediate, 15% burn charge | 51 SIL goes to the wallet and 9 SIL is burned permanently |

Reforge credits and pending annealing withdrawals are backed individually by SIL and accounted for separately from POL. Materials and fees for subsequent fabrication are settled under the new order. Each exit follows a single path.

### SIL Allocation Matrix

Each row uses the settlement amount for the event shown. In the fabrication rows, the active TCT1 fee-sharing pool and PoAD pool receive already released SIL for redistribution. Allocations are computed in base units. A designated destination receives any rounding remainder so each payment is fully accounted for.

| Settlement event | Allocation base | Disposition | Total |
|---|---|---|---:|
| Successful standard tape-out | Fabrication fee | 50% melt escrow, 20% burn, 20% active TCT1 fee-sharing pool, 10% PoAD pool | 100% |
| Successful TCT1 open-silicon MPW tape-out | Fabrication fee | 60% melt escrow, 15% burn, 15% active TCT1 fee-sharing pool, 10% PoAD pool | 100% |
| Failed lithography simulation | Fabrication fee | 0% melt escrow, 30% burn, 45% active TCT1 fee-sharing pool, 25% PoAD pool | 100% |
| High-Voltage Probe | Tool fee | 35% burn, 35% active TCT1, 30% to the evaluated party on a failed challenge or to the Probe tool reserve on success | 100% |
| IRIS security slashing | Locked SIL and eligible unclaimed rewards | 20% burn, 30% active TCT1, 50% auditor with 72-hour linear vesting | 100% |
| IP Blueprint Store | Blueprint license payment | 15% burn, 5% TCT1 Standard Cell pool, 80% author royalty | 100% |

An IRIS audit miss has a separate settlement based on the audit fee paid. The evaluated party receives 50% of the fee and the remaining 50% is burned. For High-Voltage Probe, the tool fee and any reallocation of future epoch output are recorded separately.

### OKB and BEM Revenue Settlement

General revenue includes Blackbox licensing, MPW coordination, infrastructure and verification tool licensing, EDA bounty protocol fees, and future TapeSwarm compute fees. Revenue is recorded upon receipt and attribution. Amounts owed to MPW slot providers or other third parties are recorded separately.

| Use of proceeds | Share of receipts | Settlement requirement |
|---|---:|---|
| DEX buyback and SIL burn | 50% | Execute a protected swap and verify the SIL burn |
| Permanent POL | 30% | Acquire matching SIL or pair with eligible SIL already held, then lock the LP shares |
| Protocol fee sharing with active TCT1 holders | 20% | Distribute OKB or BEM in the original asset according to the eligibility ledger |
| **Total** | **100%** | Settle separately for each asset |

For a batch of 100 OKB in general receipts, 50 OKB is earmarked for buybacks, 30 OKB for pairing, and 20 OKB for holder fee sharing. Amounts remain pending in their assigned accounts if liquidity or slippage conditions are unmet. Settlement records update after on-chain confirmation. The protocol accrues TCT1 shares based on active eligibility and rechecks ownership and the activation version at claim. Once the BEM staking integration is verified, supported staking proofs will qualify for a **20% discount** on base IRIS and Probe tool prices. The relevant split applies to the discounted payment actually collected. The sandbox simulates this discount. Production use depends on integration and verification.

<a id="chapter-09"></a>

## 09 Protocol Evolution and Roadmap

### Verifiable Rule Changes

1. **Threat-driven emergency tracks.** Governance proposals document the trigger evidence and acceptance criteria. A reproducible advance in quantum computing could temporarily give the post-quantum Bitcoin Cold Signer track a **2×** scoring weight. The increase reallocates the existing PoAD budget, with a defined expiry, evidence threshold, and settlement version.
2. **Model-agnostic AI competition.** Entrants may use any model, conventional EDA tools, or manual optimization. Deterministic verification, design artifacts, and test records establish eligibility. Each track pins the toolchain, test set, and Pareto frontier version so prior results can be verified after model upgrades.
3. **Immutable process and track rules.** The defined nodes from 180nm through 25nm are permanently open silicon. The 7nm and 2nm nodes are permanently Blackbox. The track router can register new identifiers, and each existing verifier mapping stays fixed.

### Three-Phase Roadmap

| Phase | Deliverables | Acceptance criteria |
|---|---|---|
| 1 · Independent X Layer | Mainnet TCT1 registration and phase 1 infrastructure, plus simulated fabrication, IRIS, and EDA bounties in the sandbox | Recheck track mappings, randomness, escrow conservation, and settlement. Schedule the core engine and SIL issuance separately. |
| 2 · TapeSwarm integration | Use `ITapeSwarmAdapter` for mutually agreed compute jobs and BEM fee settlement | Identify jobs uniquely across systems, prevent duplicate claims, and support reconciliation, timeouts, and recovery from failures. |
| 3 · Physical MPW | Evaluate fabrication channels such as Tiny Tapeout or wafer.space for a physical multi-project wafer trial. Explore binding credentials to individual dies and verifying them physically. | Verify the mapping between GDS versions, batches, delivery, and laboratory reports. Define the ownership rights and delivery terms associated with RWA credentials. |

Phase 3 identifies candidate manufacturing services. The project will confirm the provider, batches, and scope of physical verification. [Tiny Tapeout](https://tinytapeout.com/) · [wafer.space](https://wafer.space/)

<a id="chapter-10"></a>

## 10 Security Analysis, Attack Surface, and Stress Testing

### 10.1 Attack Surface and Verification Criteria

| Risk | Protocol control and verification |
| --- | --- |
| Self-slashing or collusive audits | Settle each audit once. Slash only registered assets and permanently burn at least 20%. Verify balances, audit eligibility, and TCT1 allocations across commonly controlled accounts. Monitor recurring settlements among related accounts. |
| Automated claims interfering with Probe | Apply the split at accrual and limit it to rewards earned during the active window. Test early claims, cross-round settlement, patching, and expiry boundaries. |
| Fees allocated to dormant addresses or stale activations | Check ownerOf at eligibility and claim checkpoints. Revoke the prior activation after transfer and hold undistributed balances in a transparent settlement account. On-chain ownership checks detect transfers. Private-key control remains unobservable. |
| Concentrated annealing redemptions in a bear market | Reconcile each asset's pending redemptions against its escrow balance. Apply a consistent 72-hour maturity rule and record instant burns and amounts due at maturity separately. Enforce reserve coverage on new issuance. |
| High burn rates suppressing production | VRGDA lowers prices when sales lag their target pace. Monitor material sales, segregated reserves, the annealing queue, and changes in net circulation. Apply controlled parameters to limit settlement slippage and concentration. |
| Sybil-based netlist plagiarism | Deduplicate normalized Structural Hashes and verify equivalence proofs, authorship, and licenses. Measure marginal hypervolume by unique contribution and retain an auditable registry for disputed designs. |

In a 1,000 SIL slash, an economic actor who controls the slashed chip, challenger account, and all eligible TCT1 weight can recover at most $500+300=800$ SIL on the protocol ledger. The actor still loses 200 SIL. This establishes a cost floor for one settlement. Monitoring must also account for external incentives, incomplete visibility into common control, and cross-market positions.

Production acceptance should verify the supply cap, conservation of slashed assets and fees, escrow coverage of liabilities, idempotent settlement, and ownership transfer timing. External pricing, randomness, data retrieval, and compute adapters require independent acceptance checks. The following examples illustrate outcomes under specified assumptions.

### 10.2 Overheating Scenario

Assume daily submissions double during the first halving period and all 144 daily epochs distribute their full allocations. The effective hashrate pool distributes 24,480 SIL and the PoAD pool distributes 4,320 SIL. Qualifying designs and new simulated chips compete within their respective fixed budgets. Activity growth leaves daily issuance fixed. If material sales move ahead of schedule, VRGDA raises prices for new purchases. If the protocol collects 100 OKB in eligible external service fees on the same day, 50 OKB funds SIL buybacks and burns, 30 OKB funds protocol-owned liquidity (POL), and 20 OKB goes to eligible active TCT1 positions. Execution prices, market depth, and price limits determine the amount of SIL repurchased. Monitoring covers verifier backlog, material sales relative to target, concentration among TCT1 holders, and DEX slippage. Whether demand stabilizes depends on the rise in marginal production cost and the fixed issuance constraint.

### 10.3 Bear-Market Scenario

Assume a batch of melt requests covers 60,000 SIL in eligible backing, fully funded in escrow. Holders request immediate withdrawal of 18,000 SIL. The 15% burn removes 2,700 SIL and the protocol pays out 15,300 SIL. The remaining 42,000 SIL enters 72-hour annealing. When the full batch has settled, 57,300 SIL has been paid and 2,700 SIL has been burned, reconciling exactly to the initial backing. If sales lag the target pace, VRGDA lowers restocking prices. Re-forging inside the protocol remains available with a 0-hour wait and a 0% tax. If the same day falls in the second halving period, the protocol issues its full 14,400 SIL allowance, and the 2,700 SIL is the day's only burn, net supply increases by 11,700 SIL. Material demand, realized burns, and available market depth shape the outcome. Acceptance under concentrated maturities requires timely payment and continuous escrow coverage as each request settles.

<a id="appendix-deployments"></a>

## Appendix A. X Layer Mainnet Deployments

Chain ID **196** supports zero-custody TCT1 registration and MPW settings. The scoring adapter has a fixed neutral multiplier of 1.0×. Phase 1 infrastructure includes two verifiers, the track router, a BEM staking eligibility adapter, and the Quicknet entropy contract.

| Contract | Deployed address | Creation block | OKLink source |
| --- | --- | ---: | --- |
| `TCT1MotherboardRegistry` | `0x21f89cF1622a10E4795D689E81109B558118c09B` | 77,843,145 | [Verified](https://www.oklink.com/x-layer/evm/address/0x21f89cF1622a10E4795D689E81109B558118c09B/contract) |
| `PreLaunchNetlistScore` | `0x42Af8fa79C199AC2F641d60FbA0D020b7bcDc214` | 77,843,135 | [Verified](https://www.oklink.com/x-layer/evm/address/0x42Af8fa79C199AC2F641d60FbA0D020b7bcDc214/contract) |
| `TapMul4x6Verifier` | `0xC176Dc2cf303AEb7F44e1dD694d48E6aF35355Df` | 78,062,012 | [Verified](https://www.oklink.com/x-layer/evm/address/0xC176Dc2cf303AEb7F44e1dD694d48E6aF35355Df/contract) |
| `TapAesSboxVerifier` | `0xEbd5c1464a4ab6F48c44925112450C01a3fc4249` | 78,062,019 | [Verified](https://www.oklink.com/x-layer/evm/address/0xEbd5c1464a4ab6F48c44925112450C01a3fc4249/contract) |
| `TrackParetoVerifier` | `0x9AF92cc6253DE6FF6FdCd2a8b1050f5dC3E6c8f2` | 78,062,025 | [Verified](https://www.oklink.com/x-layer/evm/address/0x9AF92cc6253DE6FF6FdCd2a8b1050f5dC3E6c8f2/contract) |
| `TapeSwarmBemEligibility` | `0x522f5CcF6c8D16e840AD064b221972DA56762053` | 78,062,037 | [Verified](https://www.oklink.com/x-layer/evm/address/0x522f5CcF6c8D16e840AD064b221972DA56762053/contract) |
| `DrandQuicknetEntropy` | `0x192BD07159f7EaDf83B49dAae23285d50b67a6e0` | 78,062,045 | [Unconfirmed](https://www.oklink.com/x-layer/evm/address/0x192BD07159f7EaDf83B49dAae23285d50b67a6e0/contract) |

The router registered [PoD-Mul4×6](https://www.oklink.com/x-layer/tx/0x12c5c21e1946550ce8e6816f6833a4c55ab43490f36ee6f66c9e8b38bde2184e) and [PoD-AES-SBox](https://www.oklink.com/x-layer/tx/0x34c03f41efa9ce972bf069ea8cb962a06ee5ba1b3c732708eb21593909583fd1). A registered track mapping cannot be replaced. Quicknet's creation bytecode has been reproduced. Explorer source verification has not passed.

The EDA market and core fabrication, distribution and IRIS settlement remain pending on mainnet. Quicknet still awaits its production Fab and Arena bindings. Genesis is unscheduled and SIL issuance has not begun. Try the bounty workflow in the [wallet-free judge sandbox](https://siliconzero.xyz/?demo=1#eda).

## References

- <a id="ref-1"></a> **[1] X Layer and the hackathon.** [OKX Build X Series · TapeOut Accelerate](https://web3.okx.com/xlayer/build-x-series) · [X Layer network parameters](https://web3.okx.com/onchainos/dev-docs/xlayer/developer/build-on-xlayer/network-information)
- <a id="ref-2"></a> **[2] TapeCode-Test1 mainnet contract.** [OKLink contract page](https://www.oklink.com/zh-hant/x-layer/evm/token/0x0e91460d6823c711643e650a9a4c0cc21de41614) · [OKX X Layer Explorer](https://web3.okx.com/explorer/xlayer/address/0x0e91460d6823c711643e650a9a4c0cc21de41614)
- <a id="ref-3"></a> **[3] TapeOut netlist-bound NFT and structural hash drafts.** [TAP-721 number request · Issue #66](https://github.com/TapeOutProtocol/TAPs/issues/66) · [Netlist-bound NFT draft #67](https://github.com/TapeOutProtocol/TAPs/pull/67) · [Structural Hash draft #70](https://github.com/TapeOutProtocol/TAPs/pull/70)
- <a id="ref-4"></a> **[4] Open silicon and physical inspection.** [Vitalik Buterin · A shallow dive into open-source chip design, November 26, 2026](https://vitalik.eth.limo/general/2026/11/26/a_shallow_dive_into_open-source_chip_design.html) · [Andrew Huang · IRIS research](https://arxiv.org/abs/2303.07406)
- <a id="ref-5"></a> **[5] Design attribution and lineage proposal.** [TAP-5375 number request · Issue #72](https://github.com/TapeOutProtocol/TAPs/issues/72) · [Design Credits and Lineage draft #75](https://github.com/TapeOutProtocol/TAPs/pull/75)
- <a id="ref-6"></a> **[6] TapeSwarm proposal.** [Original proposal](https://x.com/Blonskr/status/2127367026813603980) · [Community summary and index to the source posts](https://tape4fun.com/en/tapeswarm.html)
- <a id="ref-7"></a> **[7] Post-quantum signature standard.** [NIST FIPS 204 · ML-DSA](https://csrc.nist.gov/pubs/fips/204/final)
- <a id="ref-8"></a> **[8] VRGDA pricing.** [Paradigm · Variable Rate Gradual Dutch Auctions](https://www.paradigm.xyz/2022/08/vrgda)
- <a id="ref-9"></a> **[9] TapeOut DeWEB.** [TAP-10 draft · DeWEB Access and Messaging Layers](https://github.com/TapeOutProtocol/TAPs/blob/main/TAPs/TAP-10.md) · [TapeKit draft tape:// specification](https://github.com/TapeOutProtocol/TapeKit/blob/main/SPEC.md)
- <a id="ref-10"></a> **[10] Test1 #421 and simulation semantics.** [#421 metadata](https://nft.taperelay.com/tct1/1ac12328e579f247b66594163f0fcd833d08c3d15304f4ea4c7237c5390ad1a8/421) · [#421 public viewer](https://nft.taperelay.com/tct1/view/#421) · [TapeOut TAP-02](https://github.com/TapeOutProtocol/TAPs/blob/main/TAPs/TAP-02.md)
- <a id="ref-11"></a> **[11] drand Quicknet.** [Quicknet documentation](https://docs.drand.love/developer/API-v1/drand-http-api/) · [EIP-2537: BLS12-381 precompiles](https://eips.ethereum.org/EIPS/eip-2537)
- <a id="ref-12"></a> **[12] SiliconZero v1.2.** [Quicknet deployment review](https://github.com/SiliconZeroX/siliconzero/blob/main/docs/SiliconZero-Quicknet-Deployment-Review.md) · [EDA bounty contract](https://github.com/SiliconZeroX/siliconzero/blob/main/contracts/src/EDABountyMarket.sol)
- <a id="ref-13"></a> **[13] AES.** [NIST FIPS 197, Table 4](https://csrc.nist.gov/pubs/fips/197/final)
