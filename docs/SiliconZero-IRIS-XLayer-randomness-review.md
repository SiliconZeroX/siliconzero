# SiliconZero IRIS 难度与 X Layer 随机源验收

后续实现已将 196 的备选方案落入 `DrandQuicknetEntropy`，并在 1952 公测脚本中使用同逻辑适配器。最新记录见 [Quicknet 与分阶段部署验收](SiliconZero-Quicknet-Deployment-Review.md)。

本轮范围为本地合约与测试、公开 RPC 只读验签、X Layer 1952 分叉。196 只读验证了随机源与现网状态。分叉演练的测试信用和真实 SIL 发行相互独立，测试创世时钟固定关闭。

## IRIS 难度实测

在 Intel Core i5-13400F 上，用 EVM Keccak-256 对每个 192 字节 ABI 编码输入进行单进程测试。PyCryptodome 三组结果约为 22.5–22.6 万哈希/秒，Node.js 的 Noble 实现约 8.9–9.4 万哈希/秒。下表使用 Python 约 22.6 万哈希/秒估算。

| 制程 | 旧门槛 | 新门槛 | 期望尝试次数 | 单进程期望耗时 |
| --- | --- | --- | ---: | ---: |
| 7nm | `1 << 240` | `1 << 232` | 16,777,216 | 约 74 秒 |
| 2nm | `1 << 238` | `1 << 230` | 67,108,864 | 约 297 秒 |

两档期望工作量均增加 256 倍。上表为均匀哈希分布的均值，实际每次搜索可快可慢，多核与 GPU 可缩短时间。链 ID、Arena、芯片、种子、钱包和见证仍按原有规则参与哈希。承诺和揭示的签名地址校验、下一块揭示限制、护盾双倍费用及免费票不变。用固定公开测试向量覆盖真实阈值与跨钱包拒绝，避免单元测试运行数千万次 EVM 哈希。

## 1952 与 196 随机源核验

| 服务 | X Layer 测试网 1952 | X Layer 主网 196 |
| --- | --- | --- |
| Orochi Orand V3 | 官方地址 `0x50C72F5bea0757c8052daa6402568d4bbf2336Fb` 在两条官方 RPC 均返回空代码。未找到另一处可核验的 1952 V3 部署。 | 官方 `0x6254c96c3d96653FCD4A7133Ff138F97656522B7` 已部署。epoch 0 需要签名者对该接收合约、轮次和 ECVRF 证明摘要的签名，适配器也检查该实例的 `streamSeed()`。 |
| Supra dVRF V3 | Router `0x7c569Db6da9955001779b99580CC70c557DFD509` 与 Deposit `0xAf5Ed99C6Bc898B6b8009caA86bda27218a80A36` 均有代码。非预登记账户的 `addClientToWhitelist` 只读模拟成功，分叉中用真实合约完成后续登记、充值、请求。 | 官方主网列表未列 X Layer。1952 所列两个地址在 196 均无代码。 |
| API3 QRNG | 官方 QRNG 网络清单未列 1952，核查的 Airnode RRP 地址无代码。 | 通用 Airnode RRP 地址有代码。官方 QRNG 清单未列 196，未核实服务商会履约。 |
| Pyth Entropy | 官方 Entropy 合约清单未列 1952。 | 官方 Entropy 合约清单未列 196。 |
| drand Quicknet | 两条官方 RPC 用 BLS12-381 预编译实测验真公开第 `34,674,386` 轮。选择为完整分叉验收的随机源。 | 两条官方 RPC 对同一轮的只读验签得到相同结果，变更轮次和签名位被拒绝。现网 SiliconZero 没有装配 Quicknet 模块。 |

