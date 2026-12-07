# SiliconZero · 5 分钟主网上线操作手册

以下 Forge 命令在仓库 `contracts/` 目录执行。准备一个有 X Layer 主网 OKB 的部署账户。全协议所需适配器和参数见下方的部署输入。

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
| `EXISTING_REGISTRY_ADDRESS` | 可选。复用独立 Registry 时，部署账户须为该 Registry 管理员，场馆和奖励池须尚未绑定。 |
| `NETLIST_SCORE_ADDRESS` | 新建 Registry 时使用的评分适配器地址。 |
| `BEM_ADDRESS`、`BEM_STAKING_ADDRESS` | BEM 代币和质押适配器地址。 |
| `ENTROPY_ADDRESS`、`PARETO_VERIFIER_ADDRESS`、`POL_EXECUTOR_ADDRESS` | 随机性、设计验证和 POL 执行适配器地址。 |
| `TAPE_SWARM_ADDRESS` | 可选 TapeSwarm 适配器地址。 |
| `STARTER_OKB_WEI`、`STARTER_BEM_UNITS` | 入门包价格，使用各资产最小单位。 |
| `LICENSE_7NM_OKB_WEI`、`LICENSE_2NM_OKB_WEI`、`LICENSE_7NM_BEM_UNITS`、`LICENSE_2NM_BEM_UNITS` | 黑盒许可价格，2nm 价格须高于 7nm。 |
| `REDLINE_QUORUM` | 红线投票门槛，范围为 `1` 至 `uint32` 最大值。 |

使用测试网（Chain ID `1952`）时另设 `TCT1_ADDRESS`。主网使用代码中固定的 TapeCode-Test1 合约。

```powershell
Set-Location contracts
cast wallet import siliconzero-deployer --interactive
$env:DEPLOYER_ADDRESS = '<部署账户的公开地址>'
$env:ALLOW_MAINNET_DEPLOY = 'true'
forge script script/DeployXLayer.s.sol:DeployXLayer --rpc-url xlayer_mainnet --sender $env:DEPLOYER_ADDRESS -vvv
forge script script/DeployXLayer.s.sol:DeployXLayer --rpc-url xlayer_mainnet --sender $env:DEPLOYER_ADDRESS --account siliconzero-deployer --broadcast -vvv
Remove-Item Env:ALLOW_MAINNET_DEPLOY
```

第一条 `forge script` 模拟，第二条签名并广播。交易成功后使用输出中的 `NEXT_PUBLIC_…=…` 配置，并核对主网 Registry 绑定的 Test1 是 `0x0e91460d6823c711643e650a9a4c0cc21de41614`，Genesis 时间为 `0`、锁为 `false`。[X Layer 主网配置](https://web3.okx.com/onchainos/dev-docs/xlayer/developer/build-on-xlayer/network-information) · [Foundry 脚本部署](https://www.getfoundry.sh/forge/index.html)

已开放独立预激活时，运行全协议预演和部署前先将 `EXISTING_REGISTRY_ADDRESS` 设为该 Registry，`DEPLOYER_ADDRESS` 使用同一管理员。前端保留原 Registry 地址与部署区块。

## ② 把公开变量填入 Vercel

项目的 Root Directory 选 `frontend`。在 **Settings → Environment Variables → Production** 导入实际广播输出的 `.env.production` 格式变量，然后部署。用于本地构建的副本可保存为 `frontend/.env.production`。

| 用途 | 变量 |
| --- | --- |
| 主网预激活必填 | `NEXT_PUBLIC_REGISTRY_ADDRESS` |
| 全协议部署后填写 | `NEXT_PUBLIC_GENESIS_VAULT_ADDRESS` |
| 部署地址清单 | `NEXT_PUBLIC_TCT1_ADDRESS`、`NEXT_PUBLIC_MATERIALS_ADDRESS`、`NEXT_PUBLIC_MINING_POOL_ADDRESS`、`NEXT_PUBLIC_TCT1_DIVIDEND_POOL_ADDRESS`、`NEXT_PUBLIC_FAB_ENGINE_ADDRESS`、`NEXT_PUBLIC_IRIS_ARENA_ADDRESS`、`NEXT_PUBLIC_PARETO_ADDRESS`、`NEXT_PUBLIC_POL_VAULT_ADDRESS`、`NEXT_PUBLIC_SIL_ADDRESS`、`NEXT_PUBLIC_BEM_ADDRESS` |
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

使用①的部署账户，在 `contracts/` 目录填入实际 Genesis Vault 地址和**未来的 UTC Unix 秒级时间戳**。预演校验管理员、主网、未锁定状态及目标时间。确认后广播一次，链上时间将永久锁定。

```powershell
$env:GENESIS_VAULT_ADDRESS = '<NEXT_PUBLIC_GENESIS_VAULT_ADDRESS 的值>'
$env:GENESIS_TIMESTAMP = '<已确认的未来 UTC Unix 秒数>'
forge script script/ActivateGenesis.s.sol:ActivateGenesis --rpc-url xlayer_mainnet --sender $env:DEPLOYER_ADDRESS -vvv
forge script script/ActivateGenesis.s.sol:ActivateGenesis --rpc-url xlayer_mainnet --sender $env:DEPLOYER_ADDRESS --account siliconzero-deployer --broadcast -vvv
cast call $env:GENESIS_VAULT_ADDRESS 'genesisStartTime()(uint256)' --rpc-url xlayer_mainnet
cast call $env:GENESIS_VAULT_ADDRESS 'genesisLocked()(bool)' --rpc-url xlayer_mainnet
```

交易确认后将脚本输出的 `NEXT_PUBLIC_GENESIS_TIMESTAMP` 同步到 Vercel Production 并重新构建。实盘页读取链上时钟，评委沙盒继续使用模拟时钟。
