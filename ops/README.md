# SiliconZero · 创世前运维复核

工具只读链上状态，输出操作建议及未签名的 Quicknet 调用参数。代码不读取私钥、连接钱包、生成签名或广播交易。所有命令在仓库根目录运行，使用 Node 24、[部署手册](../DEPLOY_CHECKLIST.md)所示 Foundry 配置与 examples 锁文件。

```powershell
npm ci --prefix examples --ignore-scripts
node --test ops/infra.test.mjs
node ops/mainnet.mjs --snapshot
node ops/quicknet.mjs --health
```

## 1. 核心部署与中断复核

先在 `contracts/` 以 `xlayer196` 配置运行手册中的只读模拟。保持 `ALLOW_CORE_V12_BROADCAST=false` 与 `ALLOW_QUICKNET_BIND=false`。回到根目录后执行下列操作。

```powershell
$plan = 'contracts/broadcast/DeployXLayer.s.sol/196/dry-run/run-latest.json'
node ops/mainnet.mjs --candidate $plan
```

- 工具从本次构建产物、固定部署者和起始 nonce 重建 10 笔 CREATE 的初始化字节码和参数，以及 9 笔装配调用的全部 calldata。额外核对 Genesis 内部创建的 SILToken，不接受额外顶层交易、非零转账、错链、Registry 写入、排程或提前释放。首次模拟未证明当前 nonce 仍然可用。
- 将当次源码版本、编译产物、原始 dry-run JSON 和复核输出保存在仓库外。候选地址和摘要随 nonce 变化。重新构建或部署者发出其他交易后重新复核。
- 第 17 和 18 笔分别是 Quicknet 的 `bindFab` 与 `bindArena`，会改变已部署适配器且各只能调用一次。即使 Registry 未绑定，也必须单独审阅。部署脚本为正式流程追加了 `ALLOW_QUICKNET_BIND`、`REVIEWED_FAB_ADDRESS`、`REVIEWED_IRIS_ADDRESS`，只有批准了本次目标地址后才可使用。脚本的模拟保护无法替代独立签署页面或外部工具的逐笔校验。

准备一个**仓库外**的 JSON 数组，仅放按 nonce 排序的已确认交易哈希，首笔前可用 `[]` 检查起始 nonce。复核到中途遇到失败、缺失、重组或待处理交易，应停止并查明情况。

```powershell
$receipts = Join-Path $env:TEMP 'siliconzero-reviewed-tx-hashes.json'
node ops/mainnet.mjs --candidate $plan --receipts $receipts
```

确认 `verifiedReceiptCount`、`nextToReview` 后，仅从原计划恢复未完成的后续步骤。工具逐个比对原始输入、发送方、nonce、成功回执、当前规范区块哈希及已创建合约代码，检查双方绑定和已部署赛道。部分完成时还要求 latest、pending 两个 nonce 均等于下一笔。若第 17 笔已完成，应明确核对现有工厂，再单独复核 Arena。禁止从头重跑、盲用缓存续发或自动替换卡住的交易。工具不代签任何剩余步骤。

19 笔全部确认后，Registry 仍应保持空绑定。另行批准、完成并核实 Registry 的 `setArena` 和 `setRewardPools` 后才运行以下只读检查。若只完成一次绑定，完整配置检查会失败，需人工检查该阶段的回执。

```powershell
node ops/mainnet.mjs --candidate $plan --receipts $receipts --bound
```

这时才打印完整的 `NEXT_PUBLIC_` 参数。保留独立的 Registry 预激活配置作为回退，检查 `ActivateGenesis.checkBindings()`，验证主站的软登记、MPW 与沙盒仍能正常访问。以上是未公示、未排程阶段的检查，已有公示后不适用。

## 2. 有效登记与时间锁

`node ops/mainnet.mjs --snapshot` 在同一高度读取登记总数和 1–10,000 号的 `activeHolder`。任何批次读取不全或区块哈希变化均报错。未满 1,000 张有效登记或存在未同步记录时，进程返回 2，且没有可供公示使用的位图。达到条件时仅导出 ID 位图，无地址清单。

按[手册第④步](../DEPLOY_CHECKLIST.md)在公示与排程时**分别**刷新位图。脚本重读每个标记 ID 的有效性并核对数量，复核 Registry、矿池、两种分红、工厂、IRIS、Quicknet、发行金库、材料、POL 执行器和 PoAD 之间的关系。链上 Registry 仍按记录数计数，脚本检查无法保证复核与入块之间所有权不变。先检查链上最终状态，发现转手或重组先重新对账。检查失败不会自动更新或清理任何登记。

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
