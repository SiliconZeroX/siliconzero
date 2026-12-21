# AI agents and developer examples · AI Agent 与开发者示例

Use Node.js 22.18 or later. From the repository root, run the following commands.

使用 Node.js 22.18 或以上版本。在仓库根目录执行以下命令。

```sh
cd examples
npm ci
npm test
```

The tools only read public data and generate unsigned calldata. Stage 1 verification infrastructure is live on X Layer (196). The fabrication and bounty markets are planned for a later release. For transaction rehearsals, use your own local fork or test deployment.

脚本仅读取公开数据并生成未签名 calldata。X Layer 主网（196）已上线第一阶段验证基础设施，流片与悬赏市场待后续发布。交易演练请使用自己的本地分叉或测试部署。

### EDA lab and agents · 电路实验室与智能体

Run these examples in `examples/` with Node 24. For batch runs, import `score`, `optimize` and `verify` from [eda-sdk.mjs](eda-sdk.mjs). Both local functions accept a track name and binary `Uint8Array`. The SDK shares the layout estimator with the frontend and evaluates both truth tables independently. Keep the repository structure intact.

在 `examples/` 目录使用 Node 24。批量计算可从 [eda-sdk.mjs](eda-sdk.mjs) 导入 `score` 和 `optimize`，传入赛道名称及二进制 `Uint8Array`。SDK 与前端共用布线估算函数，独立核验两条赛道的真值表，使用时保留仓库目录结构。

```sh
node eda-lab.mjs score --track PoD-Mul4x6 --netlist fixtures/mul4x6.tapnet
node eda-lab.mjs synthesize --out balanced.tapnet
node eda-lab.mjs optimize --track PoD-AES-SBox --netlist fixtures/aes-sbox.tapnet --out optimized.tapnet
```

Only `verify` and the explicit `score --verify-rpc URL` option send the design to a remote RPC. Compare structural hash, gate count, depth and area with the registered verifier at one X Layer block. Never upload a private or unrevealed solution. See [Challenge 001](../challenges/README.md) for the public entry format and ranking rules.

实验室仅在调用 `verify` 或明确传入 `score --verify-rpc URL` 时将网表发送给远程 RPC，按同一区块对比已注册验证器的结构哈希、门数、深度和面积分。私有电路及未揭示的解答请留在本机。投稿和排名规则见[挑战 001](../challenges/README.md)。

### 1. drand Quicknet public proof · 公共信标凭证

```sh
node fetch-drand-quicknet.mjs --round 34674386
```

Replace the example round with the one selected by your job. The script fetches the signature from a public Quicknet relay and encodes `proveRound(signature, roundNumber)` and `pinRoundAnchor(roundNumber)`. After the proof succeeds, read `anchorBlock(round)` and pin the hash in one of the next 256 blocks. The adapter performs BLS verification on-chain.

