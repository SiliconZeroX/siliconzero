import type { Locale } from "./locale";

const materials: Partial<Record<string, string>> = {
  StandardCell: "标准单元",
  PhotoMask: "光刻掩膜",
  EDACalib: "EDA 校准",
  IRISPack: "IRIS 拆解包",
  HighVoltageProbe: "高压探针",
  MetalShield: "金属护盾",
  Scrap: "废料",
};

function lookup<T>(entries: Partial<Record<string, T>>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(entries, key) ? entries[key] : undefined;
}

function materialList(list: string): string {
  return list.split(" + ").map((item) => item.replace(/^(\d+) × (\w+)$/, (_, count: string, kind: string) =>
    `${count} × ${lookup(materials, kind) ?? kind}`)).join("、");
}

function ownerName(owner: string): string {
  return owner === "operator" ? "当前操作者" : owner === "rival" ? "模拟对手" : owner;
}

const notices: Partial<Record<string, string>> = {
  "Select a valid manufacturing node.": "请选择有效的制程。",
  "Only licensed blueprints can be reused on an open-silicon node.": "授权蓝图仅可用于开放制程。",
  "Circuit metrics must be whole numbers from 1 to 10,000.": "电路参数必须为 1 至 10,000 的整数。",
  "Select an active motherboard that offers MPW slots.": "请选择开放 MPW 槽位的活跃母板。",
  "This motherboard has no available MPW slots.": "这张母板暂无可用的 MPW 槽位。",
  "Insufficient fabrication materials. Obtain one EDA Calibration or disable calibration.": "流片材料不足。请获取一份 EDA 校准或取消校准。",
  "Insufficient fabrication materials.": "流片材料不足。",
  "Choose OKB or BEM for license and MPW rental payments.": "请使用 OKB 或 BEM 支付制程授权费和 MPW 租金。",
  "Insufficient sandbox OKB or BEM for license or MPW rental.": "沙盒 OKB 或 BEM 余额不足，无法支付制程授权费或 MPW 租金。",
  "Insufficient SIL or re-forge credit.": "SIL 或重铸额度不足。",
  "No rewards settled yet. Advance 10 minutes to reach an emission epoch.": "暂无已结算奖励。将沙盒时钟向前推进 10 分钟可进入下一个发行周期。",
  "Select a shop material and a quantity between 1 and 100.": "请选择一种可购买的材料，数量须为 1 至 100。",
  "Choose a valid node and circuit design before buying fabrication materials.": "请先选择有效的制程和电路设计，再购买流片材料。",
  "You already have enough Standard Cells and Photo Masks.": "标准单元和光刻掩膜已齐备。",
  "Insufficient SIL or re-forge credit for all missing materials.": "SIL 或重铸额度不足，无法补齐全部缺料。",
  "The seven-day starter window has closed.": "为期 7 天的入门礼包领取窗口已关闭。",
  "Starter pack minted. The vault received the full payment.": "入门礼包已发放，款项已全额转入金库。",
  "Select an active blackbox chip you own.": "请选择你持有的活跃黑盒芯片。",
  "A Metal Shield is required to charge this chip.": "为该芯片充能需要一份金属护盾。",
  "Metal Shield charged.": "金属护盾已充能。",
  "Metal Shield used at the 144-hour protection cap.": "已消耗一份金属护盾，保护时长已达 144 小时上限。",
  "Select an active chip you own.": "请选择你持有的活跃芯片。",
  "Resolve the pending audit before melting this chip.": "请先完成这颗芯片正在进行的审计，再熔炼。",
  "Annealing started. Claim the backing after 72 hours.": "退火已开始，72 小时后可领取锁定的 SIL。",
  "Select your annealing chip.": "请选择你持有的退火中芯片。",
  "The 72-hour annealing cooldown is still active.": "72 小时的退火等待期尚未结束。",
  "IRIS audits require an active rival blackbox chip.": "IRIS 审计需要选择对手的活跃黑盒芯片。",
  "Reveal the existing commitment for this chip first.": "请先揭示这颗芯片已有的审计承诺。",
  "Enter the sample vector before committing.": "请先输入样本向量，再提交承诺。",
  "An active eligible motherboard ticket is required. Used tickets refresh after 24 hours.": "需要符合条件的活跃母板免费票。已使用的免费票在 24 小时后刷新。",
  "The motherboard ticket will refresh after 24 hours.": "母板免费票将在 24 小时后刷新。",
  "An IRIS Pack or a free ticket is required.": "需要 IRIS 拆解包或免费票。",
  "Commitment recorded. Reveal the same vector after one second.": "审计承诺已记录，请在 1 秒后揭示同一个向量。",
  "Select a pending IRIS commitment.": "请选择待揭示的 IRIS 审计承诺。",
  "Wait one sandbox second before revealing.": "请等待 1 沙盒秒后再揭示。",
  "Reveal a vector that matches the recorded commitment.": "请输入与已记录承诺匹配的向量。",
  "The one-hour release window expired.": "1 小时的揭示窗口已结束。",
  "IRIS audit missed the sample signature.": "IRIS 审计未匹配样本签名。",
  "No audit credit has vested yet.": "暂无已解锁的审计奖励。",
  "Select a running rival sandbox chip.": "请选择沙盒对手正在运行的芯片。",
  "This sample already has a live 24-hour allocation override.": "该样本已处于为期 24 小时的奖励重分配状态。",
  "Purchase or equip a High-Voltage Probe first.": "请先购买或装备高压探针。",
  "Enter the sample probe response.": "请输入探针样本的响应。",
  "Probe missed. The sample allocation was unchanged.": "探针验证未通过，样本的奖励分配保持原状。",
  "25% of the sample's next 24 hours of mining credits are assigned to you.": "该样本未来 24 小时的 25% 挖矿奖励将分配给你。",
  "Select your chip with an active allocation override.": "请选择你持有且处于奖励重分配状态的芯片。",
  "Allocation restored. The patch fee was burned.": "奖励分配已恢复，修补费用已销毁。",
  "All three sample metrics must fall inside the track reference box.": "样本的三个指标都必须在赛道的参考范围内。",
  "This sample fingerprint or metric tuple was already recorded.": "该样本指纹或这组指标已记录。",
  "The candidate must improve at least one frontier point without increasing any of its metrics.": "候选电路必须至少改善一个前沿点的一项指标，且其余指标不能升高。",
  "The candidate must add positive three-dimensional hypervolume.": "候选电路必须增加三维超体积。",
  "Select a known verification track.": "请选择有效的验证赛道。",
  "Select an unlicensed blueprint.": "请选择尚未取得授权的蓝图。",
  "Insufficient SIL for a blueprint license.": "SIL 余额不足，无法购买蓝图授权。",
  "Blueprint licensed. Select it when fabricating an open-silicon chip.": "蓝图已授权，可在开放制程流片时选用。",
  "Select a verified frontier design and set a price of at least 1 SIL.": "请选择已验证的前沿设计，并设置至少 1 SIL 的价格。",
  "This design already has an IP listing.": "该设计已在 IP 市场上架。",
  "Blueprint published in the sandbox IP catalog.": "蓝图已在沙盒 IP 市场上架。",
  "The vault has no undistributed receipts.": "金库暂无待分配收入。",
  "Sandbox swap liquidity is too low to settle both assets.": "沙盒兑换流动性不足，无法结算这两种资产。",
  "Vault receipts settled against the sandbox pools.": "金库收入已分配至沙盒对应资金池。",
  "An active registered motherboard is required to claim dividends.": "领取分红需要已注册且活跃的母板。",
  "No settled external dividends to claim.": "暂无可领取的外部分红。",
  "Vault dividends credited to the sandbox wallet.": "金库分红已发放到沙盒钱包。",
  "Replay a solver fixture or submit a verified frontier improvement first.": "请先重放一个求解器样本，或提交已验证的前沿优化结果。",
  "This sample bounty was already routed.": "该样本的悬赏已发放。",
  "The simulated external bounty reserve is empty.": "模拟外部悬赏储备已用完。",
  "Advance by 1 second to 366 days.": "请输入 1 秒至 366 天的推进时长。",
  "1,000 demo SIL added to your wallet.": "钱包已收到 1,000 测试 SIL。",
  "Only the current simulated NFT owner can register this motherboard.": "仅当前模拟 NFT 持有人可注册这张母板。",
  "Motherboard deactivated. The simulated NFT remains in your wallet.": "母板已停用，模拟 NFT 仍在你的钱包中。",
  "Motherboard already active in the sandbox.": "这张母板在沙盒中已处于活跃状态。",
  "Motherboard active. No NFT transfer or lockup occurred.": "母板已激活，NFT 继续由当前钱包持有并可自由转移。",
  "Transfer the sample to the rival before activating their listing.": "请先将模拟母板转给对手，再激活其租赁挂单。",
  "Simulated landlord listing is active. A tenant can now mount a chip.": "模拟房东的租赁挂单已启用，租户可以挂载芯片。",
  "Staking requires 10 demo BEM.": "质押需要 10 测试 BEM。",
  "20% IRIS and Probe discount enabled.": "IRIS 拆解包和高压探针已享八折优惠。",
  "Sandbox BEM unlocked.": "沙盒 BEM 已解锁。",
  "Crafting requires three Scrap.": "合成需要三份废料。",
  "1 EDA Calibration crafted from 3 Scrap.": "已用 3 份废料合成 1 份 EDA 校准。",
  "Select an active chip without a pending defender drill.": "请选择一颗当前无需执行防守演练的活跃芯片。",
  "Defender drill loaded. Patch the chip or wait for the sample override to expire.": "防守演练已载入。请修补芯片，或等待样本的奖励重分配状态结束。",
  "Quantum crisis simulation active.": "量子危机模拟已启动。",
  "Standard track weights resumed.": "验证赛道已恢复标准权重。",
  "Register the live motherboard owner before changing its slots.": "请先注册母板的当前持有人，再调整槽位。",
  "Set the rental royalty between 10% and 15%.": "请将租赁抽成设置为 10% 至 15%。",
  "Motherboard rental settings saved.": "母板租赁设置已保存。",
  "Activate your motherboard to vote in the one-board sandbox council.": "请先激活母板，再参与沙盒委员会投票。",
  "Vote for the next adjacent node on the manufacturing ladder.": "请为制程阶梯上的相邻下一节点投票。",
};