资料：[Orochi 部署与接入](https://docs.orochi.network/Orand/testnet/) · [Orand V3 创世验证源码](https://github.com/orochi-network/smart-contracts/blob/main/contracts/orand-v3/OrandProviderV3.sol#L121-L163) · [Supra 官方部署表](https://docs.supra.com/dvrf/learn-supra-dvrf/networks) · [Supra V3 自助登记](https://docs.supra.com/dvrf/build-third-party-evm-networks/migration-to-dvrf-3.0) · [API3 QRNG 网络](https://old-docs.api3.org/qrng/reference/chains.html) · [Pyth Entropy 网络](https://docs.pyth.network/entropy/chainlist) · [drand 签名轮次](https://api.drand.sh/52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971/public/34674386)

### 接入与边界

- `SupraFabricationEntropy` 与原 Orand 平行，构造函数仅接受 1952。订阅账户自行登记并注册适配器。1 gwei 上限、200,000 callback gas 的示例配置查询到最低余额 `0.017491827364554638` 测试 OKB。1952 分叉中的 `depositFundClient()` 和实际 Router `generateRequest()` 返回 nonce `158`。该分叉不会收到 Supra 的真实后台回执，授权回调、迟到忽略、重复回调、安全锚点另有单测。只有已公布的 Router 可提交回执，订阅充值和第三方持续运营仍是前提。
- `XLayerQuicknetRegistry` 和 `XLayerTestnetEntropy` 均只允许在 1952 部署。订单先固定距离请求至少 60 秒的未来轮次。验证器用固定 Quicknet 公钥和 EIP-2537 验证签名，任意地址可提交原始签名。认证时间必须在 24 小时期限内。流片、探针和种子分别进行域分离。验证代码沿用 [Randamu 上游参考实现](https://github.com/randa-mu/bls-solidity/tree/11af179a8287d978659aae07adb66aa60f64b8a6)，保留 MIT 许可。
- 196 的工程备选为用已经验过的 Quicknet BLS12-381 公钥，搭配针对 196 的独立部署脚本及固定未来区块。请求时锁定未来 Quicknet 轮次。提交该轮真实签名后锁定认证区块 `+2`，再将认证随机数与该唯一未来区块哈希共同派生黑盒种子。由任意地址在 256 块查询窗口内保存锚点，逾期按既有规则退款。此方案无需服务商给每个项目发放白名单。仍依赖 drand 门限签名可用性、链上区块排序和区块哈希可用性。主网目前只完成底层只读验签，既有 Orand 接线逻辑未改动。[EIP-2537](https://eips.ethereum.org/EIPS/eip-2537)

## 1952 完整分叉演练

固定 X Layer 测试网区块 `48,366,166`。真实 Quicknet 公开第 `34,674,386` 轮在请求时尚未到期，测试先证明提前提交会失败，再在该轮公布时间验签并写入分叉注册表，输出随机值 `0xc1373cd45b73e41b1fb3be662c1ec4bcf14cd16fdb04299e03255b2be3e96aca`。两张芯片都采用小于 100% 的实际良率门槛。第 3 张对照工单 `roll=8,025` 高于 `6,500`，按失败结算且无锁仓。两张带盾成功芯片提交时单份 IRIS Pack 会回滚，双份包与 20 测试信用扣款才通过，随后同块揭示和其他钱包揭示均被拒绝。

| 分叉动作 | 7nm `#1` | 2nm `#2` |
| --- | ---: | ---: |
| `requestFabrication` | 236,887 gas | 258,446 gas |
| 真实随机数 `roll` / 成功阈值 | 495 / 6,500 | 7,283 / 7,500 |
| `resolveFabrication` | 311,387 gas | 176,595 gas |
| `chargeMetalShield` | 28,878 gas | 28,878 gas |
| `commitAudit` | 166,704 gas | 144,821 gas |
| `revealAudit` | 99,562 gas | 98,005 gas |
| 罚没本金 | 27 测试信用 | 45 测试信用 |
| 猎手 50% / TCT1 池 30% / 销毁本金 20% | 13.5 / 8.1 / 5.4 | 22.5 / 13.5 / 9 |

共用的 `proveRound` 为 `186,591 gas`。数据是分叉测试内每次调用的 `gasleft()` 差值，受冷暖访问和同一测试事务影响。事件依次包括 `RoundProven`、`FabricationResolved`、`MetalShieldCharged`、`AuditCommitted` 与 `AuditResolved`。两个 `AuditResolved` 均为 `hit=true`、回收分别为 27 和 45 测试信用，两次护盾到期均为 Unix 秒 `1796999322`。20 测试信用审计费各自另行销毁。奖金额仍由 Arena 按归属规则记录，冻结创世期间领取会被拒绝。全程 `genesisStartTime=0`、释放纪元 `0`。[分叉事件与 gas 原始摘录](SiliconZero-1952-IRIS-fork-events.txt)

公开见证向量分别为 `0x000000000000000000000000000000000000000000000000000000000079ba25` 与 `0x00000000000000000000000000000000000000000000000000000000040d15f8`。本机多进程分别实搜 15.8 秒与 224.8 秒，两个独立样本不作为平均耗时。单进程基准可用 `python contracts/script/search-iris-witness.py bench` 复现，依赖 PyCryptodome。

从 `contracts/` 目录运行，PowerShell 示例如下。

```powershell
$env:FOUNDRY_HARDFORK = 'prague'
$env:XLAYER_AUDIT_WITNESS_7NM = '0x000000000000000000000000000000000000000000000000000000000079ba25'
$env:XLAYER_AUDIT_WITNESS_2NM = '0x00000000000000000000000000000000000000000000000000000000040d15f8'
forge test --evm-version cancun --fork-url xlayer_testnet --fork-block-number 48366166 --match-contract XLayer1952BlackboxRehearsalTest --match-test testXLayer1952ConfirmedQuicknetFabricationAndIrisAudit --threads 1 -vvvv
```

196 复核区块 `78,058,397` 时已知部署账户 nonce 仍为 `2`，Registry 的 Arena、矿池、SIL 分红和外部资产分红接线仍为零地址。

## 全量回归

`forge test -vvv --threads 1` 在默认 Paris 环境通过 **125 项，0 失败**，含 6 项各 256 组 fuzz。默认环境跳过的 4 项已分别补跑通过：1952 两档黑盒端到端分叉、1952 Supra 真实合约自助登记与请求分叉、196 Pre-Launch 分叉，以及启用 Prague 的 EIP-2537 原生 Quicknet 验签。合计 129 项独立用例通过。原 `OrandFabricationEntropy.sol` 和生产 `GenesisEmissionVault.sol` 与 v1.2 审阅包逐字节一致。
