# SiliconZero 可扩展合约与老资产兼容性

新增的 [G01 子芯片、交易与先锋季](CHIP_OWNERSHIP.md) 区分了正式工厂候选规则与独立经营试验。

这是本地候选方案。主网 Registry 仍独立运行。本文中的芯片、产量和赛季示例全部来自隔离测试。

## 五年后，第一天的玩家还有什么

| 对象 | 保留的权益 | 后续变化 |
| --- | --- | --- |
| 已登记的 Test1 | 继续由原 Registry 判断持有人、登记版本、MPW 开关及租金。持有人未变，无需重新登记或签名 | 权重按 NAND + LATCH 计算，官方稀有度决定 1–5 个生产槽。转手后原持有人失去资格，新持有人须登记 |
| 已买材料 | 数量和使用权不被调参重写 | 下一次购买按当时的价格及用户授权上限结算 |
| 已提交工单 | 已扣 SIL、重铸额度、良率、工艺及算力系数随订单确定。按原规则完成或超时取消，退回相应的原始投入、释放生产槽 | 后续调价不重算既有订单，不保证所有失败均可退款 |
| 已产出芯片 | 代际算力、已产生的可领权益和原有熔炼条件沿用。新版本不替换旧记录 | 仍受原有 540 个 UTC 日边界、设计被超越、IRIS 风险和全网竞争影响。权利延续不承诺持续产出、价格或回本 |
| 已参加的玩法 | 固定模块 ID、版本、合约地址和代码哈希。新版本不能覆盖旧版本 | 每个模块有独立的参加条件、有效期与资产风险 |

合约没有新增通用代理、任意执行器或向外部模块的委托调用。核心代码、既有的资产归属及其结算路径不会因为模块目录失效而切换。已有协议中的一次性装配、创世排期、赛道与金库执行权限仍按原合约约束，扩展治理不获得这些权限。

## 核心规则与可调范围

保留 2,100 万 SIL 上限、每 600 秒首期释放 200 SIL、每 52,500 个纪元减半和矿池与 PoAD 的 85/15 比例。主网创世由部署管理员另行锁定一个未来时间，不按登记数量自动开挖，无强制等待期。须先完成受审的绑定和 V2 登记导入，至少一张目录内主板仍由登记人持有。管理员可选择提前公告或修订，锁定时须与最近的公告一致。外部 OKB/BEM 费用、黑盒工艺红线、罚没比例、既有熔炼与分红规则均不进入本次调价接口。

以下数值为本次候选部署的工程默认值，正式采用前需另行评审。

| 合约 | 允许的操作 | 不可突破的约束 |
| --- | --- | --- |
| [EconomicPolicy](../contracts/src/EconomicPolicy.sol) | 六类材料价格系数、六档基础流片 SIL 价格系数逐档提案，默认均为 10,000 bps | 材料系数 8,000–12,000，流片系数 9,000–11,000。每项单次变化至多 500 bps。首次变更至少公示 7 天，后续生效间隔至少 28 天 |
| [ProcessGenerations](../contracts/src/ProcessGenerations.sol) | 在六档既有制程上追加可选技术代际，登记唯一规格摘要 | 创世前禁止提案。第一代 1×，首次发布不早于创世后 180 天，此后间隔至少 180 天。公示至少 7 天，每代相对提升最多 15%，累计最多 10× |
| [GameplayModuleRegistry](../contracts/src/GameplayModuleRegistry.sol) | 新增独立模块或追加连续版本 | 至少公示 7 天，检查工厂、模块身份、版本及运行时代码。相同地址不能重复发布，历史版本不能改写 |

三者均由指定治理地址提案并可在执行前撤销。公示结束后任何人均可执行。没有强制更新或自动按活跃人数调参。公示期间仍按当前版本结算。

### 订单与新工艺

- Test1 V2 工厂先用 `quoteSpec(node, lanes, generation)` 查询制造费、标准单元、掩膜、初始权重、生产周期和策略版本，再用 `requestSpecPinned(order, lanes, maxSil, generation, expectedPolicy, expectedLease)` 指定规格、代际、制造费上限和主板租约。租约是 `keccak256(abi.encode(uint256 motherboard, address holder, uint16 effectiveRentBps, uint32 registrationVersion))`，自用租金按零计算。策略版本过期、代际不存在、房东、有效租金或登记版本与签署时不符都会回滚。旧入口可继续使用自己的 V2 主板，不能代替第三方租约校验。
- 兼容入口 `requestFabrication` 固定使用第一代单路规格。`quoteGeneration` 和 `requestGeneration` 支持指定代际的单路报价与下单。在 V2 工厂中，两种单路入口均要求有可用主板槽位，并遵守门数预算和生产周期。
- `orderTerms(chipId)` 保存下单时的价格版本、技术代际与算力系数。实际付款保存在原工单，结算不依赖当前治理提案。技术倍率同时放大基础流片 SIL 费用和初始子芯片算力，材料数量与外部许可费沿用原规则。
- 规格摘要只承诺提案内容，不能证明真实工程性能。G01 候选合约已支持符合条件的开源片转让和交易。新型制程、不同健康度曲线或新的结算算法仍需另外开发和验证。新模块不能在旧工单上强行应用这些变化。

