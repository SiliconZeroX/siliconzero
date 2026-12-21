# SiliconZero · 创世前运维复核

工具只读链上状态，输出操作建议及未签名的 Quicknet 调用参数。代码不读取私钥、连接钱包、生成签名或广播交易。所有命令在仓库根目录运行，使用 Node 24、[部署手册](../DEPLOY_CHECKLIST.md)所示 Foundry 配置与 examples 锁文件。

```powershell
npm ci --prefix examples --ignore-scripts
node --test ops/*.test.mjs
node ops/mainnet.mjs --snapshot
node ops/quicknet.mjs --health
```

## 1. 核心部署与中断复核

先在 `contracts/` 以 `xlayer196` 配置运行手册中的只读模拟。生产计划使用独立编译缓存并关闭动态测试链接，避免测试辅助字节码混入构造参数复核。保持 `ALLOW_CORE_V12_BROADCAST=false` 与 `ALLOW_QUICKNET_BIND=false`。回到根目录后执行下列操作。

```powershell
$plan = 'contracts/broadcast/DeployXLayer.s.sol/196/dry-run/run-latest.json'
node ops/mainnet.mjs --candidate $plan
node --no-warnings ops/mainnet.mjs --candidate $plan --pilot
```

`--pilot` 只核验尚未绑定的主网和本轮候选，不加载钱包。它比较部署者的最新与待处理 nonce、Registry 和 Quicknet 的空绑定、赛道代码和治理多签，并按同一区块登记数据输出汇总。Gas 报价取实时 RPC，区别于 Forge 的预算报价。缺少独立多签或按当前报价余额不足时返回 2，任何 RPC、绑定或清单不一致时核验失败。返回 0 仍需人工核准。详见[先锋季上线边界](../docs/MAINNET_PILOT.md)。

- 工具从本次构建产物、固定部署者和起始 nonce 重建 10 笔 CREATE 的初始化字节码和参数，以及 9 笔装配调用的全部 calldata。核对 8 个内部 CREATE 的名称、地址及含参数的初始化代码，不接受额外顶层交易、非零转账、错链、Registry 写入、排程或提前释放。首次模拟未证明当前 nonce 仍然可用。
- 第 2 笔由 Genesis 创建 SILToken 和 Test1BoardRulesV2。第 6 笔由 SiliconMaterials1155 依次创建 EconomicPolicy、ProcessGenerations。第 7 笔起工厂必须引用同一对实例。第 7 笔创建的工厂内部新建 SiliconChip、ChipExchange，SiliconChip 内部新建 ChipArtwork。第 15 笔才由材料合约在 `wire` 内创建 GameplayModuleRegistry，绑定同一工厂。三个扩展合约均使用材料合约的第 9 个构造参数作为治理地址。
- 每次改动后对照 `settlementBuild` 中的规则、金库、三池、流片、材料、三个扩展合约和三个芯片子合约的编译哈希。相同代码在不同 nonce 或不同治理地址下仍有相同指纹，构造参数另由候选交易校验。指纹变化后重跑目录、单测、分叉和候选清单校验，废弃上版签名计划。
- 将当次源码版本、编译产物、原始 dry-run JSON 和复核输出保存在仓库外。候选地址和摘要随 nonce 变化。重新构建或部署者发出其他交易后重新复核。
- 第 17 和 18 笔分别是 Quicknet 的 `bindFab` 与 `bindArena`，会改变已部署适配器且各只能调用一次。即使 Registry 未绑定，也必须单独审阅。部署脚本为正式流程追加了 `ALLOW_QUICKNET_BIND`、`REVIEWED_FAB_ADDRESS`、`REVIEWED_IRIS_ADDRESS`，只有批准了本次目标地址后才可使用。脚本的模拟保护无法替代独立签署页面或外部工具的逐笔校验。

未设置 `EXTENSION_GOVERNANCE` 时，仅离线候选检查允许用部署者占位，输出 `governancePlaceholder: true`。**占位计划不能签署。** 正式复核前在同一终端设定已独立核实的多签公开地址，重新运行只读模拟并生成新候选清单。即使使用空回执数组，`--receipts` 也要求显式配置独立多签，并在同一区块检查合约代码、`getThreshold()` 至少为 2 且不超过签署人数、`getOwners()` 不重复且不含零地址或多签本身。接口返回值无法证明签署人独立性，仍需另核对实现、签署人和授权模块。

准备一个**仓库外**的 JSON 数组，仅放按 nonce 排序的已确认交易哈希，首笔前可用 `[]` 检查起始 nonce。复核到中途遇到失败、缺失、重组或待处理交易，应停止并查明情况。

