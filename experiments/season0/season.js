// Offline only. Never request wallet access or perform remote calls.
// Credit amounts are integer thousandths. Health is measured in hundredths of standard days.
(function (root) {
  'use strict'
  const recipes = {
    A: { name: '180nm · S', gates: 16, base: 40, supplies: 20, rate: 100, days: 45 },
    S: { name: '25nm · S', gates: 112, base: 220, supplies: 85, rate: 320, days: 120 },
    M: { name: '25nm · M', gates: 224, base: 440, supplies: 127, rate: 625.6, days: 120 }
  }
  const power = [
    { name: '停机', speed: 0, wear: 0, heat: -3, cost: 0 },
    { name: '低功耗', speed: 0.78, wear: 68, heat: -3, cost: 0.12 },
    { name: '标准', speed: 1, wear: 100, heat: -2, cost: 0.20 },
    { name: '高性能', speed: 1.25, wear: 145, heat: 1, cost: 0.46 },
    { name: '极限', speed: 1.55, wear: 230, heat: 3, cost: 1.05 }
  ]
  const roles = ['单卡工厂', '无板买家', '多卡工厂']
  const events = {
    start: '工单开工', commission: '发布代工', new: '芯片出厂', deliver: '代工交付', failure: '故障退单',
    repair: '检修开始', restored: '检修完成', list: '设备挂牌', unlist: '解除挂牌', sell: '二手成交',
    gift: '直接转让', anneal: '退火开始', redeem: '回收完成', work: '运行产出', rent: '租金划付',
    design: '发布设计任务', commit: '提交方案', grant: '设计验收', license: 'IP 授权', refund: '撤单退款',
    mode: '切换功耗', throttle: '自动降档', open: '开放槽位', closed: '关闭新租单', idle: '预算不足停机',
    expired: '到期停产', seller: '卖方收款', buyer: '接受转让'
  }
  function requireThat(ok, text) { if (!ok) throw Error(text) }
  function quote(key, generation = 1) {
    requireThat(Object.hasOwn(recipes, key) && [1, 2].includes(generation), '不支持该规格')
    const r = recipes[key], factor = generation === 1 ? 1 : 1.15
    const price = Math.round((r.base * factor + r.supplies) * 1000)
    return { ...r, rate: +(r.rate * factor).toFixed(2), key, generation, price,
      backing: Math.round(r.base * factor * 600), repairFee: Math.round(price * 0.07) }
  }
  function fresh() {
    return { day: 1, seq: 1, funds: [2500000, 2500000, 2500000], treasury: 5000000, burned: 0, fees: 0,
      boards: [{ actor: 0, slots: 1, rent: true }, { actor: 2, slots: 2, rent: true }, { actor: 2, slots: 1, rent: true }],
      chips: [], requests: [], jobs: [], logs: [] }
  }
  function total(s) {
    const sum = (arr, key) => arr.reduce((v, x) => v + x[key], 0)
    return s.funds.reduce((a, b) => a + b, 0) + s.treasury + s.burned + s.fees +
      sum(s.jobs, 'price') + sum(s.requests, 'hold') + sum(s.chips, 'backing')
  }
  function occupied(s, board) { return s.jobs.filter(j => j.board === board).length }
  function check(s) {
    requireThat(s.funds.length === roles.length &&
      [...s.funds, s.treasury, s.burned, s.fees, ...s.chips.map(c => c.backing),
        ...s.requests.map(o => o.hold), ...s.jobs.map(j => j.price)].every(v => Number.isSafeInteger(v) && v >= 0) &&
      total(s) === 12500000, '试验账本未对平')
    requireThat(s.boards.every((b, i) => occupied(s, i) <= b.slots), '槽位超限')
    requireThat(s.chips.every(c => c.health >= 0 && c.health <= 100 * c.days && c.heat >= 0 &&
      c.heat <= 6 && c.owner >= 0 && c.owner < roles.length), '芯片状态异常')
    return true
  }
  function log(s, type, actor, id, amount = 0) {
    s.logs.push({ day: s.day, type, actor, id, amount })
  }
  function charge(s, a, price) {
    requireThat(Number.isSafeInteger(price) && price > 0 && s.funds[a] >= price, '试验点不足或金额无效')
    s.funds[a] -= price
  }
  function select(arr, id) {
    const item = arr.find(c => c.id === id)
    requireThat(item, '找不到这项记录')
    return item
  }
  function open(c) { return !c.sale && !c.annealing && !c.fixing && !c.closed }
  function makeChip(s, job) {
    const c = { ...job, owner: job.customer, birth: s.day, health: job.days * 100, repaired: false, heat: 0,
      mode: 2, sale: null, fixing: false, closed: false, annealing: 0, earnings: 0 }
    s.chips.push(c)
    log(s, 'new', c.owner, c.id)
  }
  function advanceMachine(c) {
    if (c.fixing) {
      c.health += c.days * 20
      c.fixing = false
      c.heat = Math.max(0, c.heat - 3)
      return { restored: true, cost: 0, output: 0 }
    }
    const throttle = c.heat + power[c.mode].heat > 6
    if (throttle) c.mode = 2
    const p = power[c.mode]
    const t = p.wear ? Math.min(1, c.health / p.wear) : 0
    const cost = Math.ceil((c.price - c.backing) / c.days * p.cost * t)
    // A fixed toy productivity budget. Never interpreted as SIL emissions.
    const output = Math.floor(12 * c.rate * p.speed * t)
    c.heat = Math.max(0, c.heat + p.heat)
    c.health = Math.max(0, c.health - p.wear)
    if (!c.health) c.mode = 0
    return { cost, output, throttle }
  }
  function beginRepair(c) {
    requireThat(open(c) && !c.repaired && c.health > 0 && c.health <= c.days * 40, '健康度需在 0–40% 之间，每枚仅修一次')
    c.repaired = true
    c.fixing = true
  }
  function refund(s, r) {
    s.funds[r.actor] += r.hold
    log(s, 'refund', r.actor, r.id, r.hold)
    r.status = 'refunded'
    r.hold = 0
  }
  function tick(s) {
    for (const c of s.chips) {
      if (c.closed) continue
      const a = c.owner
      if (c.annealing) {
        if (c.annealing === s.day + 1) {
          s.funds[a] += c.backing
          log(s, 'redeem', a, c.id, c.backing)
          c.backing = c.annealing = 0
          c.closed = true
        }
        continue
      }
      if (c.sale) {
        if (c.sale.until <= s.day + 1) {
          c.sale = null
          log(s, 'unlist', a, c.id)
        }
        continue
      }
      if (!c.health) continue
      const copy = { ...c }
      let result = advanceMachine(copy)
      if (result.cost > s.funds[a] || result.output > s.treasury) {
        c.mode = 0
        c.heat = Math.max(0, c.heat - 3)
        log(s, 'idle', a, c.id)
        continue
      }
      Object.assign(c, copy)
      if (result.restored) log(s, 'restored', a, c.id)
      if (result.throttle) log(s, 'throttle', a, c.id)
      if (result.output) {
        s.funds[a] -= result.cost
        s.burned += result.cost
        s.treasury -= result.output
        const rent = c.landlord === null ? 0 : Math.floor(result.output / 10)
        if (rent) {
          s.funds[c.landlord] += rent
          log(s, 'rent', c.landlord, c.id, rent)
        }
        s.funds[a] += result.output - rent
        c.earnings += result.output - rent - result.cost
        log(s, 'work', a, c.id, result.output - rent - result.cost)
      }
    }
    s.day++
    for (const c of s.chips) {
      if (c.closed || c.annealing || !c.health || s.day - c.birth < 540) continue
      c.mode = 0
      c.health = 0
      c.sale = null
      c.fixing = false
      log(s, 'expired', c.owner, c.id)
    }
    for (const job of s.jobs) {
      if (job.ready > s.day) continue
      const r = job.request ? select(s.requests, job.request) : null
      if (job.fault) {
        // Declared delivery timeout fixture, not a probabilistic failure or a voluntary cancellation.
        if (r) refund(s, r)
        s.funds[job.maker] += job.price
        log(s, 'failure', job.maker, job.id, job.price)
      } else {
        if (r) {
          s.funds[job.maker] += r.hold
          log(s, 'deliver', job.maker, r.id, r.hold)
          r.hold = 0
          r.status = 'done'
        }
        s.burned += job.price - job.backing
        makeChip(s, job)
      }
    }
    s.jobs = s.jobs.filter(j => j.ready > s.day)
    for (const r of s.requests) if (r.status === 'open' && r.expiry <= s.day) refund(s, r)
  }
  // Tiny educational EDA brief. Check all four truth-table rows using only two-input NAND gates.
  function verifyDesign(net) {
    if (typeof net !== 'string') return false
    const lines = net.trim().split(';')
    if (lines.length < 1 || lines.length > 4) return false
    const nodes = [12, 10]
    for (const line of lines) {
      const pair = line.trim().match(/^([0-5])\s*,\s*([0-5])$/)
      if (!pair || +pair[1] >= nodes.length || +pair[2] >= nodes.length) return false
      nodes.push(15 & ~(nodes[+pair[1]] & nodes[+pair[2]]))
    }
    return nodes.at(-1) === 6
  }
  function act(old, a, cmd, o = {}) {
    requireThat(Number.isInteger(a) && a >= 0 && a < roles.length, '账户无效')
    const s = structuredClone(old)
    switch (cmd) {
      case 'advance':
        requireThat([1, 7, 28].includes(o.days), '步长无效')
        for (let i = 0; i < o.days; i++) tick(s)
        break
      case 'toggle': {
        const b = s.boards[o.board]
        requireThat(b?.actor === a, '仅限主板所有人')
        b.rent = !b.rent
        log(s, b.rent ? 'open' : 'closed', a, o.board + 1)
        break
      }
      case 'commission':
      case 'design': {
        const q = cmd === 'commission' ? quote(o.key, 1) : {}
        charge(s, a, o.amount)
        const id = s.seq++
        s.requests.push({ ...q, kind: cmd, id, actor: a, hold: o.amount, status: 'open', expiry: s.day + 7, commits: {}, licenses: [] })
        log(s, cmd, a, id, o.amount)
        break
      }
      case 'cancel': {
        const r = select(s.requests, o.id)
        requireThat(r.actor === a && r.status === 'open' && !Object.keys(r.commits).length, '订单已锁定或无权取消')
        refund(s, r)
        break
      }
      case 'make': {
        const r = o.id ? select(s.requests, o.id) : null
        if (r) {
          requireThat(r.kind === 'commission' && r.status === 'open' && r.actor !== a, '不能承接该订单')
          r.status = 'making'
        }
        const b = s.boards[o.board]
        requireThat(b && Number.isInteger(o.board) && (b.actor === a || b.rent) && occupied(s, o.board) < b.slots, '槽位不可用')
        requireThat(!r || b.actor === a, '代工必须使用自有槽，不能向买家附加租金')
        const q = r ? quote(r.key) : quote(o.key, o.generation)
        requireThat(q.generation === 1 || s.day > 180, '新代际尚未开放')
        charge(s, a, q.price)
        const id = s.seq++
        s.jobs.push({ ...q, id, maker: a, customer: r ? r.actor : a, request: r?.id, board: o.board,
          landlord: b.actor === a ? null : b.actor, ready: s.day + 1, fault: !!o.fault })
        log(s, 'start', a, id, q.price)
        break
      }
      case 'commit':
      case 'reveal':
      case 'license': {
        const r = select(s.requests, o.id)
        requireThat(r.kind === 'design', '并非设计任务')
        if (cmd === 'license') {
          requireThat(r.status === 'done' && r.solver !== a && !r.licenses.includes(a), '授权不可用')
          charge(s, a, 20000)
          r.licenses.push(a)
          s.funds[r.solver] += 16000
          s.fees += 3000
          s.burned += 1000
          log(s, cmd, a, r.id, 20000)
        } else {
          requireThat(r.actor !== a && r.status === 'open', '设计任务不可用')
          if (cmd === 'commit') {
            requireThat(typeof o.net === 'string' && o.net.length <= 80 && !r.commits[a], '重复提交或输入过长')
            // Plain local proposal saved for a match on the following day. Not a cryptographic commitment.
            r.commits[a] = { day: s.day, net: o.net }
            log(s, cmd, a, r.id)
          } else {
            const proof = r.commits[a]
            requireThat(proof && s.day > proof.day && o.net === proof.net && verifyDesign(o.net), '需隔日提交同一网表，且四行真值均须通过')
            const solver = Math.floor(r.hold * 85 / 100)
            s.funds[a] += solver
            s.fees += r.hold - solver
            r.status = 'done'
            r.solver = a
            r.net = o.net
            r.hold = 0
            log(s, 'grant', a, r.id, solver)
          }
        }
        break
      }
      default: {
        const c = select(s.chips, o.id)
        const holder = c.owner
        if (cmd === 'buy') {
          requireThat(c.sale && c.sale.price === o.amount && c.sale.serial === o.serial && a !== holder, '挂单失效或报价已变')
          charge(s, a, o.amount)
          const fee = Math.floor(o.amount / 100)
          s.funds[holder] += o.amount - fee
          s.burned += fee
          c.sale = null
          c.owner = a
          log(s, 'sell', a, c.id, o.amount)
          log(s, 'seller', holder, c.id, o.amount - fee)
        } else {
          requireThat(holder === a, '仅限当前所有者')
          if (cmd === 'unlist') {
            requireThat(c.sale, '没有挂单')
            c.sale = null
          } else {
            requireThat(open(c), '设备已锁定')
            if (cmd === 'gift') {
              requireThat(Number.isInteger(o.to) && o.to !== a && roles[o.to], '接收人无效')
              c.owner = o.to
              log(s, 'buyer', o.to, c.id)
            } else if (cmd === 'anneal') {
              c.mode = 0
              c.annealing = s.day + 3
            } else {
              requireThat(c.health > 0, '健康耗尽，仅可转让回收权或退役')
              if (cmd === 'mode') {
                requireThat(Number.isInteger(o.mode) && power[o.mode] && c.heat + power[o.mode].heat <= 6, '热量过高，先降低功耗')
                c.mode = o.mode
              } else if (cmd === 'repair') {
                requireThat(s.day + 1 - c.birth < 540, '已无法在到期前完成维修')
                beginRepair(c)
                charge(s, a, c.repairFee)
                s.burned += c.repairFee
              } else if (cmd === 'list') {
                requireThat(Number.isSafeInteger(o.amount) && o.amount > 0 && o.amount <= 12500000, '挂单价无效')
                c.sale = { price: o.amount, until: Math.min(c.birth + 540, s.day + 3), serial: s.seq++ }
                c.mode = 0
              } else throw Error('未知操作')
            }
          }
          log(s, cmd, a, c.id, cmd === 'repair' ? c.repairFee : 0)
        }
      }
    }
    check(s)
    return s
  }
  function weekly(s) {
    const weeks = []
    for (let d = 1; d <= s.day; d += 7) {
      const list = s.logs.filter(x => x.day >= d && x.day < d + 7)
      const count = type => list.filter(x => x.type === type).length
      const buyers = list.filter(x => x.type === 'sell')
      weeks.push({ week: weeks.length + 1, days: d + '–' + Math.min(d + 6, s.day), starts: count('start'),
        delivered: count('new'), commissions: count('deliver'), sales: buyers.length,
        buyers: new Set(buyers.map(b => b.actor)).size, turnover: buyers.reduce((sum, b) => sum + b.amount, 0) / 1000,
        repairs: count('repair'), throttles: count('throttle'), refunds: count('refund'), designs: count('grant') })
    }
    return weeks
  }
  function lab() {
    const q = quote('S')
    return { sample: { ...q, repaired: false, health: q.days * 35, heat: 0, mode: 2 }, budget: 200000,
      iris: { hunter: 100, locks: 190, dividends: 0, sink: 0, target: 0, phase: 'idle' } }
  }
  function experiment(old, cmd, opt = {}) {
    const s = structuredClone(old)
    const t = s.iris
    if (cmd === 'repair') {
      beginRepair(s.sample)
      s.budget -= s.sample.repairFee
    } else if (cmd === 'tick') {
      const r = advanceMachine(s.sample)
      s.budget += r.output - r.cost
    } else if (cmd === 'challenge') {
      requireThat(t.phase === 'idle' && [0, 1, 2].includes(opt.target) && [0, 1, 2].includes(opt.pick), '演练已开启或选区无效')
      const cost = opt.shield ? 40 : 20
      t.hunter -= cost
      t.sink += cost
      t.phase = 'locked'
      t.target = opt.target
      t.pick = opt.pick
    } else if (cmd === 'resolve') {
      requireThat(t.phase === 'locked', '请先选定区域')
      t.phase = t.pick === t.target ? 'won' : 'lost'
      if (t.phase === 'won') {
        t.hunter += 95
        t.dividends += 57
        t.sink += 38
        t.locks = 0
      }
    } else throw Error('未知演练')
    return s
  }
  // Restore from commands only. Do not trust imported balances, IDs or an edited view.
  function replay(log) {
    requireThat(Array.isArray(log) && log.length <= 10000, '存档记录无效')
    let s = fresh()
    for (const cmd of log) {
      requireThat(Array.isArray(cmd) && cmd.length === 3, '存档格式异常')
      const [who, name, opt] = cmd
      requireThat(typeof name === 'string' && opt && typeof opt === 'object' && !Array.isArray(opt), '存档操作异常')
      for (const [k, v] of Object.entries(opt)) {
        const valid = k === 'key' ? ['A','S','M'].includes(v)
          : k === 'net' ? typeof v === 'string' && v.length <= 80
          : k === 'fault' ? typeof v === 'boolean'
          : ['id','mode','amount','serial','days','board','generation','to'].includes(k) && Number.isSafeInteger(v)
        requireThat(valid, '存档参数无效')
      }
      s = act(s, who, name, opt)
      requireThat(s.logs.length <= 30000 && s.day <= 10000, '超出本地演练回放上限')
    }
    check(s)
    return s
  }
  const api = { replay, fresh, act, total, check, occupied, quote, power, roles, events, weekly, lab, experiment, verifyDesign }
  if (typeof module !== 'undefined') module.exports = api
  else root.SZPilot = api
})(globalThis)