type TextRule = readonly [RegExp, (...values: string[]) => string];

function translatedText(text: string, rules: readonly TextRule[]): string {
  for (const [pattern, translate] of rules) {
    const match = pattern.exec(text);
    if (match) return translate(...match.slice(1));
  }
  return text;
}

const noticeRules: readonly TextRule[] = [
  [/^Insufficient sandbox (OKB|BEM)( for license or MPW rental)?\.$/, (asset, rental) =>
    `沙盒 ${asset} 余额不足${rental ? "，无法支付制程授权费或 MPW 租金" : ""}。`],
  [/^Purchased (.+?)\.( The materials are ready for fabrication\.)?$/, (items, ready) =>
    `已购买 ${materialList(items)}。${ready ? "流片所需材料已就绪。" : ""}`],
  [/^Fabricated (\S+) with (.+) SIL backing\.$/, (id, sil) => `已流片 ${id}，锁定 ${sil} SIL。`],
  [/^Yield missed \((.+)\)\. Recovered one Scrap\.$/, (roll) => `本次流片未通过良率检验（${roll}），已回收 1 份废料。`],
  [/^Reclaimed (.+) SIL as fabrication credit\.$/, (sil) => `已回收 ${sil} SIL 作为流片重铸额度。`],
  [/^Withdrew (.+) SIL after the 15% burn\.$/, (sil) => `扣除并销毁 15% 后，已提取 ${sil} SIL。`],
  [/^Withdrew (.+) SIL with zero burn\.$/, (sil) => `已提取 ${sil} SIL，销毁费用为零。`],
  [/^(\d+) × IRIS Pack required for this audit\.$/, (count) => `此次审计需要 ${count} 份 IRIS 拆解包。`],
  [/^This audit requires (.+) SIL from your wallet\.$/, (sil) => `此次审计需要从钱包支付 ${sil} SIL。`],
  [/^Sample isolated\. (.+) SIL vests linearly over 72 hours\.$/, (sil) => `样本已隔离，${sil} SIL 将在 72 小时内线性解锁。`],
  [/^Claimed (.+) SIL in vested audit credit\.$/, (sil) => `已领取 ${sil} SIL 已解锁审计奖励。`],
  [/^Claimed (.+) SIL\.$/, (sil) => `已领取 ${sil} SIL。`],
  [/^Patching requires (.+) SIL\.$/, (sil) => `修补芯片需要 ${sil} SIL。`],
  [/^Frontier hypervolume increased by (.+)\. (.+) SIL credited\.$/, (volume, sil) => `前沿超体积增加 ${volume}，已发放 ${sil} SIL。`],
  [/^Sandbox receipt (\S+) settled\.$/, (reference) => `沙盒收据 ${reference} 已结算。`],
  [/^Sandbox clock advanced by (.+) seconds\.$/, (seconds) => `沙盒时钟已向前推进 ${seconds} 秒。`],
  [/^Sample ownership changed to (\w+)\. Fresh registration is required\.$/, (owner) => `样本所有权已移交给${ownerName(owner)}，需要重新注册。`],
  [/^Open-Silicon redline migrated to (\S+)\.$/, (node) => `开放制程界线已移至 ${node}。`],
];