把示例轮次换成工单预先选定的轮次。脚本从公开 Quicknet 节点拉取签名，并编码 `proveRound(signature, roundNumber)` 与 `pinRoundAnchor(roundNumber)`。凭证上链后读取 `anchorBlock(round)`，在该区块之后的 256 个区块内保存区块哈希。适配器在链上执行 BLS 验签。[drand 公共 API 文档](https://docs.drand.love/developer/API-v2/drand-http-api/)

#### G01 mainnet jobs · 先锋季工单

```sh
node quicknet-job.mjs --self-test
node quicknet-job.mjs --job 1
```

Replace `1` with the chip ID from the factory receipt. Optional flags are `--rpc <HTTPS or local URL>` and `--relay <Quicknet base URL>`. Only chain 196 and the existing Quicknet adapter are accepted. The tool reads the adapter's own factory and arena bindings, checks the job at one block, then simulates the next actionable call with `eth_call`. It never signs, broadcasts, monitors continuously or guarantees inclusion. No candidate call is printed while the job is waiting or unbound. Re-run after every confirmation, including when another participant acts first.

For continuous monitoring and the pre-launch read-only BLS check, see [operations](../ops/README.md).

主备监控与未绑定时的 BLS 验签见[运维手册](../ops/README.md)。把 `1` 换成工厂回执中的芯片编号。工具只读 X Layer 196，自动查找已部署的 Quicknet 适配器所绑定的工厂与竞技场。可用 `--rpc` 和 `--relay` 指定节点。它在同一区块核对工单，只有当前可操作且模拟通过时才打印一笔 `unsigned` 未签名调用。等待或未绑定时无交易数据。工具不会代签、广播或持续轮询。每笔上链后重新运行，其他参与者先推进时也要刷新。

| Step | Action · 操作 |
|---|---|
| `await-bindings` | Factory or arena missing. Stop. 工厂或竞技场尚未接入，不能据此推断存在工单。 |
| `wait-round` → `proveRound` | First Quicknet round at least 60 seconds after ordering. 对应轮次一经发布，任何人均可提交公开签名。以适配器的 BLS 验签为准。 |
| `wait-anchor` → `pinRoundAnchor` | The target is the proof block + 2. Pin in blocks target + 1 through target + 256 and strictly before the job deadline. 证明交易入块后尽快保存锚点。锚定交易必须在目标块之后 256 块内且早于下单后 24 小时入块。错过无法重选。 |
| `wait-production` → `resolveFabrication` | Anyone may resolve at `readyAt`. 生产期满后任何人均可推进成功或失败结算。已校准开源片跳过信标。 |
| `wait-refund` → `cancelUnfulfilled` | An unfulfilled mounted job can be cleared at maturity. 缺失有效随机结果时等到生产期满再取消，款项和材料归原下单人。 |
| `unknown-job` / `already-closed` | Check the chip ID or final receipt. 请核对编号或最终回执，无需重复提交。 |

**7 nm and 2 nm jobs still have the same 24-hour entropy deadline.** Their 48/72-hour production cycles do not extend it. 同轮次的证明与锚点可共用，各工单仍逐笔判断时间。黑盒生产需 48 或 72 小时，切勿等到完工才提交随机数。

### 2. IRIS challenge · 公开故障向量挑战

This quick offline reproduction uses a published 7 nm fork fixture and searches a one-candidate range. For a test deployment, set the arena, hunter and chip ID explicitly. Replace `--seed` and `--node` with `--rpc <HTTPS-or-local-RPC>` to read the selected chip. Omit `--start` and `--limit` for a search of up to 20 million candidates starting at zero. The 7 nm and 2 nm thresholds are `2^232` and `2^230`, respectively.

下方离线演练来自已公开的 7 nm 分叉样本，只搜索一个候选值。使用测试部署时，明确指定竞技场、猎手和芯片编号。用 `--rpc <HTTPS-or-local-RPC>` 替换 `--seed` 和 `--node` 即可读取所选芯片。省略 `--start` 与 `--limit` 时从零开始搜索至多 2,000 万个候选值。7 nm 和 2 nm 阈值分别为 `2^232`、`2^230`。

```sh
node iris-witness-solver.mjs prepare --chain-id 1952 --arena 0x71831BCc21525a65fe3F4D947566A7a11771b323 --chip 1 --hunter 0x0000000000000000000000000000000000b01952 --seed 0x795703374f108d4cc9c72944db9275358d9dcc8e45de662ecdf09791165ea172 --node 7 --start 7977509 --limit 1 --out iris.private.json
node iris-witness-solver.mjs reveal --in iris.private.json --commit-block 100 --current-block 101
```

For a test transaction, wait for the commitment receipt, then use the real commit and current block heights and reveal within the one-hour window. The same hunter must reveal. The example uses a paid audit. `--free-ticket-test1 ID` selects an eligible free ticket in your test deployment. Read the live fee and shield state separately if submitting through a wallet.

进行实链测试时，请等待承诺回执，使用真实承诺区块和当前区块，在一小时窗口内由同一猎手揭示。示例使用付费审计，`--free-ticket-test1 ID` 可在测试部署中使用符合条件的免费券。如果通过钱包提交，请另行核对实时费用和护盾状态。

### 3. EDA bounty commitment · 网表悬赏承诺

For a funded test deployment, replace the sample addresses, bounty ID and chain ID. The binary `tapnet/1` file must match the selected track. `--verify-rpc <X Layer mainnet RPC>` also performs a read-only call to the published verifier and prints the measured gate count, depth and area. Without the option, the example checks the file format. The bounty itself must still be open and the verifier results must meet its limits.

如需在有测试资金的部署上使用，请替换示例地址、悬赏编号和链 ID。`tapnet/1` 二进制文件须与所选赛道匹配。可加 `--verify-rpc <X Layer 主网 RPC>` 只读调用已上线验证器，并查看门数、深度、面积。省略该参数时只校验文件格式。悬赏须处于开放状态，且网表须满足悬赏的指标上限。

```sh
node eda-bounty-submitter.mjs prepare --chain-id 1952 --market 0x0000000000000000000000000000000000000001 --bounty 7 --solver 0x0000000000000000000000000000000000000002 --track PoD-AES-SBox --netlist fixtures/aes-sbox.tapnet --out bounty.private.json
node eda-bounty-submitter.mjs reveal --in bounty.private.json --commit-block 100 --current-block 101
```

Use `--track PoD-Mul4x6 --netlist fixtures/mul4x6.tapnet` to try the multiplier. Both samples come from the sandbox's reference generators based on the Foundry fixtures.

用 `--track PoD-Mul4x6 --netlist fixtures/mul4x6.tapnet` 可体验乘法器赛道。两个样本由基于 Foundry 测试网表的沙盒参考生成器生成。

Both prepare commands write a freshly salted preimage to the local `*.private.json` file. Keep it private until reveal. Follow actual receipt block heights in a test deployment and use the same sender for both calls. The example height pair `100 / 101` is for offline calldata generation.

两组准备命令都会生成随机 salt，并将揭示原像保存到本地的 `*.private.json` 文件。揭示前请妥善保管。测试交易以实际回执区块高度为准，提交与揭示须用同一发送地址。示例区块 `100 / 101` 用于离线生成 calldata。
