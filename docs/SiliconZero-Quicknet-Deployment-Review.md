# SiliconZero Quicknet 与分阶段部署验收

## Quicknet 验签与区块锚

请求时固定至少 60 秒后的 Quicknet 轮次。任何地址可向 `proveRound` 提交该轮公开签名。合约用固定 Quicknet 公钥验签，验签后固定认证区块 `+2`。目标区块生成后，任何地址可在其后 256 个区块内调用 `pinRoundAnchor`。及时保存锚点后，结果超过 24 小时仍可结算。到期缺少有效锚点时可按原有流程退款。流片良率、IRIS 种子和探针各自独立派生。[Quicknet 文档](https://docs.drand.love/developer/) · [第 34,674,386 轮公开签名](https://api.drand.sh/52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971/public/34674386) · [EIP-2537](https://eips.ethereum.org/EIPS/eip-2537)

签名与区块锚提交无白名单和项目专属喂价。结算仍依赖 Quicknet 公布签名、参与者及时上链和 X Layer 排序器纳入交易。排序器能影响区块内容和交易时序，双锚设计仍有排序和延迟风险。Orand 适配器保留为可选项。

官方 RPC 对编译后的适配器进行 `eth_call` 构造模拟。在 196 区块 `78,060,316` 和 1952 区块 `48,370,228`，同一轮真实 BLS 签名均通过，随机值为 `0xc1373cd45b73e41b1fb3be662c1ec4bcf14cd16fdb04299e03255b2be3e96aca`。各自固定未来锚区块 `78,060,318` 和 `48,370,230`。

## 196 分叉验收

固定主网分叉区块 `78,057,560`，3 项通过、0 失败。黑盒用 Quicknet 轮次 `34,674,386` 和主网锚区块 `78,057,488`。探针用轮次 `34,674,407` 和锚区块 `78,057,551`。分叉先读取并验证真实链上哈希，再在本地推进模拟区块时保留对应哈希。验签与保存锚点由两个不同的普通地址执行。

| 分叉动作 | 7nm | 2nm |
| --- | ---: | ---: |
| 流片请求 gas | 305,004 | 191,935 |
| 流片结算 gas | 361,751 | 176,649 |
| 金属护盾 +48h gas | 29,002 | 29,002 |
| 双倍审计提交 gas | 167,055 | 145,184 |
| 审计揭示 gas | 101,751 | 99,345 |
| 罚没本金（测试 SIL） | 27 | 45 |
| 猎手 50% / TCT1 30% / 销毁 20% | 13.5 / 8.1 / 5.4 | 22.5 / 13.5 / 9 |

第三张黑盒按真实随机数走失败分支。本轮记录 `RoundProven`、`RoundAnchorPinned`、`FabricationResolved`、`MetalShieldCharged` 与 `AuditResolved`。单份 IRIS Pack、同块揭示和第三方揭示均被拒绝。黑盒验签 `186,964 gas`、锚定 `26,291 gas`。分叉 gas 为调用级实测，受访问热度影响。

探针覆盖真实随机命中、未命中、已有随机结果却不揭示的费用没收，以及签名已验证但锚定超时后的原额退款。命中启用 24 小时状态，约 `149,223 gas`。未及时锚定在 24 小时当下退款，约 `33,711 gas`，材料可随后领取。分叉先验证 Pre-Launch 下探针被拒绝，再用本地测试余额和两个临时创世读取桩执行探针内部逻辑。三项结束均复核 `genesisStartTime=0`、`genesisLocked=false`、释放纪元 `0`。

```powershell
$env:FOUNDRY_HARDFORK = 'prague'
forge test --evm-version cancun --fork-url xlayer_mainnet --fork-block-number 78057560 --match-contract XLayer196QuicknetRehearsalTest --threads 1 -vvvv
```

## 196 阶段 1 主网回执

通过两条官方 RPC 核对了部署钱包的 nonce `2–8`。7 笔回执均为成功，创建地址和 calldata 与签署前预演一致。实际网络手续费合计 `0.00008078880403944 OKB`。

| 操作 | 区块 | OKLink 回执 |
| --- | ---: | --- |
| 部署 `TapMul4x6Verifier` | 78,062,012 | [交易](https://www.oklink.com/x-layer/tx/0xf1c28f0432fcc33eb304ac3a3d5178c89a3caa2e9ed877bf3d13eee2762eaa48) |
| 部署 `TapAesSboxVerifier` | 78,062,019 | [交易](https://www.oklink.com/x-layer/tx/0x2965c65aa4ae84de97cf61d39df299778cfcc55280103743d072513200d93287) |
| 部署 `TrackParetoVerifier` | 78,062,025 | [交易](https://www.oklink.com/x-layer/tx/0x26112932438ee01391ea98caad300e360b9f7c33f4656e0cab4ac33794cfc4a9) |
| 部署 `TapeSwarmBemEligibility` | 78,062,037 | [交易](https://www.oklink.com/x-layer/tx/0xfa59d855e49563ac814a260c3cf998864172fa24e46be274b27542b44fd2df99) |
| 部署 `DrandQuicknetEntropy` | 78,062,045 | [交易](https://www.oklink.com/x-layer/tx/0xa9024a2d359385634348f64709e78f1f284da66faebdef9368dc1dc144861e91) |
| 注册 Mul4×6 赛道 | 78,062,057 | [交易](https://www.oklink.com/x-layer/tx/0x12c5c21e1946550ce8e6816f6833a4c55ab43490f36ee6f66c9e8b38bde2184e) |
| 注册 AES S-Box 赛道 | 78,062,065 | [交易](https://www.oklink.com/x-layer/tx/0x34c03f41efa9ce972bf069ea8cb962a06ee5ba1b3c732708eb21593909583fd1) |

在区块 `78,062,281` 回读确认两条赛道分别指向表中的 Mul4×6 和 AES S-Box 验证器。Registry 的 Arena、矿池和两个分红池仍为空，Quicknet 的 Fab 和 Arena 仍为空。核心挖矿阶段未部署，创世未排程。[合约地址与源码验证状态](../README.md#x-layer-mainnet-chain-id-196-deployments)

## 196 阶段 1 只读预演记录

部署账户 `0xB83e1B50D38e1eB310e32e382a735371fF48b8aA`。在区块 `78,059,635`，余额 `0.009973881118694056 OKB`，nonce `2`。Forge 输出五笔 `CREATE` 和两笔 `configureTrack` 候选交易，回执为零。以 `0.040000001 gwei` 估算总量 `5,259,543 gas`，约 `0.000210381725259543 OKB`。

| 候选部署 | 预演地址 |
| --- | --- |
| TapMul4x6Verifier | `0xC176Dc2cf303AEb7F44e1dD694d48E6aF35355Df` |
| TapAesSboxVerifier | `0xEbd5c1464a4ab6F48c44925112450C01a3fc4249` |
| TrackParetoVerifier | `0x9AF92cc6253DE6FF6FdCd2a8b1050f5dC3E6c8f2` |
| TapeSwarmBemEligibility | `0x522f5CcF6c8D16e840AD064b221972DA56762053` |
| DrandQuicknetEntropy | `0x192BD07159f7EaDf83B49dAae23285d50b67a6e0` |

以上地址由预演 nonce 派生，已与阶段 1 的实际回执逐一匹配。两笔调用只注册乘法与 AES S-Box 验证赛道。

Cancun 构建中，五份阶段 1 运行时字节码分别为 `2,789`、`2,514`、`1,136`、`928` 和 `9,347` 字节，均低于 `24,576` 字节。

从 `contracts/` 目录复现。

```powershell
$env:DEPLOYER_ADDRESS = '0xB83e1B50D38e1eB310e32e382a735371fF48b8aA'
$env:FOUNDRY_HARDFORK = 'prague'
forge script script/DeployMainnetInfra.s.sol:DeployMainnetInfra --rpc-url xlayer_mainnet --sender $env:DEPLOYER_ADDRESS --evm-version cancun --threads 1 -vvv
```

## 1952 全协议只读预演

测试网区块 `48,370,338`，22 笔 `CREATE`、12 笔合约调用全部模拟通过，公网回执为零。按 `0.040000001 gwei` 估算 `51,037,288 gas`，约 `0.002041491571037288` 测试 OKB。预演钱包在 1952 余额为 `0`，后续正式发布需补测试 OKB。

脚本部署独立的测试 Test1、测试 BEM、TapeSwarm 质押托管、WOKB 和 Uniswap V2 Factory/Router02，并校验 V2 npm 工件的创建字节码哈希。装配全套核心模块、生产同构的 Quicknet、两条验证赛道及 EDA 悬赏。新 Registry 只连接测试网合约。创世时间为 `0`、未锁定、释放纪元 `0`。SIL 交易池要等公测开挖后取得 SIL、建立流动性，并满足 TWAP 条件。[Uniswap 工件说明](https://developers.uniswap.org/docs/protocols/v2/guides/getting-started)

测试网费率为入门包 `0.02` 测试 OKB 或 `0.233` 测试 BEM，7nm 为 `0.04` 或 `0.466`，2nm 为 `0.08` 或 `0.932`。IRIS 两档难度为 `1 << 232` 和 `1 << 230`。

从 `contracts/` 目录安装固定版本的 V2 工件，然后复现只读预演。

```powershell
npm install --prefix ./lib/testnet-dex --save-exact --ignore-scripts --no-audit --no-fund '@uniswap/v2-core@1.0.1' '@uniswap/v2-periphery@1.1.0-beta.0'
$env:FOUNDRY_HARDFORK = 'prague'
$env:DEPLOYER_ADDRESS = '0xB83e1B50D38e1eB310e32e382a735371fF48b8aA'
forge script script/DeployXLayerPublicTestnet.s.sol:DeployXLayerPublicTestnet --rpc-url xlayer_testnet --sender $env:DEPLOYER_ADDRESS --evm-version cancun --threads 1 -vvv
```

## 全量回归

默认 `forge test -vvv --threads 1` 在 Paris 下通过 131 项，0 失败，含 6 项各 256 组 fuzz。该环境跳过的 8 项均补跑通过，包括本次 196 分叉 3 项、生产 Quicknet 原生 BLS 边界 1 项，以及原先的 196 预激活分叉、1952 黑盒分叉、1952 Supra 真实 Router 请求和 1952 Quicknet 原生验签。合计 139 项独立用例全部通过。四个 1952 测试资产另通过 4 项隔离冒烟测试。上述测试和预演均为本地执行或只读 RPC 请求。
