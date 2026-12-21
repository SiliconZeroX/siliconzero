# X Layer 主网费用与适配器确认单

核心部署预演复用已有 Test1 Registry 和五个已部署的阶段 1 合约。预演中创世时间为 `0`，释放纪元和流通释放均为 `0`。主网合约费率由部署脚本固定。DEX 起池预算和执行限制是单独的运营提案。

[可扩展合约候选方案](EXTENSIBILITY.md) 只允许在规定范围内调整后续订单的 SIL 价格。下表的外部费率不受该接口影响。预演未设置 `EXTENSION_GOVERNANCE` 时使用部署地址占位。正式发布前必须另行核对独立多签并用真实地址重跑预演。

## 固定制程与主网费率

v1.2 固定开放 180nm、130nm、55nm 和 25nm。7nm 和 2nm 始终使用黑盒许可及 IRIS 审计规则。

| 项目 | 主网脚本固定费率 | 合约输入（各资产最小单位） |
| --- | ---: | --- |
| 创世起始材料包 | **0.02 OKB 或 0.233 BEM** | `20_000_000_000_000_000` wei 或 `23_300_000` BEM 单位 |
| 7nm 黑盒工艺授权 | **0.04 OKB 或 0.466 BEM** | `40_000_000_000_000_000` wei 或 `46_600_000` BEM 单位 |
| 2nm 黑盒工艺授权 | **0.08 OKB 或 0.932 BEM** | `80_000_000_000_000_000` wei 或 `93_200_000` BEM 单位 |

## 建池预算与执行提案

| 项目 | 提案 | 计算基准 |
| --- | --- | --- |
| SIL/WOKB 初始池 | **20,000 SIL + 2 OKB** | 对应起始比价 `0.0001 OKB / SIL`。 |
| SIL/BEM 初始池 | **20,000 SIL + 23.3 BEM** | 对应起始比价 `0.001165 BEM / SIL`。 |
| 建池与后续回购执行限制 | **最小到账为刷新报价的 99%，期限 5 分钟。单次回购输入不超过对应外部资产储备的 0.5%** | 调用时设置 `minLp`、`minSilOut` 和 `deadline`。单笔大小是操作规则。 |