export function sandboxNoticeText(message: string, locale: Locale): string {
  return locale === "zh" ? lookup(notices, message) ?? translatedText(message, noticeRules) : message;
}

const eventTypes: Partial<Record<string, string>> = {
  GENESIS: "沙盒创世",
  CLAIM: "奖励领取",
  MATERIALS: "材料采购",
  "GENESIS PACK": "创世礼包",
  "YIELD MISS": "未通过良率检验",
  "FAB COMPLETE": "流片完成",
  "METAL SHIELD": "金属护盾",
  ANNEALING: "退火中",
  "RE-FORGE": "重铸",
  "INSTANT MELT": "即时熔炼",
  "BACKING CLAIM": "提取锁定资金",
  "IRIS COMMIT": "IRIS 提交承诺",
  "IRIS MISS": "IRIS 未匹配",
  "IRIS VERIFIED": "IRIS 验证通过",
  "AUDIT CLAIM": "领取审计奖励",
  "PROBE MISS": "探针未匹配",
  "PROBE VERIFIED": "探针验证通过",
  "PATCH APPLIED": "已修补",
  "PARETO VERIFIED": "Pareto 验证通过",
  "IP LICENSE": "IP 授权",
  "IP LISTED": "IP 上架",
  "VAULT SETTLED": "金库结算",
  "DIVIDEND CLAIM": "分红领取",
  "SWARM RECEIPT": "外部悬赏收据",
  FAUCET: "领取测试币",
  "TCT1 ACTIVE": "TCT1 激活",
  "TCT1 TRANSFER": "TCT1 转移",
  "MPW LISTED": "MPW 上架",
  "BEM STAKING": "BEM 质押",
  CRAFT: "材料合成",
  "DEFENDER DRILL": "防守演练",
  "TRACK WEIGHT": "赛道权重",
  "MPW CONFIG": "MPW 设置",
  "REDLINE VOTE": "制程界线投票",
};

