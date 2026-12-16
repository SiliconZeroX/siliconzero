# X Layer 主网预激活部署预演（历史记录）

本页保留首轮预演的参数、命令与结果。现行主网核心脚本使用已部署的阶段 1 基础设施和 Quicknet，主网费率由脚本固定。当前命令见 [Step 1 主网核心合约只读预演](XLAYER_PRELAUNCH_PARAMETERS.md#step-1-主网核心合约只读预演)。Quicknet 流片、IRIS 和探针分叉测试见 [Quicknet 分阶段部署验收](SiliconZero-Quicknet-Deployment-Review.md#196-分叉验收)。

全套部署复用已上线的 Registry，并保持 Genesis 时间为 `0`、锁为 `false`。全部 21,000,000 SIL 留在创世金库，已释放纪元和流通发行量均为 `0`。

## 已核验的主网输入

| 输入 | X Layer 主网 196 |
| --- | --- |
| TapeCode-Test1 | `0x0e91460d6823c711643e650a9a4c0cc21de41614` |
| `EXISTING_REGISTRY_ADDRESS` | `0x21f89cF1622a10E4795D689E81109B558118c09B`，创建区块 77,843,145 |
| `DEPLOYER_ADDRESS` | `0xB83e1B50D38e1eB310e32e382a735371fF48b8aA`，现有 Registry 的管理员 |
| Registry 评分器 | `0x42Af8fa79C199AC2F641d60FbA0D020b7bcDc214`，不可变中立分 10,000 bps |
| `BEM_ADDRESS` | 脚本固定使用 `0x60e62efa9405d6873c5deabd4e6cc91c25363952`，主网 RPC 实测 symbol 为 BEM，8 位小数 |
| `TAPE_SWARM_ADDRESS` | 可选。预留接口保持零地址，实际接入需要独立核验。 |

## 仍需确定的生产输入

| 依赖 | 待确认的合约或参数 |
| --- | --- |
| `BEM_STAKING_ADDRESS` | 兼容 `isStaking(address)` 的真实资格来源及有效质押规则。 |
| `ENTROPY_ADDRESS` | X Layer 主网随机数服务和 SiliconZero 适配器，验证工单发起权、回执绑定、IRIS 审计承诺及回调资金。 |
| `PARETO_VERIFIER_ADDRESS` | 可先部署本仓库赛道路由器及真实 PoD Mul4×6 验证器。PQC Dilithium/NTT、签名器和 Gas 赛道各需独立的等价性验证器。 |
| `POL_EXECUTOR_ADDRESS` | 候选执行器走 Uniswap V2。主网配置仍需真实执行器地址、SIL/WOKB 和 SIL/BEM 初始价格、流动性预算、滑点和 LP 锁定验收。 |
| 费用配置 | `STARTER_OKB_WEI`、`STARTER_BEM_UNITS`、`LICENSE_7NM_OKB_WEI`、`LICENSE_2NM_OKB_WEI`、`LICENSE_7NM_BEM_UNITS`、`LICENSE_2NM_BEM_UNITS`。OKB 精度 18 位，BEM 精度 8 位。2nm 费率须高于 7nm。 |

首轮分叉用例沿用当时的沙盒费用做验算。入门包为 0.02 OKB 或 2 BEM，7nm 为 0.04 OKB 或 4 BEM，2nm 为 0.08 OKB 或 8 BEM。BEM 原始单位分别为 `200000000`、`400000000`、`800000000`。当前 v1 固定开放 180nm、130nm、55nm 和 25nm，7nm 和 2nm 为黑盒。

Uniswap V2 的 X Layer Router02 为 `0x182a927119d56008d921126764bf884221b10f59`，Factory 为 `0xDf38F24fE153761634Be942F9d859f3DBA857E95`，路由器返回的 WOKB 为 `0xe538905cf8410324e03A5A23C1c177a474D59b2b`。使用部署并验证后的执行器地址，并设置 `BIND_UNISWAP_V2_POL_EXECUTOR=true` 以便全协议脚本绑定新金库。[Uniswap V2 部署](https://developers.uniswap.org/docs/protocols/v2/deployments)

创世 POL 可创建交易对，配对所需的 SIL 由已释放的份额独立提供。通用收入分配先执行回购，因此对应交易对须已有流动性。对已存在的交易对，执行时的储备比例须与提交的配对金额一致，差异会使整笔交易回退。

Orochi Orand V3 的 X Layer 地址 `0x6254c96c3d96653FCD4A7133Ff138F97656522B7` 已核验有链上代码。它是随机数候选上游。仍需实现 SiliconZero 工单关联、异步回执和延迟揭示的 IRIS 挑战承诺。该地址不能直接填写为 `ENTROPY_ADDRESS`。[Orochi 主网部署](https://docs.orochi.network/Orand/mainnet/)

## 开挖前可操作的范围

| 功能 | 保持 Genesis 未排程时 |
| --- | --- |
| Test1 / MPW | 可真实软登记、发布和更新外租条款。复用 Registry 保留既有登记。 |
| PoAD 与 IP | 接好真实验证器的赛道可提交、进入前沿并按 SIL 标价挂牌。提交奖励为 0。当前可部署的真实验证器支持 PoD Mul4×6。 |
| 流片 / IRIS | 可核验网表、读取报价和外租条款。准备了材料购买、流片请求、芯片处理及 IRIS 钱包入口，交易须核对正式合约绑定、余额和出片状态。真实工单需要 SIL 和材料，IRIS 还需要已生成的目标芯片。 |
| IP 购买 | 需持有并授权支付已流通的 SIL。首笔有效购买按作者 80%、销毁 15%、TCT1 专利分账 5% 处理。 |
| 挖矿 / 分红 / 入门包 | 领取和入门包由创世时钟约束。创世礼包收入单独用于 100% POL，后续通用收入按 50/30/20 处理。 |

前端在创世启动后分别核算普通挖矿、TCT1 SIL 分红及外部 OKB/BEM 分红；真实钱包交易由用户逐笔确认。材料与 IP 市场区分授权和购买。前端生产变量仅填写正式链上回执确认的地址。

## 历史只读命令

以下命令是首轮记录的一部分。复现时须使用当时的脚本版本与分叉区块。现行 Step 1 使用本页顶部链接中的 `xlayer196` 配置。

```powershell
$env:DEPLOYER_ADDRESS = '0xB83e1B50D38e1eB310e32e382a735371fF48b8aA'
$env:EXISTING_REGISTRY_ADDRESS = '0x21f89cF1622a10E4795D689E81109B558118c09B'
$env:BEM_ADDRESS = '0x60e62efa9405d6873c5deabd4e6cc91c25363952'
$env:ALLOW_MAINNET_DEPLOY = 'true'

cast call $env:BEM_ADDRESS 'decimals()(uint8)' --rpc-url https://rpc.xlayer.tech
forge script script/DeployParetoVerifiers.s.sol:DeployParetoVerifiers --rpc-url xlayer_mainnet --sender $env:DEPLOYER_ADDRESS -vvv
forge script script/DeployUniswapV2PolExecutor.s.sol:DeployUniswapV2PolExecutor --rpc-url xlayer_mainnet --sender $env:DEPLOYER_ADDRESS -vvv
forge test --match-contract '^XLayerPreLaunchRehearsalTest$' --fork-url xlayer_mainnet --fork-block-number 77934053 --evm-version cancun -vvv
forge script script/DeployXLayer.s.sol:DeployXLayer --rpc-url xlayer_mainnet --sender $env:DEPLOYER_ADDRESS -vvv
```

首轮分叉演练读取真实的 Test1、BEM 和 Registry，质押、随机性和整套接线演练中的 DEX 响应使用测试适配器。当时用 Cancun 执行链上 BEM 字节码，生产编译目标为 Paris。Registry 的 Arena 与奖池分别是一次性绑定。

## 主网 RPC 预演记录

预演固定在 X Layer 区块 `77934053`，部署账户当时余额约为 0.009974 OKB。

| 预演 | 结果 |
| --- | --- |
| PoD Mul4×6 验证器与赛道路由器 | 主网 RPC 模拟通过，估算 1,365,431 gas，约 0.00005462 OKB。 |
| Uniswap V2 POL 执行器 | 主网 RPC 模拟通过，估算 1,971,221 gas，约 0.00007885 OKB。 |
| Uniswap V2 分叉验收 | 使用主网真实 Router02、Factory、WOKB 与 BEM，隔离测试的 SIL 与资金完成两个交易对的创建及兑换，核对了 LP 到账、储备与授权清零。 |
| 整套协议的主网分叉演练 | 通过。复用真实 Registry，保留并复核 Test1 #1884 登记和 MPW 条款，接线后 `genesisStartTime=0`、`genesisLocked=false`、已释放纪元为 `0`。PoD 提交和蓝图挂牌成功，全部 SIL 留在金库。 |
| Foundry 本地回归 | 62 项通过，分叉专用用例在非分叉运行时跳过。 |
| 整套协议使用生产配置 | 已通过 Registry 字节码、管理员及链上绑定状态核验。执行在缺少 `BEM_STAKING_ADDRESS` 时停住；其他待确认输入见上表。 |

两次执行器和验证器预演独立使用同一主网快照与起始 nonce，模拟地址可能重合。正式交易须按实际签名顺序重新估算并读取回执。前述费用仅覆盖两个适配器部署脚本。

预演后在区块 `77936279` 复核，部署账户 nonce 仍为 `2`，余额为 0.009973881118694056 OKB，Registry 的 Arena、挖矿池、SIL 分红池和外部资产分红池均未绑定。静态生产构建和 42 项前端测试通过。浏览器验收覆盖 1440px 和 390px 的主网入口、模块、沙盒与白皮书，另用实际 RPC 及 TapeRelay 验证 Test1 #421。
