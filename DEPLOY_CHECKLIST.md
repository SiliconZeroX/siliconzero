# SiliconZero · 5 分钟主网上线操作手册

以下 Forge 命令在仓库 `contracts/` 目录执行。准备一个有 X Layer 主网 OKB 的部署账户。全协议所需适配器和参数见下方的部署输入。

v1.2 主网脚本使用 `DEPLOY_XLAYER_ADAPTERS=true` 装配固定的 TapeSwarm、Orand、Mul4×6 和 AES S-Box 验证器、Uniswap V2 执行器及独立 EDA 悬赏市场。见 [上线参数与只读预演命令](docs/XLAYER_PRELAUNCH_PARAMETERS.md)。测试网可传入已核验的独立适配器，并用 `DEPLOY_EDA_BOUNTY=true` 接入同构建配置的验证路由。

当前主网阶段 1 使用 `DeployMainnetInfra.s.sol`，范围为 5 个独立基础设施合约及两笔赛道注册。X Layer 1952 公测使用 `DeployXLayerPublicTestnet.s.sol`。执行命令、验收结果和限制见 [Quicknet 与分阶段部署验收](docs/SiliconZero-Quicknet-Deployment-Review.md)。

## 先开放独立预激活

现网已部署独立 Registry。生产构建和后续全协议部署应沿用 [README 中已确认的地址及部署区块](README.md#x-layer-mainnet-chain-id-196-deployments)。以下命令用于重新准备独立环境时的部署流程。

将 `PRELAUNCH_DEPLOYER_ADDRESS` 填成 Foundry keystore 账户的公开地址。该账户也是日后将奖励池绑定到 Registry 的管理员。

```powershell
cast wallet import siliconzero-deployer --interactive
$env:PRELAUNCH_DEPLOYER_ADDRESS = '<部署账户的公开地址>'
$env:ALLOW_MAINNET_PRELAUNCH_DEPLOY = 'true'
forge script script/DeployPreLaunchRegistry.s.sol:DeployPreLaunchRegistry --rpc-url xlayer_mainnet --sender $env:PRELAUNCH_DEPLOYER_ADDRESS -vvv
```

预演核对后，在获授权时广播同一个脚本。再用成功交易确认的 Registry 地址执行只读输出，取得实际部署区块。

```powershell
forge script script/DeployPreLaunchRegistry.s.sol:DeployPreLaunchRegistry --rpc-url xlayer_mainnet --sender $env:PRELAUNCH_DEPLOYER_ADDRESS --account siliconzero-deployer --broadcast -vvv
if ($LASTEXITCODE -ne 0) { throw '预激活部署未完成' }
$run = Get-Content -Raw 'broadcast/DeployPreLaunchRegistry.s.sol/196/run-latest.json' | ConvertFrom-Json
$create = @($run.transactions | Where-Object { $_.transactionType -eq 'CREATE' -and $_.contractName -eq 'TCT1MotherboardRegistry' })
if ($create.Count -ne 1) { throw '找不到唯一的 Registry 创建交易' }
$receipt = @($run.receipts | Where-Object { $_.transactionHash -eq $create[0].hash -and $_.status -eq '0x1' })
if ($receipt.Count -ne 1 -or $receipt[0].contractAddress -ne $create[0].contractAddress) { throw 'Registry 创建回执尚未确认' }
$registry = $receipt[0].contractAddress
forge script script/DeployPreLaunchRegistry.s.sol:DeployPreLaunchRegistry --sig 'report(address)' $registry --rpc-url xlayer_mainnet -vvv
Remove-Item Env:ALLOW_MAINNET_PRELAUNCH_DEPLOY
```

将 `report` 输出的 `NEXT_PUBLIC_REGISTRY_ADDRESS` 和 `NEXT_PUBLIC_REGISTRY_DEPLOYMENT_BLOCK` 填入前端生产配置并重建。此时保留 `NEXT_PUBLIC_GENESIS_VAULT_ADDRESS` 为空，`NEXT_PUBLIC_GENESIS_TIMESTAMP=0`。

## ① 部署主网合约，保持 Pre-Launch

用 Foundry 的本地 keystore 导入部署账户，并将 `DEPLOYER_ADDRESS` 填成它的公开地址。

| 部署输入 | 用途 |
| --- | --- |
| `EXISTING_REGISTRY_ADDRESS` | 主网脚本固定复用已验证的 Registry。填写时须与固定地址一致，部署账户须为原管理员。 |
| `NETLIST_SCORE_ADDRESS` | 在测试网新建 Registry 时使用。主网复用原不可变中立评分器。 |
| `BEM_ADDRESS` | X Layer BEM 已固定为 `0x60e62efa9405d6873c5deabd4e6cc91c25363952`，精度 8 位。 |
| `DEPLOY_XLAYER_ADAPTERS` | 主网预演设为 `true`，装配固定验证器、外部适配器和 EDA 悬赏市场。 |
| `TAPE_SWARM_ADDRESS` | 可选 TapeSwarm 适配器地址。 |
| `STARTER_OKB_WEI`、`STARTER_BEM_UNITS` | 入门包价格，使用各资产最小单位。 |
| `LICENSE_7NM_OKB_WEI`、`LICENSE_2NM_OKB_WEI`、`LICENSE_7NM_BEM_UNITS`、`LICENSE_2NM_BEM_UNITS` | 黑盒许可价格，2nm 价格须高于 7nm。 |

v1 固定开放 180nm、130nm、55nm 和 25nm。7nm 和 2nm 始终使用黑盒许可及 IRIS 审计规则。

使用测试网（Chain ID `1952`）时另设 `TCT1_ADDRESS`。主网使用代码中固定的 TapeCode-Test1 合约。

使用参数确认单中的只读预演，保留 `ALLOW_CORE_V12_BROADCAST=false`。模拟连线时核对 Registry 的 Test1 为 `0x0e91460d6823c711643e650a9a4c0cc21de41614`、Genesis 时间为 `0` 且 `genesisLocked=false`。[X Layer 主网配置](https://web3.okx.com/onchainos/dev-docs/xlayer/developer/build-on-xlayer/network-information)

已开放独立预激活时，运行全协议预演和部署前先将 `EXISTING_REGISTRY_ADDRESS` 设为该 Registry，`DEPLOYER_ADDRESS` 使用同一管理员。前端保留原 Registry 地址与部署区块。

主网依赖和测试范围见 [X Layer 预激活部署预演](docs/XLAYER_PRELAUNCH_REHEARSAL.md)。真实地址配置的预演和使用测试适配器的主网分叉演练分别记录。

## ② 把公开变量填入 Vercel

项目的 Root Directory 选 `frontend`。在 **Settings → Environment Variables → Production** 导入实际广播输出的 `.env.production` 格式变量，然后部署。用于本地构建的副本可保存为 `frontend/.env.production`。

| 用途 | 变量 |
| --- | --- |
| 主网预激活必填 | `NEXT_PUBLIC_REGISTRY_ADDRESS` |
| 全协议部署后填写 | `NEXT_PUBLIC_GENESIS_VAULT_ADDRESS` |
| 部署地址清单 | `NEXT_PUBLIC_TCT1_ADDRESS`、`NEXT_PUBLIC_MATERIALS_ADDRESS`、`NEXT_PUBLIC_MINING_POOL_ADDRESS`、`NEXT_PUBLIC_TCT1_DIVIDEND_POOL_ADDRESS`、`NEXT_PUBLIC_FAB_ENGINE_ADDRESS`、`NEXT_PUBLIC_IRIS_ARENA_ADDRESS`、`NEXT_PUBLIC_PARETO_ADDRESS`、`NEXT_PUBLIC_POL_VAULT_ADDRESS`、`NEXT_PUBLIC_SIL_ADDRESS`、`NEXT_PUBLIC_BEM_ADDRESS` |
| 已验证 PoD 赛道 | `NEXT_PUBLIC_MUL_VERIFIER_ADDRESS`、`NEXT_PUBLIC_MUL_VERIFIER_CODE_HASH`，取正式回执与浏览器核验后的实际链上代码哈希 |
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

待 Registry 记录达到 1,000 张后，由①的部署账户用 `announce()` 公示未来的 UTC Unix 秒级时间戳。公示满 48 小时、记录数仍达标且时间尚未到达时，再用 `run()` 锁定同一时间。修改公示会重计 48 小时。以下命令只读预演，实际公示与排程分别等确认。

```powershell
$env:GENESIS_VAULT_ADDRESS = '<NEXT_PUBLIC_GENESIS_VAULT_ADDRESS 的值>'
$env:GENESIS_TIMESTAMP = '<已确认的未来 UTC Unix 秒数>'
forge script script/ActivateGenesis.s.sol:ActivateGenesis --sig 'announce()' --rpc-url xlayer_mainnet --sender $env:DEPLOYER_ADDRESS -vvv
# 第二次演练须等真正的链上公示满 48 小时。
forge script script/ActivateGenesis.s.sol:ActivateGenesis --rpc-url xlayer_mainnet --sender $env:DEPLOYER_ADDRESS -vvv
cast call $env:GENESIS_VAULT_ADDRESS 'genesisStartTime()(uint256)' --rpc-url xlayer_mainnet
cast call $env:GENESIS_VAULT_ADDRESS 'genesisLocked()(bool)' --rpc-url xlayer_mainnet
```

交易确认后将脚本输出的 `NEXT_PUBLIC_GENESIS_TIMESTAMP` 同步到 Vercel Production 并重新构建。实盘页读取链上时钟，评委沙盒继续使用模拟时钟。