function auditPayment(payment: string): string {
  if (payment === "free Test1 ticket") return "Test1 免费票";
  return payment.replace(/^(\d+) × IRIS Pack and (.+) SIL$/, (_, packs: string, sil: string) => `${packs} 份 IRIS 拆解包及 ${sil} SIL`);
}

const eventDetails: Partial<Record<string, readonly TextRule[]>> = {
  GENESIS: [
    [/^Sandbox initialized · synthetic Test1 motherboard (#\d+) activated\.$/, (id) => `沙盒已初始化，模拟 Test1 母板 ${id} 已激活。`],
  ],
  CLAIM: [
    [/^Settled (.+?) SIL in rewards(?:, including (.+) SIL in Test1 dividends)?\.$/, (sil, dividend) =>
      `已结算 ${sil} SIL 奖励${dividend ? `，其中 Test1 分红为 ${dividend} SIL` : ""}。`],
  ],
  MATERIALS: [
    [/^Auto-bought (.+) for (.+?) SIL(?: for (\S+))?\.$/, (items, sil, id) =>
      `${id ? `为 ${id}` : ""}自动补购 ${materialList(items)}，共计 ${sil} SIL。`],
    [/^(.+) for (.+) SIL\.$/, (items, sil) => `已购买 ${materialList(items)}，共计 ${sil} SIL。`],
  ],
  "GENESIS PACK": [
    [/^(.+) (OKB|BEM) forwarded to the vault · 4 Standard Cells and 1 Photo Mask received\.$/, (value, asset) =>
      `已支付 ${value} ${asset} 至金库，收到 4 个标准单元和 1 张光刻掩膜。`],
  ],
  "YIELD MISS": [
    [/^(\S+) sample returned Scrap · 30% burn \/ 45% active TCT1 dividend pool \/ 25% Pareto\.$/, (node) =>
      `${node} 流片回收 1 份废料，费用的 30% 销毁、45% 进入活跃 TCT1 分红池、25% 进入 Pareto 奖励池。`],
  ],
  "FAB COMPLETE": [
    [/^(\S+) · (\d+) gates(?: · MPW (#\d+))? · (\d+)% backing \((.+) SIL\) · (.+) SIL to the active TCT1 dividend pool\.$/,
      (node, gates, board, backing, locked, dividend) =>
        `${node} 制程 · ${gates} 门${board ? ` · MPW ${board}` : ""} · 锁定 ${backing}%（${locked} SIL）· ${dividend} SIL 进入活跃 TCT1 分红池。`],
  ],
  "METAL SHIELD": [
    [/^(.+) used 1 Metal Shield · (.+) hours of protection remaining\.$/, (chip, hours) => `${chip} 已消耗 1 份金属护盾，剩余保护时长 ${hours} 小时。`],
  ],
  ANNEALING: [
    [/^(\S+) stopped mining · (.+) SIL unlocks after 72 hours\.$/, (id, sil) => `${id} 已停止挖矿，${sil} SIL 将在 72 小时后解锁。`],
  ],
  "RE-FORGE": [
    [/^(\S+) · (.+) SIL returned as internal credit\.$/, (id, sil) => `${id} 的 ${sil} SIL 已退回为内部重铸额度。`],
  ],
  "INSTANT MELT": [
    [/^(\S+) · (.+) SIL withdrawn · (.+) SIL burned\.$/, (id, payout, burn) => `${id} 已提取 ${payout} SIL，销毁 ${burn} SIL。`],
  ],
  "BACKING CLAIM": [
    [/^Returned (.+) SIL from (\S+)\.$/, (sil, id) => `已从 ${id} 提取 ${sil} SIL。`],
  ],
  "IRIS COMMIT": [
    [/^(\S+) committed (\S+) against the (.+) sample(?: · (.+))?\.$/, (id, commitment, chip, payment) =>
      `${id} 已提交针对 ${chip} 样本的承诺 ${commitment}${payment ? ` · 支付 ${auditPayment(payment)}` : ""}。`],
  ],
  "IRIS MISS": [
    [/^(.+) sample did not match · (.+) SIL to defender \/ (.+) SIL burned\.$/, (chip, defender, burn) =>
      `${chip} 样本未匹配，防守方收到 ${defender} SIL，销毁 ${burn} SIL。`],
  ],
  "IRIS VERIFIED": [
    [/^(.+) isolated · (.+) SIL starts 72-hour linear vesting · (.+) SIL to the active TCT1 dividend pool\.$/, (chip, bounty, dividend) =>
      `${chip} 已隔离，${bounty} SIL 开始在 72 小时内线性解锁，${dividend} SIL 进入活跃 TCT1 分红池。`],
  ],
  "AUDIT CLAIM": noticeRules,
  "PROBE MISS": [
    [/^(.+) sample response did not match\. Defender received (.+) SIL\.$/, (chip, sil) => `${chip} 的样本响应未匹配，防守方收到 ${sil} SIL。`],
  ],
  "PROBE VERIFIED": [
    [/^(.+) sample allocates 25% of future credits for 24 hours\.$/, (chip) => `${chip} 样本已改为分配未来 24 小时内 25% 的挖矿奖励。`],
  ],
  "PATCH APPLIED": [
    [/^(.+) allocation restored immediately\.$/, (chip) => `${chip} 的奖励分配已即时恢复。`],
  ],
  "PARETO VERIFIED": [
    [/^(.+) · (\d+) gates \/ (\d+) depth \/ (\d+) area · ΔHV \+(.+) · (.+) SIL \((\d+)×\)\.$/, (title, gates, depth, area, volume, sil, weight) =>
      `${title} · ${gates} 门／深度 ${depth}／面积 ${area} · ΔHV +${volume} · 奖励 ${sil} SIL（${weight}×）。`],
  ],
  "IP LICENSE": [
    [/^(.+) · (.+) SIL royalty \/ (.+) SIL burn \/ (.+) SIL pool\.$/, (title, royalty, burn, pool) =>
      `${title} · 授权收入 ${royalty} SIL／销毁 ${burn} SIL／资金池 ${pool} SIL。`],
  ],
  "IP LISTED": [
    [/^(.+) entered the catalog at (.+) SIL\.$/, (title, sil) => `${title} 已在 IP 市场上架，定价 ${sil} SIL。`],
  ],
  "VAULT SETTLED": [
    [/^(.+) · 50% buyback \/ 30% POL \/ 20% live board dividend\.$/, (assets) => `已结算 ${assets}，其中 50% 用于回购、30% 用于协议自有流动性、20% 用于活跃母板分红。`],
  ],
  "DIVIDEND CLAIM": [
    [/^(.+) claimed by the live motherboard owner\.$/, (assets) => `活跃母板持有人已领取 ${assets}。`],
  ],
  "SWARM RECEIPT": [
    [/^(\S+) · (\d+) demo BEM routed to the vault\.$/, (reference, bem) => `收据 ${reference} · ${bem} 测试 BEM 已转入金库。`],
  ],
  FAUCET: [
    [/^1,000 demonstration SIL credited to the sandbox wallet\.$/, () => "沙盒钱包已收到 1,000 测试 SIL。"],
  ],
  "TCT1 ACTIVE": [
    [/^Motherboard (#\d+) registered using a simulated ownerOf check\.$/, (id) => `母板 ${id} 已通过模拟 ownerOf 验证并注册。`],
  ],
  "TCT1 TRANSFER": [
    [/^Simulated owner changed to (\w+); the old registration was cleared and unclaimed rewards returned to their pools\.$/,
      (owner) => `模拟持有人已变更为${ownerName(owner)}，原注册已清除，未领取的奖励已退回各自的资金池。`],
  ],
  "MPW LISTED": [
    [/^The demo landlord registered their newly acquired motherboard and opened rental slots\.$/, () => "模拟房东已注册刚取得的母板并开放租赁槽位。"],
  ],
  "BEM STAKING": [
    [/^Locked 10 sandbox BEM for the demo discount\.$/, () => "已锁定 10 沙盒 BEM 以启用折扣。"],
    [/^Returned 10 sandbox BEM to the wallet\.$/, () => "已向钱包返还 10 沙盒 BEM。"],
  ],
  CRAFT: [
    [/^3 Scrap recycled into 1 EDA Calibration\.$/, () => "已用 3 份废料合成 1 份 EDA 校准。"],
  ],
  "DEFENDER DRILL": [
    [/^Loaded a sample allocation override for (.+)\.$/, (chip) => `已为 ${chip} 启用模拟奖励重分配演练。`],
  ],
  "TRACK WEIGHT": [
    [/^2× emergency weight enabled for PQC and signer tracks\.$/, () => "PQC 和签名器赛道已启用 2× 应急权重。"],
    [/^Standard verification weights restored\.$/, () => "已恢复标准验证权重。"],
  ],
  "MPW CONFIG": [
    [/^Rental slots (opened|closed) at (.+)% mining royalty\.$/, (status, royalty) => `租赁槽位已${status === "opened" ? "开放" : "关闭"}，挖矿抽成为 ${royalty}%。`],
  ],
  "REDLINE VOTE": [
    [/^The one-board sandbox council migrated the Open-Silicon redline to (\S+)\.$/, (node) => `沙盒委员会已将开放制程界线移至 ${node}。`],
  ],
};

export function sandboxLogText(log: { type: string; detail: string }, locale: Locale): { type: string; detail: string } {
  if (locale === "en") return log;
  const rules = lookup(eventDetails, log.type);
  return { type: lookup(eventTypes, log.type) ?? log.type, detail: rules ? translatedText(log.detail, rules) : log.detail };
}