```powershell
$receipts = Join-Path $env:TEMP 'siliconzero-reviewed-tx-hashes.json'
node ops/mainnet.mjs --candidate $plan --receipts $receipts
```

确认 `verifiedReceiptCount`、`nextToReview` 后，仅从原计划恢复未完成的后续步骤。工具逐个比对原始输入、发送方、nonce、成功回执、当前规范区块哈希及已创建合约代码，检查双方绑定和已部署赛道。部分完成时还要求 latest、pending 两个 nonce 均等于下一笔。若第 17 笔已完成，应明确核对现有工厂，再单独复核 Arena。禁止从头重跑、盲用缓存续发或自动替换卡住的交易。工具不代签任何剩余步骤。

19 笔全部确认后，Registry 仍应保持空绑定。V2 迁移需要另行审核绑定、同步和导入。先在根目录用同一区块生成本地复核清单。不要提交或公开名单。

```powershell
node --no-warnings ops/test1-index.mjs --block 78804239
```

在 PowerShell 中可用同一份快照复现隔离分叉。不要在 CI 日志中打印完整 JSON。仿真组在本地快照内模拟绑定、同步、分批导入与工单完工，再回滚。创世时钟保持为零，结算分支通过本地余额与模拟门控测试。真实计时与双资产出款另由单元测试覆盖。

```powershell
$s = node --no-warnings ops/test1-index.mjs --block 78804239 | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or !$s.ids.Count) { throw 'Invalid Test1 snapshot' }
$env:TEST1_FORK_HEIGHT = [string]$s.height
$env:TEST1_FORK_IDS = $s.ids -join ','
$env:TEST1_FORK_WEIGHT = [string]$s.sum
$env:TEST1_FORK_SLOT_COUNT = [string]$s.slots
$env:FOUNDRY_PROFILE = 'xlayer196'
Push-Location contracts
try {
  forge test -vvv --threads 1 --match-contract '^Test1BoardSettlementForkTest$' --fork-url xlayer_mainnet --fork-block-number $env:TEST1_FORK_HEIGHT
} finally {
  Pop-Location
  Remove-Item Env:TEST1_FORK_HEIGHT, Env:TEST1_FORK_IDS, Env:TEST1_FORK_WEIGHT, Env:TEST1_FORK_SLOT_COUNT, Env:FOUNDRY_PROFILE
}
```

省略 `--block` 可读取当前区块。工具核验全量 ID、区块高度、哈希和登记总数。输出包含 `stale`、有效算力 `sum`（H/s）、`slots` 和每批最多 64 张的未签名 `batches`。每批均无目标地址。历史快照仅用于复现。

将来经批准并核实 Registry 的 `setArena` 和 `setRewardPools` 后，重新核对最新持有权，对确实失效的登记单独处理 `syncBoard`，重扫后由出资方调用规则合约的 `importBoards`。核对目标为创世金库与三池、流片共同返回的 `boardRules()`，核验代码及目录摘要。登记人无须重新签名。导入可重试，不能由名单指定权重。复核 `totals()` 与 `sum × 10,000`，确认 `ready()` 后再运行以下只读检查。若只完成一次绑定或登记导入不全，完整配置检查会失败。

```powershell
node ops/mainnet.mjs --candidate $plan --receipts $receipts --bound
```

通过后才打印完整的 `NEXT_PUBLIC_` 参数，包括 `BOARD_RULES`、`CHIP_NFT`、`CHIP_EXCHANGE` 对应地址。此步骤重算 V2 权重、核对目录、管理员和 SIL 封存余额，并确认芯片、挂牌和代工订单计数器都在初始状态，托管额为零。保留独立的 Registry 预激活配置作为回退，检查 `ActivateGenesis.checkBindings()`，验证主站的软登记、MPW 与沙盒仍能正常访问。以上是未公示、未排程阶段的检查，已有公示后不适用。

## 2. 有效登记与时间锁

`node ops/mainnet.mjs --snapshot` 在同一高度读取登记总数和 1–10,000 号的 `activeHolder`。任何批次读取不全或区块哈希变化均报错。没有符合目录的有效登记或存在未同步记录时，进程返回 2，且不导出位图。达到条件时仅导出 ID 位图，无地址清单。该检查只用于登记核对，不会设置开挖日期。

