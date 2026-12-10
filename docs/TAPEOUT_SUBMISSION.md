# SiliconZero · TapeOut Accelerate

## Project description

SiliconZero is a circuit verification and fabrication workbench for the TapeOut ecosystem on X Layer. The workbench reads an NFT’s owner and metadata URI from the TapeCode-Test1 collection, checks the referenced TapeRelay netlist against the SHA-256 digest in the metadata, and evaluates one TAP-02 circuit beat. It uses the measured gate count to quote fabrication materials. Test1 #421 is the reproducible example, with 100 NAND gates.

The mainnet app lets Test1 holders soft-register and publish MPW rental terms on X Layer while retaining custody of their NFT. The Registry uses a neutral registration score. The wallet-free sandbox reads the same public Test1 data for circuit verification and uses local state for fabrication, material recovery, synthetic design audits, Pareto comparisons, and shared fabrication slots. SIL issuance and on-chain fabrication settlement are pending full protocol deployment.

## Users and distribution

- **TapeCode collectors** can see what their circuit computes and reuse its gate count in a fabrication quote. Reach them through TapeCode and TapeOut communities with a token-ID walkthrough.
- **Open-silicon designers and educators** can demonstrate how gate count changes fabrication inputs, compare candidate designs and teach basic logic verification. Reach them with a zero-wallet workshop and shareable sample circuit IDs.
- **TapeOut builders** can reuse the byte-verified netlist reader to connect circuits to their own design tools. Reach them through the TapeOut developer community with the source code and the #421 verification example.

Teams can rerun the same input patterns and update the materials estimate whenever a netlist changes. Proposed revenue comes from licenses to reuse verified blueprints and paid workspaces for coordinating shared fabrication slots. The sandbox is free to try.

## Links and onchain data

| Field | Value |
| --- | --- |
| Event | [X Layer TapeOut Accelerate](https://web3.okx.com/xlayer/build-x-series) |
| Submission form | [Official Google Form](https://docs.google.com/forms/d/1XvJyYRK-afryFsKChhbLncqYOs0obusO7gaXoZe2zrM/viewform?edit_requested=true) |
| Provisional cutoff | 2026-12-07 23:59 UTC · 2026-12-08 07:59 UTC+8 |
| Website | [Mainnet preactivation](https://siliconzero.xyz/) |
| Judge demo | [Wallet-free sandbox](https://siliconzero.xyz/?demo=1) |
| Demo video | [1080p, 2:43](https://siliconzero.xyz/SiliconZero-Demo-1080p.mp4) |
| GitHub | [SiliconZeroX/siliconzero](https://github.com/SiliconZeroX/siliconzero) |
| TCT1MotherboardRegistry | [Verified source for `0x21f89cF1622a10E4795D689E81109B558118c09B`](https://www.oklink.com/x-layer/evm/address/0x21f89cF1622a10E4795D689E81109B558118c09B/contract) · X Layer `196` · Block `77843145` |
| PreLaunchNetlistScore | [Verified source for `0x42Af8fa79C199AC2F641d60FbA0D020b7bcDc214`](https://www.oklink.com/x-layer/evm/address/0x42Af8fa79C199AC2F641d60FbA0D020b7bcDc214/contract) · X Layer `196` · Block `77843135` |
| TapeCode-Test1 | [`0x0e91460d6823c711643e650a9a4c0cc21de41614`](https://www.oklink.com/x-layer/evm/address/0x0e91460d6823c711643e650a9a4c0cc21de41614) |
| Judge example | [Test1 #421 netlist viewer](https://nft.taperelay.com/tct1/view/#421) |
| Evaluation semantics | [TapeOut TAP-02](https://github.com/TapeOutProtocol/TAPs/blob/main/TAPs/TAP-02.md) |
| Related upstream proposals | [Netlist-bound NFTs #67](https://github.com/TapeOutProtocol/TAPs/pull/67) and [Design credits #75](https://github.com/TapeOutProtocol/TAPs/pull/75) |
| Whitepaper | [Chinese v1.2](https://siliconzero.xyz/SiliconZero-Whitepaper-v1.2-ZH.pdf) · [English v1.2](https://siliconzero.xyz/SiliconZero-Whitepaper-v1.2-EN.pdf) |
| EDA Bounties | [Registered verifier tracks](https://siliconzero.xyz/#eda) · [Wallet-free sandbox](https://siliconzero.xyz/?demo=1#eda) · [Developer examples](../examples/) |

## Demo run of show · 2 minutes 43 seconds

| Time | Screen | English narration |
| --- | --- | --- |
| 0:00–0:12 | Opening | SiliconZero introduces TapeCode circuits as verifiable inputs for chip fabrication estimates. |
| 0:12–0:40 | Test1 #421 | Mainnet ownership and metadata reads lead to a live SHA-256 netlist check, 100 NAND gates and logic depth 10. |
| 0:40–1:08 | GDSII optical microscope | The judge sandbox visualizes the verified circuit data in open and infrared modes with metal layer controls. |
| 1:08–1:50 | Litho Fab | The sandbox completes 25nm and 7nm fabrication, then charges the 7nm chip's Metal Shield. |
| 1:50–2:15 | IRIS Audit and PQC Swarm | The demo shows the shielded audit quote, submits a synthetic probe and toggles the quantum crisis on the Pareto frontier. |
| 2:15–2:33 | Verified contracts and whitepapers | Both mainnet addresses and their OKLink verification appear alongside the planned SIL economics. |
| 2:33–2:43 | Closing | The public site and wallet-free judge sandbox are shown. |

## 可直接填写的中文简介

零硅协议 SiliconZero 面向 TapeCode 持有人、开源电路设计者和教育团队，让链上电路可以被验证、模拟和复用。以 Test1 #421 为例，工作台从 X Layer 读取 NFT 所有权和元数据 URI，校验 TapeRelay 网表的 SHA-256，执行一个 TAP-02 电路节拍，再把测得的 100 个 NAND 门导入光刻用料与成本估算。Test1 持有人可在 X Layer 主网完成软登记并发布 MPW 外租条款，NFT 保留在持有人钱包中。免钱包沙盒用本地模拟状态展示流片、材料回收、IRIS 审计和 PQC 设计比较。项目计划通过 TapeOut 技术社区和可分享的电路演示触达用户，让团队每次更新设计后都能重新核验和估价。拟通过蓝图授权和协作流片工作台收费。SIL 发行和全套链上流片结算待部署。