## 后续玩法如何接入

1. 独立部署实现 `IGameplayModule.moduleInfo()` 的合约，返回当前工厂、稳定 ID 和版本。只读访问主板、工单或芯片。模块自有数据和预算由模块自行管理。
2. 公示源码、权限、退出规则、地址和代码哈希。治理调用目录的 `propose`，公示期满后调用 `execute`。前端对新用户可显示 `latest`，对已有参加记录固定使用 `lookup(id, version)`。
3. 两个可运行的示例为 [ProductionLens](../contracts/src/ProductionLens.sol) 与 [ProductionSeason](../contracts/src/ProductionSeason.sol)。前者查询真实可用产能，后者允许持有人主动登记赛季内完工的有效芯片。每期 28 天，每张芯片每期一次。重叠赛季各自计分，记录在熔炼后仍可查。示例没有奖励、扣款或授权，也未包含在核心预演交易里。
4. 目录只负责发现模块。核心不向模块授予提币、铸币、占槽、修改芯片或代签权限。代码哈希不能证明外部依赖、代理实现或可变存储安全。应避免可换实现的模块，独立核查每个版本，禁止客户端自动授权。已发布的模块记录不能撤销，客户端可停止推荐有风险的版本。

## 发布前隔离检查

- `SiliconMaterials1155` 的第九个构造参数为扩展治理地址。其构造期创建价格策略与代际记录，原有 `wire` 过程中创建模块目录。无需增加外层部署交易。
- 主网脚本预演允许用部署地址作治理占位。正式部署和续传需另填 `EXTENSION_GOVERNANCE`，核验独立多签的合约代码、阈值至少 2、签署人数与互异非零地址。多签接口检查是官方脚本及复核工具的发布门槛。构造函数本身不验证签署人身份。多签的实现、控制权、授权模块、恢复与交接方案必须单独核实，确认真实地址后重新预演。
- [部署检查工具](../ops/README.md) 独立重建地址、内部创建和构造参数。候选交易中工厂等组件引用原 Registry 地址，Registry 自身未被写入。两笔 Quicknet 对接仅在本地模拟。真实提交这些调用将消耗一次性绑定权限。
- 主网以后仍需分阶段单独审核 Registry 绑定、按固定位点批量导入有效登记、处理转手失效记录、复核历史权重与 MPW 参数。自主排期也需在锁定前检查完整的活跃登记位图。导入可由第三方发起，原持有人无须操作。参见 [Test1 V2](TEST1_BOARD_RULES.md)。
- G01 按规格定价。固定制程、代际、费率与规格后，预算内的门数变化不改变基础算力或制造费。M 双路相对 S 单路消耗双倍制造费和标准单元，共用一套掩膜和一个槽位，基础权重为 1.955 倍。详见 [G01 成本和适用范围](CHIP_OWNERSHIP.md#费用与生产)。代际测试只验证结算与兼容性，不能证明策略平衡。

## 回归测试与复现

在 `contracts/` 下准备与 [主网预演说明](XLAYER_PRELAUNCH_PARAMETERS.md) 相同的 Foundry 和原生 solc 0.8.24。以下示例依赖公开 RPC 提供指定高度的历史状态。不要把包含持有人记录或候选交易的临时输出提交到仓库。

```powershell
$env:FOUNDRY_PROFILE = 'default'
$env:FOUNDRY_DYNAMIC_TEST_LINKING = 'false'
$env:ALLOW_CORE_V12_BROADCAST = 'false'
$env:ALLOW_QUICKNET_BIND = 'false'
forge test -vvv --threads 1
if ($LASTEXITCODE) { throw 'Contract regression failed' }
node --test ../ops/infra.test.mjs ../ops/test1-index.test.mjs
if ($LASTEXITCODE) { throw 'Independent verification failed' }

$height = 79043540
$env:FOUNDRY_PROFILE = 'xlayer196'
$env:FOUNDRY_CACHE_PATH = 'cache/xlayer196-plan'
$env:DEPLOYER_ADDRESS = '0xB83e1B50D38e1eB310e32e382a735371fF48b8aA'
$env:ALLOW_MAINNET_DEPLOY = 'true'
forge script script/DeployXLayer.s.sol:DeployXLayer --rpc-url xlayer_mainnet --sender $env:DEPLOYER_ADDRESS --fork-block-number $height -vvv
if ($LASTEXITCODE) { throw 'Step 1 rehearsal failed' }
node --no-warnings ../ops/mainnet.mjs --candidate broadcast/DeployXLayer.s.sol/196/dry-run/run-latest.json
if ($LASTEXITCODE) { throw 'Candidate mismatch' }
$index = node --no-warnings ../ops/test1-index.mjs --block $height | ConvertFrom-Json
if ($LASTEXITCODE -or $index.height -ne $height) { throw 'Wrong snapshot' }
$ids = @($index.batches | ForEach-Object { $_.ids })
if (!$ids.Count -or $ids.Count + $index.stale.Count -ne $index.ids.Count) { throw 'Incomplete snapshot' }
foreach ($id in $ids) {
    $env:EXTENSION_SAMPLE_TEST1 = $id.ToString()
    $report = forge test --match-path test/XLayerPreLaunchRehearsal.t.sol --match-test testForkExtensionRespectsExistingRegistration --fork-url xlayer_mainnet --fork-block-number $height --threads 1
    if ($LASTEXITCODE -or !($report -match '\[PASS\] testForkExtensionRespectsExistingRegistration')) { throw "Check failed for $id" }
}
```

[五年回归测试](../contracts/test/ExtensionContinuity.t.sol) 使用合成主板、测试余额和本地时钟，模拟在 1,825 天内十次换代。到第 540 天保存到期权益，在第五年按原数额领取并完成 72 小时熔炼，随后分别按一代和十一代生产。该测试验证的是权利和记账连续性，不是五年经济预测。真实分叉单独检查预激活登记与开挖锁，在不改变 Registry 的情况下读取现有状态。未在真实链上导入任何登记。

## 扩展架构历史验收记录（G01 之前）

以下数字保留原轮次的测试口径，不能当作当前候选代码的验收记录。后续 G01 的新增合约、预演及测试总数见 [G01 验收记录](CHIP_OWNERSHIP.md#本次本地验收)。

2026-12-21，Foundry 1.7.1 与 solc 0.8.24。核心预演使用 xlayer196 配置，在 X Layer 主网历史区块 79,043,540 取固定快照。

- 同区块索引核到 113 条登记，其中 105 张仍有效，8 条转手待同步。未执行清理。105 张在各自隔离的分叉上逐张通过兼容测试，覆盖原登记版本、原持有人、MPW 设置、V2 产能与预激活锁。测试没有调用原 Registry 的登记、改价或绑定函数。
- 顶层 10 次创建和 9 次装配，内部 5 次创建。独立工具确认 0 笔 Registry 调用、0 笔创世激活。模拟创世时间为 0，未锁定排期，释放纪元为 0。预演只使用治理占位地址。
- 预估 43,752,336 gas，按该次报价约 0.00175009 OKB。运行时代码最大的合约为 Test1BoardRulesV2，23,016 字节。以上估算不含后续导入、绑定或启动。
- 在区块 79,044,827 再次直接读取主网 Registry，arena、miningPool、dividendPool、externalDividendPool 仍全部为零地址。
- 本次额外运行 16 个独立部署与索引复核测试、83 个前端单测，均通过。预演没有使用签名或发送任何交易。

### Foundry 覆盖范围

`forge test -vvv --threads 1` 在默认 Paris 配置下发现 35 个套件、196 个用例。186 通过，0 失败，10 个按条件跳过。另在对应的网络或 EVM 配置下补跑通过 9 个，按测试名去重共通过 195 个。逐卡复跑不重复计数。

| 补测 | 通过数 | 运行条件 |
| --- | ---: | --- |
| Quicknet 公开签名与重放检查 | 2 | 本地 Prague 执行规则 |
| 196 历史黑盒、护盾、探针及退款 | 3 | 78,057,560，隔离的模拟工厂和测试登记合约 |
| 196 原有预激活流程 | 1 | 78,146,563，分叉中的模拟登记及配置，不绑定奖励池 |
| 196 已登记主板兼容性 | 1 | 79,043,540，逐卡 105/105 |
| 1952 黑盒回放 | 1 | 48,366,166，项目记录的公开测试输入 |
| 1952 Supra 路由预检 | 1 | 49,354,664，无真实充值或交易 |

1952 历史黑盒用例第一次在区块 49,354,664 上回放时遇到 `CheckpointBehind()`。测试固定了历史 Quicknet 轮次，其时间早于该高度的初始化时间。按仓库记录改用对应区块与公开测试输入后通过，未修改合约或断言。此结果仅证明该历史回放可复现。

未运行 `testForkIndexExistingHoldersAndSettleWithClockLocked`，它会在分叉中对原 Registry 地址执行一次性 `setRewardPools`。本轮只用本地模拟合约验证登记导入、历史结算及退出，真实地址的绑定后联合结算仍须另行预演。本记录不是第三方审计或上线授权。