按[手册第④步](../DEPLOY_CHECKLIST.md)在正式排程前刷新位图。公示可选，若选择公示也要单独刷新。脚本重读每个标记 ID 的有效性并核对数量，复核 Registry、矿池、两种分红、工厂、IRIS、Quicknet、发行金库、材料、POL 执行器和 PoAD 之间的关系。时间由部署管理员决定，未锁定时可更新自愿公示，已公示则锁定时间必须一致。合约检查至少一张有效登记，脚本要求全部登记已同步。复核与入块之间所有权仍可能变化。发现转手或重组先重新对账。检查失败不会自动更新或清理任何登记。

## 3. Quicknet 主备服务

```powershell
# 主与备分别运行在独立进程中。--from 从复核过的起始区块补扫。
node ops/quicknet.mjs --watch --rpc https://rpc.xlayer.tech
node ops/quicknet.mjs --watch --standby --rpc https://xlayerrpc.okx.com
# 单独复核一笔任务，工厂传芯片 ID，探针传 32 字节 jobId。
node ops/quicknet.mjs --job 1
node ops/quicknet.mjs --probe '<jobId>'
```

- `--health` 取公开轮次 34674386 的真实签名，用已部署适配器做 `eth_call` 验证。若该轮已经提交，则报告已证明。此功能无需绑定。普通监控在未绑定时只返回 `unbound`。
- 每 3 秒轮询。首次默认回溯 96 个块，以每次最多 100 块发现新任务，并用 6 块重叠缓冲。服务不存储钱包信息。运行日志需由本机服务管理器保存，重启时从最早可能未结算的请求区块传入 `--from`，避免漏掉仍在 24h 窗口内的任务。
- 使用两个信标 HTTP 端点，核对轮次、签名长度和 SHA-256，再由链上 BLS 预编译只读模拟验真。主服务输出 `proveRound`，备用在公示后 12 秒仍未证明时接手。证明入块后等固定目标区块过去，生成 `pinRoundAnchor`。备用最多额外等待 5 块。临近 UTC 截止时无需等待主服务。
- 标准输出为逐行 JSON。以 `urgent:true` 接入现有告警系统。锚定窗口剩余 ≤32 块、证明临近截止、读取或模拟失败均需检查。到目标高度 +256 时，再新发的交易已无法赶上窗口。24 小时截止时，只有严格早于 deadline 保存的锚点才有效。已及时锚定但未揭示的探针按独立揭示期限处理。
- `monitor(options, emit)` 可对接后续另行批准的执行器。仅 `unsigned` 含有经过模拟、目标为已部署适配器、金额为零的调用。执行器仍需限制 196、目标、函数、金额与费用上限，并在提交前使用最新状态复核。主备应按轮次和方法去重。当前无授权签署服务，监控本身不会把交易送入区块，任何用户均可在核实后独立推进。
- `missed-anchor` 后禁止替换目标区块。到达 `check-refund` 后，受影响的芯片持有人检查待决状态和取消资格。探针先按 `ProbeCommitted` 事件匹配 jobId 与 chipId，确认 `pendingProbes` 仍是该任务，再确认可否 `closeExpiredProbe`。退回的探针材料由猎手用 `claimProbeMaterials` 领取。过期提示不等于已退款。

## 4. 建池与资金不足

分别检查创世是否启动、金库的 `genesisPolReserve`、`availableRevenue`、SIL 配对余额、TWAP、交易期限与已锁 LP 回执。两种外部币种单独核对。建池提案未证明配对资金到位。SIL 不足时保留专款，对应收入不作已分账处理。补足后重新报价并核对实际 LP 去向。见[预算与限制](../docs/XLAYER_PRELAUNCH_PARAMETERS.md)。

## 5. 自动复核与已执行结果

[基础设施工作流](../.github/workflows/infra-review.yml)覆盖日常本地测试和 Prague 验签。完整分叉与候选交易核对使用手动触发，避免日常 PR 依赖远程历史节点。工作流没有钱包、写权限或广播参数。

本地复核于 2026-12-17（台北）完成。Foundry 1.7.1、solc 0.8.24。默认套件通过 138 项，另有 8 项按环境分组执行，Prague 2、196 历史分叉 3、1952 历史分叉 2、196 区块 78,672,394 的主网预热演练 1，全部通过。测试网使用仓库[公开历史向量](../docs/SiliconZero-IRIS-XLayer-randomness-review.md)。这些模拟包含测试专用准备步骤，不代表已有资金注入或真实开挖。

196 区块 78,672,207 上的正式脚本只读预演返回 10 部署和 9 装配，0 Registry 写入、0 创世激活。估算 30,353,698 gas，按当次 0.040000001 gwei 约 0.001214147950353698 OKB。区块 78,672,261 的只读快照为 30 条登记、28 张有效、2 张待同步。区块 78,672,511 的 Quicknet 历史证明 eth_call 成功，适配器仍未绑定。
