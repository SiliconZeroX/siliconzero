# X Layer 主网费用与适配器确认单

部署复用已有 Test1 Registry，创世时间保持 `0`。创世前流通释放为 `0 SIL`。下表价格和建池预算用于无广播预演，待负责人确认。

## 固定制程、费率与建池预算

v1.2 固定开放 180nm、130nm、55nm 和 25nm。7nm 和 2nm 始终使用黑盒许可及 IRIS 审计规则。

| 决策项 | 提案 | 计算基准 |
| --- | ---: | --- |
| 创世起始材料包 | **0.02 OKB 或 0.233 BEM** | `20_000_000_000_000_000` wei 或 `23_300_000` BEM 单位 |
| 7nm 黑盒工艺授权 | **0.04 OKB 或 0.466 BEM** | `40_000_000_000_000_000` wei 或 `46_600_000` BEM 单位 |
| 2nm 黑盒工艺授权 | **0.08 OKB 或 0.932 BEM** | `80_000_000_000_000_000` wei 或 `93_200_000` BEM 单位 |
| SIL/WOKB 初始池 | **20,000 SIL + 2 OKB** | 对应起始比价 `0.0001 OKB / SIL`。 |
| SIL/BEM 初始池 | **20,000 SIL + 23.3 BEM** | 对应起始比价 `0.001165 BEM / SIL`。 |
| 建池与后续回购执行限制 | **最小到账为刷新报价的 99%，期限 5 分钟。单次回购输入不超过对应外部资产储备的 0.5%** | 调用时设置 `minLp`、`minSilOut` 和 `deadline`。单笔大小是操作规则。 |

X Layer 区块 `78050238` 的 Uniswap V3 池 `0x2ccf8aa17f5df9fb5d51c9de12135a913ff29f7a` 确认以 BEM 和 WOKB 为两端。由池子的 `observe([3600,0])` 算得 1 小时几何均价约 `0.0858765 OKB/BEM`，即 `1 OKB ≈ 11.645 BEM`。OKX OKB/USDT 公开行情在 2026-12-09 20:33:54 UTC+8 为 81.24，按此计算外部资产预算约 **325 USDT**，另需 **40,000 枚已释放 SIL**。这些是起池输入和参考市值，SIL 尚无主网市场价格。正式建池前按当时链上时价与储备刷新。[BEM/WOKB 池](https://www.oklink.com/x-layer/address/0x2ccf8aa17f5df9fb5d51c9de12135a913ff29f7a) · [OKX 公开报价](https://www.okx.com/api/v5/market/ticker?instId=OKB-USDT)

若按提案执行，两种币各售出 100 份起始材料包即可提供相应的创世专款。SIL 配对额由日后已释放份额的持有人自愿提供。资金不足时保留专款待结算，LP 份额在成功建池后永久锁定。

## 已核验的 BEM 资格来源

部署脚本使用 TapeSwarm 质押代理 `0x255d987a9FDE29dE6Cd8517ea5877AB0Eb253776`，当前实现 `0x99417daa64864ee17e4fb3c7ffb2778724fe6444`，代币为 X Layer BEM `0x60e62efa9405d6873c5deabd4e6cc91c25363952`（8 位小数）。只读适配器 `TapeSwarmBemEligibility` 认定 `slots(account) > 0` 的活跃仓位，排除解押等待余额。上游调用失败或返回不一致时使用原价。优惠为 IRIS Pack 和 Probe 材料报价的 **20%**。[TapeSwarm 部署回执](https://www.oklink.com/x-layer/tx/0x9f794bf329ea7d858efdc706b83edad43af185e54e7326e6491d3dbb9b5d60a8)

快照区块 `78050230` 的活跃槽位、待解押和 BEM 余额均为 0，当前每槽位需要 100 BEM，开通费 0.1 OKB，退出等待 7 天并收取 1% 费用。第三方代理由其多签控制升级，同 ABI 的语义变化需要复核。SiliconZero 的资格合约不托管资产，也不调用 TapeSwarm 的质押或提款。[TapeSwarm 说明](https://x.com/Blonskr/status/2127237934940135785)

## Orand 随机回执与 IRIS 承诺

主网适配器固定使用 Orochi Orand V3 `0x6254c96c3d96653FCD4A7133Ff138F97656522B7`。官方代理、ECVRF 验证器和 epoch 读取方法均已核验。[Orand 主网部署](https://docs.orochi.network/Orand/mainnet/) · [Orand V3 源码](https://github.com/orochi-network/smart-contracts/blob/main/contracts/orand-v3/OrandProviderV3.sol)

1. 工厂与适配器做一次性绑定。由 Orand 服务提供绑定本合约、链和专用种子的 epoch 0 签名及证明。启动函数核验专用签名、经过验证的 VRF 结果及序号，然后才接受订单。
2. 每个需要随机性的工单在提交时固定唯一的未来 epoch，跳过可能在途的 epoch。经 `verifyNextEpoch` 逐轮验真，把通过完整 ECVRF 的结果与前轮及链上发布结果关联。相同未发布轮次的请求可每 10 分钟重试。24 小时内未被本合约认证的回执不阻止退款。
3. 认证黑盒工单时固定未来第 2 个区块。随机结果和这个区块的哈希共同派生公开审计种子。成功黑盒在区块哈希可用后才能结算，任意地址都可在最近 256 个区块的查询窗口内保存固定哈希。

正式运营仍需为部署后的 receiver 取得 Orochi 签发的专用 seed 证明和后续回执。适配器固定验证器、公钥和签名者。上游参数变化时受影响的新工单暂停，超时仍可按规则退款。测试网 1952 的文档地址经两条官方 RPC 读取均无合约代码。当前接入结论见 [v1.2 安全自检报告](SiliconZero-mainnet-v1.2-security-check.md)。

## 无广播预演命令

在 `contracts/` 内运行。以下命令只读执行，保留 `genesisStartTime=0`。

```powershell
$env:DEPLOYER_ADDRESS = '0xB83e1B50D38e1eB310e32e382a735371fF48b8aA'
$env:ALLOW_MAINNET_DEPLOY = 'true'
$env:ALLOW_CORE_V12_BROADCAST = 'false'
$env:EXISTING_REGISTRY_ADDRESS = '0x21f89cF1622a10E4795D689E81109B558118c09B'
$env:DEPLOY_XLAYER_ADAPTERS = 'true'
$env:STARTER_OKB_WEI = '20000000000000000'
$env:STARTER_BEM_UNITS = '23300000'
$env:LICENSE_7NM_OKB_WEI = '40000000000000000'
$env:LICENSE_2NM_OKB_WEI = '80000000000000000'
$env:LICENSE_7NM_BEM_UNITS = '46600000'
$env:LICENSE_2NM_BEM_UNITS = '93200000'

forge script script/DeployXLayer.s.sol:DeployXLayer --evm-version cancun --rpc-url xlayer_mainnet --sender $env:DEPLOYER_ADDRESS -vvv
forge test --match-contract '^XLayerPreLaunchRehearsalTest$' --evm-version cancun --fork-url xlayer_mainnet --fork-block-number 78053343 -vvv --threads 1
```

脚本在只读环境中模拟构建 TapeSwarm、Orand、Mul4×6 与 AES S-Box 验证器、Uniswap V2 POL 执行器、独立 EDA 悬赏市场和核心合约。主网预演用 Cancun EVM 兼容 BEM 和第三方模块。PQC Dilithium/NTT 仍需独立验证器。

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

脚本打印的地址均为模拟地址。正式连入前端须使用实际链上回执。
