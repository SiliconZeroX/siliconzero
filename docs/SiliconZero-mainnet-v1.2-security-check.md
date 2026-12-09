# SiliconZero v1.2 安全自检报告

本页记录 v1.2 首轮审阅快照。后续难度和随机源实测见 [IRIS 难度与 X Layer 随机源验收](SiliconZero-IRIS-XLayer-randomness-review.md)。

**状态：待终审。** 本轮操作为本地验证、X Layer 只读查询和分叉演练。主网仍使用已部署的 Test1 集合与预激活 Registry。模拟部署的 `genesisStartTime=0`、`genesisLocked=false`，SIL 释放纪元为 0。[主网 Registry](https://www.oklink.com/x-layer/evm/address/0x21f89cf1622a10e4795d689e81109b558118c09b)

## IRIS 公开审计

- 删除 `enqueueFixture`、预设原文和出题运维角色。黑盒工单固定未来 Orand epoch。完整 ECVRF 证明通过认证后，适配器取得认证区块 `+2` 的固定区块哈希，将它和 ECVRF 输出按链、合约、工单与 epoch 域分离后写入 `trojanSeed`。任何地址可在区块哈希仍可查询时保存唯一锚点。成功工单需要种子才可结算，认证结果已判失败的工单可立即结算。应在 24 小时订单期限内结算或保存锚点，区块哈希可查询窗口为 256 个区块。
- 猎手先提交绑定链、Arena、芯片、钱包、见证和盐的承诺，最早在下一个区块揭示。链上按 `keccak256(abi.encode(chainId, arena, chipId, trojanSeed, hunter, witness)) < auditDifficulty(node)` 核验。7nm 门槛为 `2^240`，2nm 为 `2^238`，均匀哈希下平均需约 65,536 和 262,144 次尝试。护盾使付费审计包和费用各翻倍，符合条件的 Test1 每日免费票保持原规则。
- 已消除持有预置答案的角色权限。公开种子发布后，任意钱包可搜索自己的有效见证。现有一小时审计窗口内，首个有效承诺可暂时占用目标。正式开放前应把抢先承诺、罚没的经济性与这个锁定窗口一并评估。这一机制验证链上游戏哈希条件。实际电路功能等价性由独立 EDA 赛道核验。排序器对其候选区块的提前可见性、审查能力和可能的合谋仍是边界，Orand 也可能延迟或停止提供证明。

## EDA 悬赏与 AES S-Box

- `EDABountyMarket` 仅依赖审阅过的 `TrackParetoVerifier` 和 `POLBuybackVault`，无管理员提款入口。在市场构造时固定 Mul4×6 与 AES S-Box 的精确运行时哈希，并在发榜和揭示时核实已注册赛道。代理或其他字节码无法冒充这两条赛道。已有轨道一次性注册，加入新悬赏赛道需要复核并部署支持该赛道的市场。
- 赞助人托管原生 OKB 或金库的 BEM。解题者按链、市场、悬赏、钱包、网表哈希和盐值做承诺，后一块才可揭示。首个验证合格且满足门数、深度和面积代理上限的网表立即结算。协议费按最小单位向下取整为 15%，解题者获余款约 85%。事件记录完整获胜网表、结构哈希和指标，供公众复算。网表的使用许可需由权利人明确授予。
- 到期未解时，只有赞助人可提取原资产的 100%，并可指定兼容智能账户的退款地址。解题者也可指定奖金接收地址。托管状态在转账前更新，Native 转账失败会回滚，BEM 使用 SafeERC20 并核对到账。15% 抽成进入金库常规收入；创世包专款的隔离规则保持。金库后续才按既有 50% 回购销毁、30% 永久 POL、20% TCT1 分红执行，并受创世开启条件及 TWAP 保护约束。
- `PoD-AES-SBox` 使用 TAPNET/1 NAND 图，按拓扑一次遍历。每个 `uint256` 有 256 个并行输入通道，逐一匹配 NIST AES S-Box 的八条真值向量。另用有限域乘法逆元和仿射变换独立复算了全部 256 条常量。参考网表为 416 NAND、深度 81、面积代理 1,664。本地完整验证实测约 350,158 gas。面积代理按每个 NAND 计 4 单位，适合比较逻辑网表，不直接计量物理布线面积、时延或功耗。[NIST FIPS 197](https://csrc.nist.gov/pubs/fips/197/final)

## Orochi Orand V3 接入核验

| 网络 | 只读实测 | 接入结论 |
| --- | --- | --- |
| X Layer 主网 196 | 官方代理 `0x6254c96c3d96653FCD4A7133Ff138F97656522B7` 在区块 `78,055,964` 有 1,159 字节代码。返回 ECVRF 验证器 `0x16767A5F13d1c9133DC6ea73085a9eE7F6Cd5cAE`、Orocle `0x5CB715DDB32D0FAcD9C5B9e3a10f2FfCEBa93285`、签名者 `0x0263A91767a3DCdFEB896ef26Db671104e0f3708`。 | 已确认链上入口存在，新的接收者仍需 Orand 的专用 epoch 0 签名和 ECVRF 证明。[Orochi 主网部署](https://docs.orochi.network/Orand/mainnet/) |
| X Layer 测试网 1952 | 官方列表地址 `0x50C72F5bea0757c8052daa6402568d4bbf2336Fb` 在主、备用官方 RPC 上均返回 `eth_getCode=0x`。交叉核对区块 `48,366,166`。 | 当前无法使用该地址接入。需 Orochi 提供 1952 上有效的代理、验证器、Oracle 及对应证明服务。[Orochi 测试网部署](https://docs.orochi.network/Orand/testnet/) · [OKX RPC 文档](https://web3.okx.com/zh-hant/onchainos/dev-docs/xlayer/developer/rpc-endpoints/rpc-endpoints) |

Provider 源码对 epoch 0 检查授权签名者、接收者、轮次、证明摘要和 ECVRF 证明。本适配器还要求 `proof.alpha == streamSeed()`，所以接收者需拿到针对该链和适配器地址签发的种子证明。后续标准 `publish` 可由有完整证明的人提交，本适配器再逐轮复验。主网 Oracle `request(0,0x)` 以任意测试地址做普通 `eth_call` 返回 `true`，该调用路径未体现通用的链上发起地址白名单。实际代馈送、订阅费用、接收者专用 seed 与后台服务准入均依 Orochi 的服务配置，公开文档无法确认其会为该实例自动开通。[Orand V3 Provider 源码](https://github.com/orochi-network/smart-contracts/blob/main/contracts/orand-v3/OrandProviderV3.sol) · [Orochi 提交模式](https://docs.orochi.network/Orand/introduction/)

## 预演与字节码

- `forge test -vvv --threads 1` 的 Paris 本地套件 116 项通过、0 失败，含 6 项 fuzz，各 256 组。唯一只在外部分叉执行的用例在 Cancun 分叉单独通过。两种环境合计 117 项通过。
- X Layer 196 分叉固定在 `78,053,343`。复用主网 Registry，验证 Test1 `#1884` 的登记和 MPW 状态、创世前 0 SIL 释放、真实 TapeSwarm 资格读取，以及 OKB Mul4×6 和真实 BEM AES 悬赏分别结算至解题钱包与金库。模拟创世包专款余额仍为 0。真实 Orand 证明服务未启用，随机性状态机由本地受控证明测试覆盖。
- 只读部署预演包含 28 笔交易，其中 15 笔创建和 13 笔调用。估算 `36,274,939 gas`，预演价 `0.040000001 gwei` 约 `0.00145100 OKB`。回读区块 `78,056,617` 时部署账户 nonce 为 `2`，现网 Registry 四项接线仍为空。
- 生产合约 Cancun 运行时均小于 24,576 字节。最大为 `LithoFabEngine` 15,846 字节，`EDABountyMarket` 5,971 字节，`TapAesSboxVerifier` 2,514 字节。各创建字节码也低于 49,152 字节。部署脚本与测试工装仅用于本地执行。
- 前端同步公开种子、难度和见证核验，类型检查、42 项测试及静态构建通过。

## 复现环境

审阅包收录 24 份 Solidity 源码、20 份测试和测试工装、5 份部署脚本及 Foundry 配置。源码测试使用 Solidity `0.8.24` 与 Paris 编译目标，主网分叉使用 Cancun 执行。解包后从 `contracts/` 目录使用仓库固定依赖。

```sh
forge install --no-git OpenZeppelin/openzeppelin-contracts@v5.0.2 foundry-rs/forge-std@v1.9.6
forge test -vvv --threads 1
forge test -vvv --threads 1 --evm-version cancun --fork-url xlayer_mainnet --fork-block-number 78053343 --match-contract '^XLayerPreLaunchRehearsalTest$'
```
