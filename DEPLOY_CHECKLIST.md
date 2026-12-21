# SiliconZero · 5 分钟主网上线操作手册

以下 Forge 命令在仓库 `contracts/` 目录执行。当前主网（Chain ID `196`）已开放独立 Test1 预激活，阶段 1 的五个基础设施合约和两个验证赛道也已上链。地址以 [README 的主网部署清单](README.md#x-layer-mainnet-chain-id-196-deployments) 为准。

## ① Step 1 · 只读预演核心合约

用已部署 Registry 管理员的公开地址运行 `DeployXLayer.s.sol`。脚本复用原 Registry、Test1、中立评分器、Mul4×6 和 AES S-Box 验证器、赛道路由、TapeSwarm BEM 资格适配器及公开 Quicknet 随机源。生产前端继续沿用已确认的 Registry 地址 `0x21f89cF1622a10E4795D689E81109B558118c09B` 与部署区块 `77843145`。

| 部署输入 | 用途 |
| --- | --- |
| `DEPLOYER_ADDRESS` | 已部署 Registry 的管理员公开地址。 |
| Registry 与评分器 | 脚本固定复用已验证的 Registry 和其不可变中立评分器。 |
| 阶段 1 基础设施 | 脚本固定复用已上链的两个验证器和路由、BEM 资格适配器与 Quicknet。 |
| BEM 与费率 | X Layer BEM 固定为 `0x60e62efa9405d6873c5deabd4e6cc91c25363952`，精度 8 位。主网起始材料包及黑盒许可费率见[参数确认单](docs/XLAYER_PRELAUNCH_PARAMETERS.md#固定制程与主网费率)。 |

v1 固定开放 180nm、130nm、55nm 和 25nm。7nm 和 2nm 始终使用黑盒许可及 IRIS 审计规则。

使用测试网（Chain ID `1952`）时另设 `TCT1_ADDRESS`。主网使用代码中固定的 TapeCode-Test1 合约。

在 PowerShell 中执行以下只读预演。完整核对项见 [参数确认单](docs/XLAYER_PRELAUNCH_PARAMETERS.md#step-1-主网核心合约只读预演)。

```powershell
$env:FOUNDRY_PROFILE = 'xlayer196'
$env:FOUNDRY_DYNAMIC_TEST_LINKING = 'false'
$env:FOUNDRY_CACHE_PATH = 'cache/xlayer196-plan'
$env:DEPLOYER_ADDRESS = '0xB83e1B50D38e1eB310e32e382a735371fF48b8aA'
$env:ALLOW_MAINNET_DEPLOY = 'true'
$env:ALLOW_CORE_V12_BROADCAST = 'false'
$env:ALLOW_QUICKNET_BIND = 'false'
forge script script/DeployXLayer.s.sol:DeployXLayer --rpc-url xlayer_mainnet --sender $env:DEPLOYER_ADDRESS -vvv
npm ci --prefix ../examples --ignore-scripts
node ../ops/mainnet.mjs --candidate broadcast/DeployXLayer.s.sol/196/dry-run/run-latest.json
```

预演在分叉内把 Quicknet 接入候选流片合约与 IRIS。Registry 的 `arena`、`miningPool`、`dividendPool` 与 `externalDividendPool` 保持零地址，模拟 Genesis 的 `genesisStartTime` 为 `0`、`genesisLocked` 为 `false`。主网链上的 Quicknet `fab` 与 `arena` 在预演前后均保持零地址。

**后续接线。** 经批准执行核心部署时，逐笔核对 Quicknet 的 `bindFab` 与 `bindArena`。两次绑定不可撤销。先按[运维复核流程](ops/README.md)核对签署对象与中断位置。核心部署实际回执确认后，另行审阅与签署现有 Registry 的一次性 `setArena` 与 `setRewardPools`。完成绑定后，先复核 [V2 权重与生产槽](docs/TEST1_BOARD_RULES.md)，同步失效记录并分批导入存量登记。核对三池、流片和金库指向同一规则合约，确认 `ready()`、有效母板数门槛及登记权重后，创世公示与排程按第④步另行执行。测试网公测与历史阶段 1 预演见 [Quicknet 与分阶段部署验收](docs/SiliconZero-Quicknet-Deployment-Review.md)。

## ② 把公开变量填入 Vercel

绿云本地构建使用 `frontend/.env.production`。如选择 Vercel，Root Directory 选 `frontend`，在 Production 导入核验后的公开变量。Step 1 先沿用主网预激活配置，清除旧的核心地址环境变量。仅允许使用下表中的预激活字段与已核验赛道、时间戳。所有 `CANDIDATE_` 字段仅用于核对回执。完整配置需另行确认绑定、运行 `ops/mainnet.mjs --bound` 复核并执行 `checkBindings()` 后导入。严禁将预演地址当作正式地址。

| 用途 | 变量 |
| --- | --- |
| 主网预激活必填 | `NEXT_PUBLIC_REGISTRY_ADDRESS` |
| 核心与 Registry 完整绑定后填写 | `NEXT_PUBLIC_GENESIS_VAULT_ADDRESS` |
| 部署地址清单 | `NEXT_PUBLIC_TCT1_ADDRESS`、`NEXT_PUBLIC_MATERIALS_ADDRESS`、`NEXT_PUBLIC_MINING_POOL_ADDRESS`、`NEXT_PUBLIC_TCT1_DIVIDEND_POOL_ADDRESS`、`NEXT_PUBLIC_FAB_ENGINE_ADDRESS`、`NEXT_PUBLIC_IRIS_ARENA_ADDRESS`、`NEXT_PUBLIC_PARETO_ADDRESS`、`NEXT_PUBLIC_POL_VAULT_ADDRESS`、`NEXT_PUBLIC_SIL_ADDRESS`、`NEXT_PUBLIC_BEM_ADDRESS` |
| 已验证 PoD 赛道 | `NEXT_PUBLIC_MUL_VERIFIER_ADDRESS`、`NEXT_PUBLIC_MUL_VERIFIER_CODE_HASH`、`NEXT_PUBLIC_AES_SBOX_VERIFIER_ADDRESS`、`NEXT_PUBLIC_AES_SBOX_VERIFIER_CODE_HASH`，取实际链上代码哈希 |
| 开挖横幅 | `NEXT_PUBLIC_GENESIS_TIMESTAMP=0`，开挖日期确定并链上锁定后改用已确认的 UTC 秒数 |
| 母板事件索引，可选 | `NEXT_PUBLIC_REGISTRY_DEPLOYMENT_BLOCK`，填写 Registry 创建交易的实际十进制区块号 |

`NEXT_PUBLIC_` 会进入公开前端产物，签名账户留在本机 keystore。部署后的 `/` 默认进入主网预激活，`/?demo=1` 始终进入免钱包沙盒。

## ③ 在 Namecheap 绑定 `siliconzero.xyz`

先在 Vercel **Settings → Domains** 添加 `siliconzero.xyz` 和 `www.siliconzero.xyz`。再到 Namecheap **Domain List → Manage → Advanced DNS → Host Records** 填入 Vercel 给该项目的值。

| Type | Host | Value | TTL |
| --- | --- | --- | --- |
| A Record | `@` | Vercel 给 `siliconzero.xyz` 的 A 记录 IPv4 | Automatic |
| CNAME Record | `www` | Vercel 给 `www.siliconzero.xyz` 的该项目专属 CNAME | Automatic |
| TXT Record | `_vercel` | Vercel 若提示验证，复制该域名显示的 TXT 值 | Automatic |

替换 `@`、`www` 上与新记录冲突的网站指向，保留邮件等其他记录。在 Vercel 将 `www` 重定向至 `siliconzero.xyz`。域名和证书验证通过后，检查 [主网入口](https://siliconzero.xyz/) 与 [评委沙盒](https://siliconzero.xyz/?demo=1)。[Vercel 域名记录说明](https://vercel.com/docs/domains/working-with-domains/add-a-domain) · [Namecheap A 记录](https://www.namecheap.com/support/knowledgebase/article.aspx/319/2237/how-can-i-set-up-an-a-address-record-for-my-domain/) · [Namecheap CNAME 记录](https://www.namecheap.com/support/knowledgebase/article.aspx/9646/2237/how-to-create-a-cname-record-for-your-domain/)

## ④ 日期确定后，锁定开挖时间

待 Registry 记录达到 1,000 张、有效持有数与记录总数一致后，由①的部署账户用 `announce()` 公示未来的 UTC Unix 秒级时间戳。公示满 48 小时、持有情况重新核实且时间尚未到达时，再用 `run()` 锁定同一时间。修改公示会重计 48 小时。以下命令只读预演，实际公示与排程分别等确认。两次复核都要用各自的新快照，链上本身仍按登记数判断。脚本加严的条件只约束本流程。

```powershell
$env:GENESIS_VAULT_ADDRESS = '<NEXT_PUBLIC_GENESIS_VAULT_ADDRESS 的值>'
$env:GENESIS_TIMESTAMP = '<已确认的未来 UTC Unix 秒数>'
function Get-SiliconZeroLaunchSnapshot {
    $snapshot = node ../ops/mainnet.mjs --snapshot | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0 -or !$snapshot.clean) { throw 'Registry 尚未达标、存在转手待同步或 RPC 失败' }
    return $snapshot.GENESIS_ACTIVE_BITMAP
}
forge script script/ActivateGenesis.s.sol:ActivateGenesis --sig 'checkBindings()' --rpc-url xlayer_mainnet --sender $env:DEPLOYER_ADDRESS -vvv
$env:GENESIS_ACTIVE_BITMAP = Get-SiliconZeroLaunchSnapshot
forge script script/ActivateGenesis.s.sol:ActivateGenesis --sig 'announce()' --rpc-url xlayer_mainnet --sender $env:DEPLOYER_ADDRESS -vvv
# 第二次演练须等真正的链上公示满 48 小时。
$env:GENESIS_ACTIVE_BITMAP = Get-SiliconZeroLaunchSnapshot
forge script script/ActivateGenesis.s.sol:ActivateGenesis --rpc-url xlayer_mainnet --sender $env:DEPLOYER_ADDRESS -vvv
cast call $env:GENESIS_VAULT_ADDRESS 'genesisStartTime()(uint256)' --rpc-url xlayer_mainnet
cast call $env:GENESIS_VAULT_ADDRESS 'genesisLocked()(bool)' --rpc-url xlayer_mainnet
```

交易确认后将脚本输出的 `NEXT_PUBLIC_GENESIS_TIMESTAMP` 同步到 Vercel Production 并重新构建。实盘页读取链上时钟，评委沙盒继续使用模拟时钟。