X Layer 区块 `78050238` 的 Uniswap V3 池 `0x2ccf8aa17f5df9fb5d51c9de12135a913ff29f7a` 确认以 BEM 和 WOKB 为两端。由池子的 `observe([3600,0])` 算得 1 小时几何均价约 `0.0858765 OKB/BEM`，即 `1 OKB ≈ 11.645 BEM`。OKX OKB/USDT 公开行情在 2026-12-09 20:33:54 UTC+8 为 81.24，按此计算外部资产预算约 **325 USDT**，另需 **40,000 枚已释放 SIL**。这些是起池输入和参考市值，SIL 尚无主网市场价格。正式建池前按当时链上时价与储备刷新。[BEM/WOKB 池](https://www.oklink.com/x-layer/address/0x2ccf8aa17f5df9fb5d51c9de12135a913ff29f7a) · [OKX 公开报价](https://www.okx.com/api/v5/market/ticker?instId=OKB-USDT)

若按提案执行，两种币各售出 100 份起始材料包即可提供相应的创世专款。SIL 配对额由日后已释放份额的持有人自愿提供。资金不足时保留专款待结算，LP 份额在成功建池后永久锁定。

## 已核验的 BEM 资格来源

部署脚本使用 TapeSwarm 质押代理 `0x255d987a9FDE29dE6Cd8517ea5877AB0Eb253776`，当前实现 `0x99417daa64864ee17e4fb3c7ffb2778724fe6444`，代币为 X Layer BEM `0x60e62efa9405d6873c5deabd4e6cc91c25363952`（8 位小数）。只读适配器 `TapeSwarmBemEligibility` 认定 `slots(account) > 0` 的活跃仓位，排除解押等待余额。上游调用失败或返回不一致时使用原价。优惠为 IRIS Pack 和 Probe 材料报价的 **20%**。[TapeSwarm 部署回执](https://www.oklink.com/x-layer/tx/0x9f794bf329ea7d858efdc706b83edad43af185e54e7326e6491d3dbb9b5d60a8)

快照区块 `78050230` 的活跃槽位、待解押和 BEM 余额均为 0，当前每槽位需要 100 BEM，开通费 0.1 OKB，退出等待 7 天并收取 1% 费用。第三方代理由其多签控制升级，同 ABI 的语义变化需要复核。SiliconZero 的资格合约不托管资产，也不调用 TapeSwarm 的质押或提款。[TapeSwarm 说明](https://x.com/Blonskr/status/2127237934940135785)

## 主网 Quicknet 随机源

主网核心脚本复用 `DrandQuicknetEntropy` `0x192BD07159f7EaDf83B49dAae23285d50b67a6e0`。每笔请求固定未来 Quicknet 轮次。公开签名通过验签后固定锚区块，任何地址均可在窗口内保存其哈希。流片、黑盒审计种子和探针从这两个输入独立派生。[Quicknet 验收与阶段 1 回执](SiliconZero-Quicknet-Deployment-Review.md) · [适配器部署回执](https://www.oklink.com/x-layer/tx/0xa9024a2d359385634348f64709e78f1f284da66faebdef9368dc1dc144861e91)

主网当前适配器已有代码，OKLink 源码验证待确认，`fab` 与 `arena` 均未绑定。Orochi Orand V3 保留为可选适配器。其 receiver 启用仍依赖 Orochi 签发的专用 epoch 0 签名及证明。[Orand 主网部署](https://docs.orochi.network/Orand/mainnet/)

## Step 1 主网核心合约只读预演

在 `contracts/` 目录执行。`xlayer196` 配置以 Cancun 构建匹配阶段 1 已部署的合约，并用 Prague 执行 X Layer 分叉。部署钱包使用现有 Registry 管理员的公开地址。预演只需要该地址。

```powershell
$env:FOUNDRY_PROFILE = 'xlayer196'
$env:FOUNDRY_DYNAMIC_TEST_LINKING = 'false'
$env:FOUNDRY_CACHE_PATH = 'cache/xlayer196-plan'
$env:DEPLOYER_ADDRESS = '0xB83e1B50D38e1eB310e32e382a735371fF48b8aA'
$env:ALLOW_MAINNET_DEPLOY = 'true'
$env:ALLOW_CORE_V12_BROADCAST = 'false'
$env:ALLOW_QUICKNET_BIND = 'false'
forge script script/DeployXLayer.s.sol:DeployXLayer --rpc-url xlayer_mainnet --sender $env:DEPLOYER_ADDRESS -vvv
```

脚本复用既有 Registry、TapeCode-Test1、中立评分器与五个阶段 1 合约，并读取两条已注册赛道。候选交易在分叉内创建并连接核心合约、独立 EDA 悬赏市场和 Uniswap V2 POL 执行器。Quicknet 在分叉中连接候选工厂和 IRIS。Registry 的 Arena、矿池与两个分红池保持未绑定，候选 Genesis 的时间为 `0`、锁为 `false`、释放纪元为 `0`。`setArena`、`setRewardPools` 与 `ActivateGenesis.s.sol` 属于后续各自独立的步骤。[已部署合约地址](../README.md#x-layer-mainnet-chain-id-196-deployments)

**2026-12-21 可扩展核心候选预演。** 固定 X Layer 196 区块 `79,043,540`。10 笔顶层部署、9 笔装配，另有 5 个内部创建（SIL、主板索引、经济策略、工艺代际、玩法目录）。独立复核确认写入 Registry 和激活创世各 0 笔。总估算 `43,752,336 gas`，按 `0.040000001 gwei` 折合约 `0.0017500935 OKB`。治理使用预演占位地址，本清单不可签署。真实多签、报价和区块变化后须重新预演。详见[回归说明](EXTENSIBILITY.md)。

**2026-12-18 Test1 V2 本地预演。** 在主网区块 `78,804,239` 的隔离分叉生成 19 笔候选交易，含 10 笔顶层部署与 9 笔装配。Genesis 在内部创建 SIL 和规则索引。Registry 写入、创世激活和广播均为 0 笔。按本次 `0.040000001 gwei` 费率上限与 `38,751,073 gas` 估算约为 `0.001550042958751073 OKB`。不含以后单独审批的 Registry 设置、失效同步、导入与公示。以上数值只适用于本次编译产物和分叉。重新评审使用[主板规则](TEST1_BOARD_RULES.md)与[运维复核](../ops/README.md)。

**2026-12-10 预演结果。** X Layer 主网区块 `78,146,563` 上通过，生成 19 笔候选交易（10 笔 `CREATE`、9 笔配置调用），其中 Registry 接线与创世激活均为 0 笔，广播回执为 0。总计估算 `30,353,698 gas`，按 `0.040000001 gwei` 为 `0.001214147950353698 OKB`。EDA 悬赏的两条赛道均通过 `trackSupported` 检查，PoAD/IP 两条赛道均已配置参考区间。Quicknet 的流片与 IRIS 绑定发生在分叉内，模拟 Genesis 保持 `genesisStartTime=0`、`genesisLocked=false`、释放纪元 `0`。

## 2026-12-09 历史预演记录

下列数据来自固定制程红线调整前的版本。下一次签名前按当前代码和账户状态重新模拟、核对交易与计算费用。

| 检查 | 实测 |
| --- | --- |
| X Layer 主网 RPC 部署脚本 | 区块 `78050238` 上预演成功，共 23 笔未签名交易。预计 28,385,791 gas，按 0.040000001 gwei 约为 **0.00113543 OKB**。该区块部署账户余额约 0.00997388 OKB。 |
| 预演创世状态 | 复用已部署 Registry， `genesisStartTime=0`、`genesisLocked=false`。Orand 通道待启用。 |
| 完整分叉演练 | 区块 `78050238` 通过。用分叉里的链上现有 BEM 模拟开通真实 TapeSwarm 槽位，IRIS Pack 与 Probe 报价均降至 80%。发起解押后取消折扣并显示 7 天冷却。复核已释放纪元为 0、全部 SIL 留在创世金库。 |
| 当时主网回读 | 在区块 `78051310`，部署账户 nonce 为 `2`，Registry 的 Arena、挖矿池及两个分红池均未绑定。 |
| 合约回归 | 73 个本地用例通过，另有 1 个 X Layer 分叉用例通过。已部署 Registry 的字节码校验使用原 Paris 编译目标，实际主网分叉使用 Cancun 执行外部合约。 |
| 前端 | 42 项测试和静态生产构建通过。 |

脚本打印的 `CANDIDATE_` 字段均为模拟核心地址。Step 1 保留现有预激活配置，仅在完整接线和链上回执核验后启用其余模块。参见[候选清单、分阶段复核与 Quicknet 监控](../ops/README.md)。
