'use strict'
const E = window.SZPilot
const $ = id => document.getElementById(id)
const key='siliconzero.industry.demo.1', languageKey='siliconzero-locale'
let lang='zh'
try { if (localStorage.getItem(languageKey)==='en') lang='en' } catch {}
const t=(zh,en)=>lang==='en'?en:zh
const roles=()=>t(E.roles,['Single fab','Buyer','Multi fab'])
const tag=i=>'ABC'[i]+' · '+roles()[i]
const pts=()=>t('点','pts')
const mode=i=>t(E.power[i].name,['Off','Eco','Standard','Performance','Extreme'][i])
const englishEvents={
  start:'Fabrication started',commission:'Commission posted',new:'Device issued',deliver:'Order delivered',failure:'Job refunded',
  repair:'Repair started',restored:'Repair complete',list:'Device listed',unlist:'Listing removed',sell:'Device sold',
  gift:'Device transferred',anneal:'Annealing started',redeem:'Recovery complete',work:'Operating result',rent:'Rent paid',
  design:'Bounty posted',commit:'Design submitted',grant:'Design accepted',license:'Trial license purchased',refund:'Order refunded',
  mode:'Power changed',throttle:'Auto-throttled',open:'Slots opened',closed:'Rentals closed',idle:'Out of budget',
  expired:'Device retired',seller:'Sale credited',buyer:'Device received'
}
const eventName=k=>t(E.events[k],englishEvents[k])
const errors={
 '试验点不足或金额无效':'Enter a positive amount within the available balance.',
 '健康度需在 0–40% 之间，每枚仅修一次':'Repair once at 1–40% health.',
 '仅限主板所有人':'Only the board owner can do this.',
 '订单已锁定或无权取消':'This order is locked or belongs to another account.',
 '不能承接该订单':'This account cannot take that order.',
 '槽位不可用':'No slot available.',
 '代工必须使用自有槽，不能向买家附加租金':'Build commissions in your own slots.',
 '新代际尚未开放':'This generation is not available yet.',
 '授权不可用':'License unavailable.',
 '设计任务不可用':'Design request unavailable.',
 '重复提交或输入过长':'Already submitted or over 80 characters.',
 '需隔日提交同一网表，且四行真值均须通过':'Deliver the same netlist on a later day. It must pass all four tests.',
 '挂单失效或报价已变':'The listing expired or the price changed.',
 '仅限当前所有者':'Only the device owner can do this.',
 '没有挂单':'Listing not found.',
 '设备已锁定':'Device locked.',
 '接收人无效':'Choose a different account.',
 '健康耗尽，仅可转让回收权或退役':'Health depleted. Transfer or recover the remaining value.',
 '热量过高，先降低功耗':'Reduce power and cool down first.',
 '已无法在到期前完成维修':'Not enough time for a repair.',
 '挂单价无效':'Invalid listing price.'
}
const money=n=>(n/1000).toLocaleString('en-US',{maximumFractionDigits:3})
const print=n=>n.toLocaleString('en-US',{maximumFractionDigits:3})
const points=n=>money(n)+' '+pts()
const symbols={
 fab:'M5 5h14v14H5z M9 9h6v6H9z M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
 market:'M4 7h16l-4-4 M20 17H4l4 4 M20 7l-4 4 M4 17l4-4',
 eda:'M3 6h5v5H3z M16 13h5v5h-5z M8 8h5l4-4h4 M16 16h-5l-4 4H3 M11 8v8',
 lab:'M8 3h8 M10 3v6L3 20h18L14 9V3 M7 14h10',
 reports:'M4 3v17h17 M9 15V9m5 6V5m5 10v-4',
 factory:'M3 20V9l6 4V9l6 4 1-9h4l1 16H3z M7 16v1m4-1v1m4-1v1',
 sale:'M4 4h9l8 8-9 9-8-8z M9 8v1',
 settings:'M4 7h6m4 0h6M4 17h11m4 0h1 M10 5h4v4h-4zm5 10h4v4h-4z',
 clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2'
}
const icon=k=>'<svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="'+symbols[k]+'"/></svg>'
const row = (a, b) => '<div><span>' + a + '</span><b>' + b + '</b></div>'
const metric = (label, value, unit) => '<div class="metric"><small>' + label + '</small><div><strong>' + value + '</strong><span>' + unit + '</span></div></div>'
const txt = s => String(s).replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[ch])
const ref = n => '#' + String(n).padStart(4,'0')
const button = (action, label, id = 0, cls = '', disabled = false) =>
  '<button type="button" class="' + cls + '" data-action="' + action + '" data-id="' + id + '"' + (disabled ? ' disabled' : '') + '>' + label + '</button>'
const price=(id,value)=>'<label>'+pts()+'<input aria-label="'+t('试验点','Pilot points')+'" id="'+id+'" type="number" min="0.001" max="12500" step="0.001" value="'+value+'"></label>'
const amount = id => Math.round(Number($(id).value) * 1000)
const count = (n, unit = '') => '<span class="pill">' + n + unit + '</span>'
const muted = text => '<p class="note">' + text + '</p>'
const heading = (title, right = '') => '<div class="line"><h2>' + title + '</h2>' + right + '</div>'
const shell = (a, b, style='split') => '<div class="'+style+'"><div class="stack">'+a+'</div><div class="stack">'+b+'</div></div>'
const panel = x => '<section class="panel">'+x+'</section>'
const table = (keys, items) => '<div class="table-wrap"><table><thead><tr>'+keys.map(k=>'<th>'+k+'</th>').join('')+
  '</tr></thead><tbody>'+items.map(l=>'<tr>'+l.map(x=>'<td>'+x+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>'
let s = E.fresh(), actor = 0, page = currentPage(), recipe = 'S', generation = 1, sandbox = E.lab(), timeout, persistence = true
const requested = new URLSearchParams(location.search).get('recipe')
if (['A','S','M'].includes(requested)) recipe=requested
const refNet = '0,1;0,2;1,2;3,4'
let historyLog = [], notes = []
const categories = ['首次流片','交易与代工','维修与档位','预算与回收','设计任务','其他']
try {
  historyLog = JSON.parse(localStorage.getItem(key) || '[]')
  s = E.replay(historyLog)
  const saved = JSON.parse(localStorage.getItem(key+'.feedback') || '[]')
  if (Array.isArray(saved)) notes = saved.filter(n => n && categories.includes(n.topic) && typeof n.text === 'string').slice(-50)
} catch { if (!s.logs.length) historyLog=[]; persistence = false }
function save() {
  try {
    if (persistence && historyLog.length <= 10000) localStorage.setItem(key, JSON.stringify(historyLog))
    else persistence = false
  } catch { persistence = false }
}
function message(copy, error = false) {
  clearTimeout(timeout)
  $('notice').textContent = copy
  $('notice').style.color = error ? 'var(--danger)' : ''
  timeout = setTimeout(()=>$('notice').textContent = '', 3000)
}
function apply(action, opt, prompt) {
  s = E.act(s, actor, action, opt)
  historyLog.push([actor, action, opt])
  save()
  render()
  message(prompt || eventName(action) || t('模拟账本已更新','Ledger updated'))
}

function currentPage() {
  const hash=location.hash.slice(1)
  return ['market','eda','lab','reports'].includes(hash)?hash:'fab'
}
function model(q) {
  const tone=q.key==='M'?'#c7aaff':q.key==='A'?'#ebb976':'#8eefff'
  let traces='',pins='',cells=''
  for(let i=0;i<22;i++) {
    const x=16+i*6
    pins+='<path d="M'+x+' 0v8m0 138v8M0 '+x+'h8m138 0h8"/>'
    traces+='<path d="M'+x+' 10v7l'+(i%3-1)*4+' 5v10"/>'
  }
  for(let i=0;i<7;i++) for(let j=0;j<6;j++){
    cells+='<rect x="'+(30+i*14)+'" y="'+(36+j*14)+'" width="12" height="12" rx=".75" opacity="'+((4+(i*5+j*3)%6)/10)+'"/>'
  }
  return `<svg viewBox="0 0 340 176" fill="none" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="metal" x2="1" y2="1"><stop stop-color="${tone}"/><stop offset=".34" stop-color="#234452"/><stop offset=".62" stop-color="#121c2e"/><stop offset="1" stop-color="${tone}"/></linearGradient>
      <pattern id="tiles" width="3" height="3" patternUnits="userSpaceOnUse"><rect width="2.4" height="2.3" fill="${tone}"/></pattern>
    </defs>
    <ellipse cx="170" cy="95" rx="155" ry="62" stroke="${tone}" opacity=".16"/>
    <ellipse cx="170" cy="95" rx="145" ry="57" stroke="${tone}" opacity=".3" stroke-dasharray="1 7"/>
    <g transform="matrix(.79 .36 -.79 .36 170 23)">
      <rect y="35" x="35" width="154" height="154" rx="9" fill="#04080e" stroke="${tone}" stroke-opacity=".3"/>
      <rect y="24" x="24" width="154" height="154" rx="8" fill="url(#metal)"/>
      <rect y="20" x="20" width="154" height="154" rx="8" fill="#0f2330" stroke="${tone}" stroke-width="1.2"/>
      <rect y="15" x="15" width="154" height="154" rx="7" fill="#10202b" stroke="${tone}" stroke-width="1.2"/>
      <rect width="154" height="154" rx="7" fill="#122532" stroke="url(#metal)" stroke-width="3"/>
      <g stroke="#fed794" stroke-width="3.5">${pins}</g>
      <g stroke="${tone}" stroke-width=".8" opacity=".56"><g id="leads">${traces}</g><use href="#leads" transform="rotate(90 77 77)"/><use href="#leads" transform="rotate(180 77 77)"/><use href="#leads" transform="rotate(270 77 77)"/></g>
      <rect x="25" y="26" width="104" height="104" rx="4" fill="url(#metal)" stroke="${tone}"/>
      <rect x="28" y="30" width="98" height="94" rx="3" fill="#0c2031"/>
      <g fill="url(#tiles)">${cells}</g>
      <path stroke="${tone}" d="M32 32h90M32 122h90" stroke-width="1.5"/>
      <path d="M32 28h90v6H32z" class="sweep" fill="${tone}" opacity=".66"/>
    </g>
    <path stroke="${tone}" d="M33 44h22l13 13m205 68 10 10h30" opacity=".6"/>
    <text x="32" y="38" font-family="monospace" font-size="10" fill="${tone}">G0${q.generation}</text>
    <text x="274" y="149" font-family="monospace" font-size="10" fill="${tone}">${q.name}</text></svg>`
}
function die(q, label) {
  const wide = q.key === 'M'
  const accent = wide ? '#c1b3e2' : q.key === 'A' ? '#c9b690' : '#8ddbcf'
  let pads = '', lines = '', cells = ''
  for (let i=0; i<23; i++) {
    const x = 32 + i * 7
    pads += '<path d="M'+x+' 32v7M'+x+' 133v7"/>'
    if (i<14) pads += '<path d="M23 '+(41+i*7)+'h7M188 '+(41+i*7)+'h7"/>'
  }
  for(let i=0;i<8;i++) {
    lines += '<path d="M' + (35+i*4) + ' 41v' + (5+i*3) + 'l' + (12-i) + ' '+(12-i)+'v' + (20-i) + 'h' + (29-i*2) + '"/>'
    lines += '<path d="M' + (149+i*5) + ' 131v-' + (8+i*4) + 'l-8 -8h-' + (13+i*4) + '"/>'
  }
  for(let i=0;i<7;i++)for(let j=0;j<8;j++) {
    cells += '<rect x="'+(81+i*7)+'" y="'+(55+j*7)+'" width="5" height="5" rx=".5" opacity="'+(((i*7+j*3)%5+4)/10)+'"/>'
  }
  return '<figure><svg viewBox="0 0 220 170" aria-label="'+t('试验芯片示意图','Pilot chip schematic')+'"  role="img">'+
    '<defs><pattern id="dots-'+label+'" width="4" height="4" patternUnits="userSpaceOnUse"><path d="M0 0H4V4" fill="none" stroke="#416576" stroke-width=".55"/></pattern></defs>'+
    '<g fill="none" stroke="#49717d" stroke-width=".6"><path d="M6 12h12M12 6v12M202 12h12M208 6v12M6 158h12M12 152v12M202 158h12M208 152v12"/>'+
    '<path d="M22 23H198L203 28V142L198 147H22L17 142V28Z" fill="#0f2130" stroke="'+accent+'"/>'+
    '<rect x="22" y="28" width="176" height="114" fill="url(#dots-'+label+')"/><rect x="32" y="40" width="155" height="91" stroke="'+accent+'"/>'+
    '<g stroke="#af9159" stroke-width="3">'+pads+'</g><g stroke="'+accent+'" opacity=".68">'+lines+'</g>'+
    '<rect x="74" y="47" width="62" height="70" fill="#112635" stroke="'+accent+'"/>'+
    '<g fill="'+accent+'" stroke="none">'+cells+'</g><path d="M142 47H181V84H142ZM38 90H67V124H38ZM70 120H135V125H70Z" stroke="#ab9777"/>'+
    (wide ? '<path d="M145 53H178M145 60H178M145 67H178M145 74H178" stroke="'+accent+'" stroke-width="2.6"/>' : '')+
    '<circle cx="105" cy="85" r="22" fill="#0b1621" stroke="'+accent+'"/>'+
    '<text fill="'+accent+'" stroke="none" x="105" y="92" text-anchor="middle" font-size="19" font-family="monospace">'+(q.key === 'A' ? 'S' : q.key)+'</text></g></svg>'+
    '<figcaption>G0'+q.generation+'　/　'+(wide?'2 × 112':q.gates)+t(' 门预算',' GATES')+'</figcaption></figure>'
}
function meter(name, value, ratio, cls = '') {
  return '<div><div class="line"><small>'+name+'</small><b>'+value+'</b></div><div class="bar '+cls+'"><i style="width:'+Math.max(0,Math.min(100,ratio*100))+'%"></i></div></div>'
}
function free(i) { return E.occupied(s,i)<s.boards[i].slots && (s.boards[i].actor===actor||s.boards[i].rent) }
const topicName = v => t(v,['First build','Trade and jobs','Power and repair','Budget and recovery','Design tasks','Other'][categories.indexOf(v)])
function chooseSlot(id) {
  const boards = s.boards.map((b,i)=>({i,...b})).sort((a,b)=>Number(b.actor===actor)-Number(a.actor===actor))
  return '<select id="board'+id+'" aria-label="'+t('生产槽位','Production slot')+'">'+boards.map(b=>
    '<option value="'+b.i+'" '+(free(b.i)&&(!id||b.actor===actor)?'':'disabled')+'>'+ 'ABC'[b.actor]+t(' · 槽组 ',' · Bay ')+(b.i+1)+'　'+
      (b.actor===actor?t('自用','Owned'):b.rent?t('租金 10%','10% rent'):t('未开放','Closed'))+t('　余 ','  Free ')+(b.slots-E.occupied(s,b.i))+'</option>').join('')+'</select>'
}
function jobView() {
  return panel(heading(icon('factory')+t('生产槽','Production slots'),count(s.jobs.length+' / 4',t(' 在制',' busy')))+
    s.boards.map((b,i)=>'<div class="item"><div><b>'+tag(b.actor)+'　·　'+(i+1)+'</b><small>'+t('占用 ','In use ')+E.occupied(s,i)+' / '+b.slots+'　'+(b.rent?t('开放外租 10%','10% rent'):t('仅自用','Private'))+'</small></div>'+
       (b.actor===actor?button('toggle',b.rent?t('停止招租','Close rental'):t('开放外租','Rent out'),i):count(t('外部','External')))+'</div>').join('')+
    muted(t('关闭招租仅影响新订单。外租生产的芯片按出厂时租约持续支付 10% 运行产出。','Closing a bay only affects new jobs. Chips made in a rented slot keep paying 10% of gross operating output.'))+
    '<div class="segment"><h3>'+t('在制工单','Work in progress')+'</h3>'+
    (s.jobs.map(j=>'<div class="item"><div><b>'+ref(j.id)+'　'+j.name+'</b><small>'+tag(j.maker)+' → '+tag(j.customer)+'</small></div>'+count('D'+j.ready+(j.fault?t(' 超时',' timeout'):t(' 交付',' delivery')))+'</div>').join('')||
      muted(t('当前没有在制工单。生产完成或超时后自动释放槽位。','No pending jobs. A successful delivery or timeout frees the slot.')))+'</div>')
}
function fab() {
  const q = E.quote(recipe, generation)
  const owned = s.chips.filter(c=>c.owner===actor&&!c.closed).reverse()
  return shell(panel(heading(icon('fab')+t('选择配方','Choose a chip'),count(t('工期 24h','24h cycle')))+
    '<div class="recipes">'+['A','S','M'].map(k=>{
      const r = E.quote(k,generation)
      return '<button class="'+(recipe===k?'chosen':'')+'" data-recipe="'+k+'" aria-pressed="'+(recipe===k)+'">'+r.name+'<small>'+points(r.price)+'</small><b>'+r.rate+' H/s</b></button>'
    }).join('')+'</div><div class="summary">'+die(q,'hero')+'<div class="quote">'+
    row(t('标准寿命','Standard life'),q.days+t(' 日',' days'))+row(t('门预算','Gate limit'),q.key==='M'?'2 × 112':q.gates)+row(t('生产费','Fab fee'),money(q.price-q.supplies*1000))+
    row(t('用料','Supplies'),q.supplies)+row(t('可回收','Recoverable'),money(q.backing))+'<div class="sum">'+t(t('合计','Total'),'Total')+'<b>'+money(q.price)+t(t(' 点',' pts'),' pts')+'</b></div></div></div>'+
    '<div class="control">'+chooseSlot(0)+button('make',t('提交工单 →','Start job →'),0,'primary',!s.boards.some((_,i)=>free(i)))+'</div>'+
    (s.jobs.length?'<div class="line upcoming"><small>'+icon('clock')+t('下一天交付工单并自动释放槽位','Settle jobs and free slots tomorrow')+'</small><button data-step="1">'+t('推进 1 天 →','Next day →')+'</button></div>':'')+
    '<div class="line space-top"><label><input id="fault" type="checkbox">'+t('模拟超时退款','Simulate timeout refund')+'</label>'+
    (s.day>180?button('gen',generation===1?t('选用 G02 · +15%','Use G02 · +15%'):t('返回 G01','Use G01')):count(t('第 181 天解锁 G02','G02 unlocks on day 181')))+'</div>'+
    muted(t('首轮只模拟成功和超时。门数为规格上限，填充无效门不提速。每日每 H/s 领取 0.012 个试验点，来自有限试验预算。','This trial models delivery and timeout. Extra gates do not increase speed. Each H/s draws 0.012 points a day from a limited budget.'))+
    (actor===1?'<div class="sleep">'+t('当前没有主板。可租用槽位生产，或直接购买成品。','No board required. Rent a slot to fabricate, or buy a chip from another account.')+'</div>'+button('market',t('浏览二手设备 →','View listings →')):'')
  ),jobView())+
  '<div class="line space-top space" id="fleet"><h2>'+icon('settings')+t('我的设备　','My chips ')+count(owned.length,t(' 枚',' chips'))+'</h2>'+button('market',t('查看市场 →','View market →'))+'</div>'+
  '<div class="stack">'+(owned.map(device).join('')||panel('<p>'+t('第一枚设备会在工单交付后出现。可切换到其他账户下单或接单。','Your first chip will appear here after delivery. Switch accounts to trade or take a commission.')+'</p>'))+'</div>'
}
function device(c) {
  const id = c.id, status = c.annealing ? t('退火中 · D','Annealing · D')+c.annealing+t(' 领取',' recovery') : c.fixing ? t('检修中','Repairing') : c.sale ? t('挂牌中','Listed') :
    !c.health ? t('寿命耗尽','Retired') : mode(c.mode)
  const locked = !!(c.sale || c.fixing || c.annealing)
  const m = E.power[c.mode]
  return panel('<div class="chip"><div class="mini">'+die(c,id)+'<div>'+count('CHIP '+ref(id))+'</div></div><div>'+
    '<div class="line"><h3>'+c.name+'　G0'+c.generation+'　<em>'+print(c.rate * m.speed * (!locked && c.health ? 1 : 0))+' H/s</em></h3>'+count(status)+'</div>'+
    '<small>'+t('基础 ','Base ')+c.rate+t(' H/s　·　可回收 ',' H/s · Recoverable ')+money(c.backing)+t(' 点　·　',' pts · ')+(c.landlord===null?t('无租金','No rent'):t('房东 ','Owner ')+'ABC'[c.landlord]+t(' 收 10%',' earns 10%'))+t('　·　累计运行净额 ',' · Net output ')+money(c.earnings)+t(t(' 点',' pts'),' pts')+'</small>'+
    '<div class="small">D'+c.birth+t(' 出厂　·　D',' issued · D')+(c.birth+540)+t(' 到期停产，保留回收权',' expiry. Recovery rights remain.')+'</div>'+
    '<div class="bars">'+meter(t('健康度','Health'),print(c.health/c.days)+'%',c.health/(c.days*100))+meter(t('热量','Heat'),c.heat+' / 6',c.heat/6,'temp')+'</div>'+
    (locked ? (c.sale?button('unlist',t('撤销挂单','Remove listing'),id):'<p>'+t('结算前暂不可交易或切换档位。','Trading and power settings are locked during settlement.')+'</p>') :
    '<div class="row power">'+E.power.map((p,i)=>button('mode'+i,mode(i)+' <span>'+p.speed+'×</span>',id,c.mode===i?'chosen':'',!c.health||c.heat+p.heat>6)).join('')+'</div>'+
    muted(t('每运行日磨损 ','Wear per day ')+m.wear/100+t('　·　耗材 ',' · Supplies ')+money(Math.ceil((c.price-c.backing)/c.days*m.cost))+t(' 点　·　热量超限时回到标准档',' pts · Automatically returns to standard when hot'))+
    '<div class="service row">'+button('repair',c.repaired?t('已维修','Repaired'):t('维修 ','Repair ')+money(c.repairFee)+t(' 点',' pts'),id,'',c.repaired||!c.health||c.health>c.days*40||s.day+1-c.birth>=540)+
    button('anneal',t('退火 72h','Anneal 72h'),id)+
    '<small>'+t('健康度降至 40% 及以下、耗尽前可修一次，停机一天。','Repair once at 40% health or below before depletion. Takes one day offline.')+'</small></div>'+
    '<div class="actions"><div><h3>'+icon('market')+t('直接转让','Transfer chip')+'</h3><div class="row">'+
    '<select aria-label="'+t('接收方','Recipient')+'" id="to'+id+'">'+E.roles.map((_,i)=>i===actor?'':'<option value="'+i+'">'+tag(i)+'</option>').join('')+'</select>'+button('gift',t('直接转让','Transfer'),id)+'</div></div>'+
    (c.health?'<div><h3>'+icon('sale')+t('二手市场 · 手续费 1%','Resale · 1% fee')+'</h3><div class="row">'+price('ask'+id, Math.round(c.price/1000))+button('list',t('挂牌卖出','List for sale'),id,'primary')+'</div></div>':'')+'</div>')+
    '</div></div>')
}
function market() {
  const avail = s.chips.filter(c=>c.sale)
  const req = s.requests.filter(r=>r.kind==='commission'&&!['refunded','done'].includes(r.status))
  return shell(panel(heading(t('发布代工需求','Commission a chip'),count(t('7 天有效','7 days')))+
    '<p>'+t('委托方预存全款，接单方自备生产费。交付时买家收芯片，工厂收订单款。','The buyer reserves the full price. The maker funds fabrication. Delivery pays the maker and transfers ownership to the buyer.')+'</p>'+
    '<div class="control"><select id="custom" aria-label="'+t('代工配方','Commission type')+'">'+['S','M','A'].map(k=>'<option value="'+k+'">'+E.quote(k).name+' · G01</option>').join('')+'</select>'+
    price('amt',340)+button('commission',t('发布订单','Post order'),0,'primary')+'</div>'+
    muted(t('工厂须用自有槽承接。未承接的订单可以撤回，超时自动原路退还全部试验点。','Makers must use their own slots. Unclaimed orders can be withdrawn and automatically refund upon expiry.')))+
    panel(heading(t('代工订单','Commissions'),count(req.length,t(' 笔',' orders')))+(req.map(r=>'<div class="item"><div><b>'+ref(r.id)+' · '+r.name+' · '+money(r.hold)+t(' 点',' pts')+'</b>'+
      '<small>'+tag(r.actor)+t('　生产费 ',' · Fab fee ')+money(r.price)+'　D'+r.expiry+t(' 截止',' deadline')+'</small></div>'+
      (r.status==='making'?count(t('生产中','In production')):r.actor===actor?button('cancel',t('撤回','Withdraw'),r.id):
      '<div class="control">'+chooseSlot(r.id)+button('accept',t('承接并开工','Accept and build'),r.id,'primary',!s.boards.some((b,i)=>b.actor===actor&&free(i)))+'</div>')+'</div>').join('')||muted(t('暂无公开委托。发布后切换账户承接。','No open orders. Post one, then switch accounts to accept it.')))),
    panel(heading(icon('sale')+t('二手设备','Chip resale'),count(avail.length,t(' 枚',' chips')))+
      muted(t('挂牌后停机锁定，最迟三天后自动下架。成交收取卖家 1% 试验手续费。健康、热量与租约不变。买家切回生产设备页选择档位启动。','Listing pauses operation for up to three days. The seller pays a 1% fee. Health, heat and rent carry over. Start your purchase from the Fab tab.'))+
      (avail.map(c=>'<div class="item"><div><h3>'+ref(c.id)+'　'+c.name+' G0'+c.generation+'</h3>'+
      '<small>'+tag(c.owner)+'　·　'+c.rate+' H/s　·　D'+c.sale.until+t(' 下架',' delist')+'</small>'+
      '<div class="small">'+t('健康 ','Health ')+print(c.health/c.days)+t('%　热量 ','% · Heat ')+c.heat+' / 6　'+(c.repaired?t('已维修','Repaired'):t('未维修','No repairs'))+'　D'+(c.birth+540)+t(' 到期',' expiry')+'</div>'+
      '<div class="small">'+t('可回收 ','Recoverable ')+money(c.backing)+t(' 点　',' pts · ')+(c.landlord===null?t('无租金','No rent'):t('终身租金 10%','10% lifetime rent'))+'</div></div>'+
      (c.owner===actor?button('unlist',t('撤单','Remove'),c.id):button('buy',money(c.sale.price)+t(' 点买入',' pts · Buy'),c.id,'primary'))+'</div>').join('')||
      '<div class="sleep">'+t('当前没有卖家。请在生产设备页挂牌，再切换到其他账户。','No listings yet. List a chip in Fab, then switch to another account.')+'</div>'+button('fab',t('前往生产设备','Go to Fab')))))
}
function eda() {
  const tasks = s.requests.filter(r=>r.kind==='design'&&r.status!=='refunded')
  return shell(panel(heading(t('电路设计委托','Circuit design bounty'),count(t('XOR · 2 输入','XOR · 2 inputs')))+
    '<p>'+t('使用至多四个与非门实现异或。每个门写两个前序编号，以逗号分隔，门之间用分号分隔。输入为 0、1，首门输出为 2。','Build XOR in up to four NAND gates. Use comma-separated pairs of prior node IDs, with a semicolon between gates. Inputs are 0 and 1. The first gate is 2.')+'</p>'+
    '<div class="control">'+price('bounty',100)+button('design',t('发布悬赏','Post bounty'),0,'primary')+'</div>'+
    muted(t('其他账户先提交方案，隔日再提交同一网表。逐行校验 00、01、10、11 的输出是否为 0、1、1、0。只有第一份正确交付能获得 85%，其余 15% 记入试验服务账。','Switch accounts, submit a proposal, then deliver the same netlist on a later day. Inputs 00, 01, 10, 11 must return 0, 1, 1, 0. The first correct delivery earns 85%. The service ledger receives 15%.'))+
    '<div class="sleep">'+t('本地明文演练，未提供密码学防抢跑保证。7 天到期可自动退款。','Local plain text only. No front-running protection. Refunds after seven days.')+'</div>'+
    '<details><summary>'+t('参考方案','Sample solution')+'</summary><code>'+refNet+'</code></details>'),
    panel(heading(t('任务与设计授权','Tasks and licenses'),count(tasks.length,t(' 项',' tasks')))+
    (tasks.map(r=>{
      const q = r.commits[actor]
      const submit = '<div class="control"><input id="net'+r.id+'" aria-label="'+t('网表','Netlist')+'" value="'+txt(q?.net??refNet)+'">'+
        button(q?'reveal':'commit',q?t('交付验收','Deliver'):t('提交方案','Submit'),r.id,'primary',q&&s.day===q.day)+'</div>'
      const msg = r.actor===actor?(Object.keys(r.commits).length?count(t('待验收','Awaiting delivery')):button('cancel',t('撤回','Withdraw'),r.id)):submit
      return '<div class="item"><div><b>'+ref(r.id)+'　'+tag(r.actor)+'</b>'+
        (r.status==='done'?'<div><small>'+t('作者 ','Author ')+tag(r.solver)+'</small><br><code>'+txt(r.net)+'</code></div></div>'+
          (r.solver===actor?count(t('我的设计','My design')):r.licenses.includes(actor)?count(t('已获授权','Licensed')):button('license',t('购买试验许可 · 20 点','License · 20 pts'),r.id)):
          '<small>'+t('托管 ','Reserved ')+money(r.hold)+t(' 点　D',' pts · D')+r.expiry+t(' 截止',' deadline')+'</small></div>'+msg)+'</div>'
    }).join('') || muted(t('可发布一项设计需求，再切换账户提交。','Post a task and switch accounts to submit a design.')))+
    muted(t('授权费 80% 归作者，15% 归试验服务账，5% 消耗。许可仅为试验内记录，不授予现实知识产权。','The author earns 80% of the license fee. Services receive 15% and 5% is consumed. This local license grants no real intellectual property rights.'))))
}
function experiments() {
  const c = sandbox.sample, challenge = sandbox.iris
  const names = [t('逻辑区','Logic'),t('总线区','Bus'),t('寄存区','Registers')]
  return '<div class="sleep">'+t('下方使用两套独立样本，不改变经营账户余额、成交或周报。可重复演练。','These two exercises are independent. They never change account balances, trades or weekly reports.')+'</div>'+
    shell(panel(heading(t('维修样机','Repair bench'),count('25nm · S'))+
      '<p>'+t('以 35% 健康度起步，预算 200 点。一次维修增加 24 个标准工作日，停机一天。每枚限一次。','Starts at 35% health with 200 points. One repair restores 24 standard workdays and takes one day offline. Repair once per chip.')+'</p>'+
      '<div class="bars">'+meter(t('剩余健康','Health'),print(c.health/c.days)+'%',c.health/(c.days*100))+meter(t('样机预算','Budget'),money(sandbox.budget),sandbox.budget/200000,'temp')+'</div>'+
      '<div class="row">'+button('fixDemo',c.repaired?t('已使用维修','Repair used'):t('维修 21.35 点','Repair · 21.35 pts'),0,'primary',c.repaired||!c.health)+button('passDemo',t('样机推进 1 天','Advance sample one day'),0,'',!c.health)+'</div>'+
      muted(c.fixing?t('正在检修，推进样机日期后恢复健康。','Under repair. Advance the sample by one day to restore health.'):t('样机运行采用标准档，收支仅影响样机预算。','This sample runs in standard mode with a separate budget.'))),
    panel(heading(t('IRIS 区域演练','IRIS training'),count(t('7nm · 190 点','7nm · 190 pts')))+
      '<p>'+t('三选一训练，成功分配 50% 给猎手、30% 给主板、20% 消耗。不复现正式算法或真实胜率。','Pick one of three zones. On success the hunter earns 50%, boards earn 30% and 20% is consumed. The live algorithm and odds differ.')+'</p>'+
      '<div class="quote">'+row(t('猎手预算','Hunter budget'),challenge.hunter)+row(t('剩余锁入','Still locked'),challenge.locks)+row(t('主板分红','Board income'),challenge.dividends)+row(t('消耗含挑战费','Consumed incl. fee'),challenge.sink)+'</div>'+
      (challenge.phase==='idle'?'<div class="control"><select id="pick" aria-label="'+t('目标区域','Target zone')+'">'+names.map((x,i)=>'<option value="'+i+'">'+x+'</option>').join('')+'</select><label><input id="shield" type="checkbox" checked>'+t('带盾双倍费用','Shield doubles fee')+'</label></div><div class="row space-top">'+button('challenge',t('锁定区域并支付 40 点','Lock target · 40 pts'),0,'primary')+'</div>':
        challenge.phase==='locked'?'<div class="row space-top">'+count(t('已选 ','Selected ')+names[challenge.pick])+button('resolve',t('揭示结果','Reveal result'),0,'primary')+'</div>':
        '<div class="sleep">'+(challenge.phase==='won'?t('命中，领取 95 点。','Hit. Received 95 points.'):t('未命中。','Miss.'))+t(' 目标为',' Target was ')+names[challenge.target]+t('。','.')+'</div>')),'grid')+
        '<div class="space-top">'+button('resetDemo',t('重置两项独立演练','Reset both exercises'))+'</div>'
}
function reports() {
  const weeks = E.weekly(s)
  const locked = s.chips.reduce((a,c)=>a+c.backing,0)
  const pending = s.jobs.reduce((a,j)=>a+j.price,0) + s.requests.reduce((a,r)=>a+r.hold,0)
  return panel(heading(t('经营周报','Weekly report'),button('export',t('导出 JSON','Export JSON')))+
    table([t('周','Week'),t('开工','Starts'),t('交付','Issued'),t('代工','Jobs'),t('转售','Sales'),t('二手买方','Buyers'),t('成交额','Volume'),t('维修','Repairs'),t('降档','Throttles'),t('退款','Refunds'),t('设计','Designs')],weeks.map(w=>
      [w.week,w.starts,w.delivered,w.commissions,w.sales,w.buyers,print(w.turnover),w.repairs,w.throttles,w.refunds,w.designs]))+
    muted(t('成交额统计二手订单总价，直接赠与不计成交。买方按每周独立模拟账户去重。维修样机与 IRIS 演练完全剔除。','Volume includes resales only. Gifts, repairs on sample devices and IRIS exercises are excluded. Each buyer counts once per week.')))+
    '<div class="space-top">'+panel(heading(t('记录体验反馈','Leave feedback'),count(notes.length,t(' 条',' notes')))+
      muted(t('只保存在本机，随周报导出。请勿填写钱包、密钥或联系方式。','Stored locally and included in the report. Do not enter addresses, private keys or contact details.'))+
      '<div class="feedback"><select id="topic" aria-label="'+t('反馈主题','Topic')+'">'+categories.map(v=>'<option value="'+v+'">'+topicName(v)+'</option>').join('')+'</select>'+
      '<input id="comment" aria-label="'+t('意见','Leave a note')+'" maxlength="220" placeholder="'+t('哪一步让你犹豫或放弃？','Where did you get stuck?')+'">'+button('note',t('保存意见','Save note'))+'</div>'+
      (notes.length?muted(t('最近一次 · ','Latest · ')+txt(topicName(notes.at(-1).topic))+' · '+txt(notes.at(-1).text)):'')+
      '<div class="line space-top">'+button('backup',t('下载进度备份','Download backup'))+button('recover',t('从备份恢复','Restore backup'))+'</div>'+
      '<input type="file" id="archive" accept=".json" hidden>'+muted(t('只接受本机实验的指令记录。导入前会从头重放并核对资金，失败保留当前进度。','Only local simulation files are accepted. The ledger is replayed and checked before restoring. Failed imports preserve your progress.')))+'</div>'+
    '<div class="space-top">'+shell(panel(heading(t('试验资金对账','Point ledger'),count(E.check(s)?t('账目相符','Balanced'):t('账目异常','Imbalance')))+
      '<div class="quote">'+s.funds.map((n,i)=>row(tag(i),money(n))).join('')+
      row(t('在制与托管','Work and escrow'),money(pending))+row(t('锁入含退火','Locked incl. annealing'),money(locked))+row(t('运行预算','Operating budget'),money(s.treasury))+
      row(t('试验服务账','Service fees'),money(s.fees))+row(t('累计消耗','Consumed'),money(s.burned))+row(t('合计','Total'),money(E.total(s)))+'</div>'+
      muted(t('三个账户各 2,500 点，运行预算 5,000 点。预算用尽后自动停机。本地积分无实际兑换资格。','Each account starts with 2,500 points. Devices stop earning when the 5,000-point budget runs out. Points cannot be redeemed.'))),
    panel(heading(t('最近事件','Recent events'),count(s.logs.length,t(' 条',' notes')))+
      table([t('日','Day'),t('行为','Action'),t('账户','Account'),t('编号','ID'),t('数额','Amount')],s.logs.slice(-15).reverse().map(l=>[l.day,eventName(l.type),'ABC'[l.actor],ref(l.id),l.amount?money(l.amount):'—']))))+'</div>'
}
function render() {
  const owned = s.chips.filter(c=>c.owner===actor&&!c.closed)
  const hash = owned.reduce((n,c)=>n+(c.mode&&!c.sale&&!c.annealing&&!c.fixing&&c.health?c.rate*E.power[c.heat+E.power[c.mode].heat>6?2:c.mode].speed:0),0)
  const phase = Math.min(4, Math.floor((s.day-1)/7))
  const timeline = Math.floor((s.day-1)/28)*28
  const tabs = {
    fab:t('生产设备','Fab'),market:t('交易市场','Market'),eda:t('EDA 设计','EDA'),
    lab:t('演练场','Lab'),reports:t('周报','Reports')
  }
  document.documentElement.lang = t('zh-CN','en')
  document.title = t('先锋季经营台','Pilot foundry')+' · SiliconZero'
  $('title').textContent = t('先锋季经营台','Pilot foundry')
  $('back').textContent = t('← 返回主站','← Main site')
  $('actorLabel').textContent = t('模拟账户','Account')
  $('actor').innerHTML = roles().map((_,i)=>'<option value="'+i+'">'+tag(i)+'</option>').join('')
  $('actor').value = actor
  $('locale').setAttribute('aria-label',t('语言','Language'))
  document.querySelectorAll('[data-lang]').forEach(b=>b.setAttribute('aria-pressed',String(lang===b.dataset.lang)))
  $('reset').textContent = t('重置','Reset')
  $('local').textContent = t('本地模拟','Local only')
  $('warning').textContent = t('不连接钱包 · 无真实资产 · 试验点不可兑换','No wallet · No real assets · Points have no cash value')
  $('sync').textContent = persistence?t('进度保存在此浏览器','Saved in this browser'):t('仅保留当前页面进度','This session only')
  $('period').innerHTML = icon('clock')+t(['自造与首次交付','玩家转售与代工','检修与退出演练','经营复盘','长期运行组'],['First delivery','Resale and orders','Service and recovery','Performance review','Long-term trials'])[phase]
  $('date').textContent = 'D'+String(s.day).padStart(3,'0')
  $('timeline').innerHTML = Array.from({length:28},(_,i)=>'<i class="'+(i+1+timeline===s.day?'current':i+timeline<s.day?'on':'')+'"></i>').join('')
  document.querySelectorAll('#advance [data-step]').forEach(b=>{
    b.textContent=b.dataset.step==='1'?t('推进 1 天 →','Next day →'):'+'+b.dataset.step+t(' 天',' days')
  })
  $('prompt').textContent = actor===1 && !owned.length && !s.jobs.some(job=>job.maker===actor) ?
    t('无需主板。购买成品、租用生产槽或委托工厂代工。','Buy a chip, rent a slot or commission a fab. No board required.'):
    s.jobs.some(job=>job.maker===actor)?
    t('工单已开工。推进一天即可结算并释放生产槽。','Job in progress. Advance one day to settle and release the slot.'):
    owned.length?
    t('在「我的设备」选择功耗、转让或挂牌。切换账户体验买入。','Change power, transfer or list a chip below. Switch accounts to buy it.'):
    t('选择配方并开工。推进一天交付芯片，切换账户体验交易。','Choose a chip and start a job. Advance one day for delivery, then switch accounts to trade.')
  if (page==='fab' && owned.length) {
    $('prompt').insertAdjacentHTML('beforeend', ' '+button('fleet', t('查看设备 ↓','My chips ↓'),0,'jump'))
  }
  $('model').innerHTML = model(E.quote(recipe,generation))
  $('overview').innerHTML = metric(t('可用试验点','Available'),money(s.funds[actor]),pts())+metric(t('设备数量','My chips'),owned.length,t('枚','chips'))+
    metric(t('下期计划算力','Next cycle'),print(hash),'H/s')+metric(t('本账户锁入','Locked'),money(owned.reduce((a,c)=>a+c.backing,0)),pts())
  $('tabs').setAttribute('aria-label',t('经营模块','Foundry tools'))
  $('tabs').innerHTML = Object.entries(tabs).map(([k,v])=>'<button data-page="'+k+'" aria-pressed="'+(page===k)+'">'+icon(k)+v+'</button>').join('')
  $('view').innerHTML = ({fab,market,eda,lab:experiments,reports})[page]()
  $('footer').textContent = t('本地试验参数独立于主网。三个模拟账户共享进度，请仅打开一个页面。','These trial parameters are separate from mainnet. All three accounts share progress. Use one tab at a time.')
}
window.addEventListener('hashchange',()=>{ page=currentPage();render() })
function download(backup = false) {
  const link = document.createElement('a')
  const json = JSON.stringify(backup ? { kind:'sz-pilot-v1',actions:historyLog } : { feedback:notes,kind:'local-pilot-only',day:s.day,accounts:roles(),
    fundsMilli:s.funds,week:E.weekly(s),eventsMilli:s.logs,eventNames:t(E.events,englishEvents),balanced:E.check(s) },null,2)
  link.href = URL.createObjectURL(new Blob([json],{type:'application/json'}))
  link.download = (backup?'S0-backup-':'S0-day-')+s.day+'.json'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),1000)
}
function handle(b) {
  const {action,recipe:selection,page:target,step} = b.dataset
  const id = Number(b.dataset.id)
  if (b.dataset.lang) {
    lang=b.dataset.lang
    try { localStorage.setItem(languageKey,lang) } catch {}
    $('notice').textContent=''
    render()
    return
  }
  if (selection) { recipe = selection; render(); return }
  if (target || ['fab','market'].includes(action)) {
    page = target||action
    if (location.protocol==='file:') history.replaceState(null,'','#'+page)
    else if (location.hash!=='#'+page) history.pushState(null,'','#'+page)
    render()
    document.querySelector('nav [aria-pressed="true"]').focus({preventScroll:true})
    if (!target) $('tabs').scrollIntoView({block:'start'})
    return
  }
  if (step) {
    const frozen = s.day, before = s.logs.length
    apply('advance',{days:Number(step)})
    const changes = s.logs.slice(before)
    const count = type=>changes.filter(l=>l.type===type).length
    message('D'+frozen+' → D'+s.day+t('　出厂 ',' · Issued ')+count('new')+t(' · 完成检修 ',' · Repaired ')+count('restored')+t(' · 退出 ',' · Recovered ')+count('redeem')+t(' · 超时 ',' · Timeouts ')+count('failure'))
    return
  }
  if (!action) return
  if (action.startsWith('mode')) return apply('mode',{id,mode:Number(action.slice(-1))})
  if (action==='make'||action==='accept') {
    const board = Number($('board'+id).value)
    return apply('make',{id,key:recipe,generation,board,fault:action==='make'&&$('fault').checked},t('开工成功，推进一天后结算','Job started. Advance one day to settle.'))
  }
  switch(action) {
    case 'fleet': $('fleet').scrollIntoView({block:'start'});return
    case 'gen': generation = generation===1?2:1;render();return
    case 'toggle': return apply(action,{board:id})
    case 'commission': return apply(action,{key:$('custom').value,amount:amount('amt')})
    case 'design': return apply(action,{amount:amount('bounty')})
    case 'commit':case 'reveal': return apply(action,{id,net:$('net'+id).value})
    case 'list': return apply(action,{id,amount:amount('ask'+id)})
    case 'buy': {
      const sale = s.chips.find(c=>c.id===id).sale
      if (confirm(t('用 ','Spend ')+money(sale.price)+t(' 点购买 ',' pts on ')+ref(id)+t('？买入后在生产设备页选择功耗开启运行。','? Select a power mode in Fab to start the chip.'))) {
        apply(action,{id,amount:sale.price,serial:sale.serial},t('设备已转入，请在生产设备页选择功耗','Purchased. Select a power mode in Fab.'))
      }
      return
    }
    case 'gift': {
      const to = Number($('to'+id).value)
      if (confirm(t('确认将设备和回收权无偿转让给 ','Give the chip and all recovery rights to ')+tag(to)+t('？','?'))) apply(action,{id,to},t('已转入 ','Transferred to ')+tag(to))
      return
    }
    case 'anneal':
      if (confirm(t('退火不可撤销，设备立即停用，三天后返还锁入积分。继续？','Annealing retires this chip immediately. Locked points return in three days. Continue?'))) apply(action,{id})
      return
    case 'note': {
      const text = $('comment').value.trim().slice(0,220)
      if (!text) return message(t('请先填写意见','Enter a note first.'), true)
      notes = [...notes,{day:s.day,role:actor,topic:$('topic').value,text}].slice(-50)
      try { localStorage.setItem(key+'.feedback',JSON.stringify(notes)) } catch { persistence=false }
      render();message(t('意见已记录，只在本机保留','Note saved on this device.'));return
    }
    case 'backup':return download(true)
    case 'recover':$('archive').click();return
    case 'export':return download()
    case 'resetDemo':sandbox = E.lab();render();return
    case 'tick':case 'passDemo':sandbox = E.experiment(sandbox,'tick');render();return
    case 'fixDemo':sandbox = E.experiment(sandbox,'repair');render();return
    case 'challenge':
      sandbox = E.experiment(sandbox,action,{target:Math.floor(Math.random()*3),pick:Number($('pick').value),shield:$('shield').checked})
      render();return
    case 'resolve':sandbox = E.experiment(sandbox,action);render();return
    default: return apply(action,{id})
  }
}
$('actor').addEventListener('change',e=>{actor=Number(e.target.value);render()})
$('reset').addEventListener('click',()=>{
  if(!confirm(t('清空三个账户的本机模拟进度？此操作无法撤销。','Erase all three local accounts and their progress? This is permanent.'))) return
  notes=[];try {localStorage.removeItem(key+'.feedback')} catch {}
  s=E.fresh();actor=0;recipe='S';generation=1;historyLog=[];persistence=true;sandbox=E.lab();page='fab';history.replaceState(null,'','#fab');save();render()
})
document.addEventListener('click',event=>{
  const b=event.target.closest('button')
  if (!b || b.disabled) return
  try { handle(b) } catch (e) { message(t(e.message,errors[e.message] || 'Action unavailable in the current state.'),true) }
})
document.addEventListener('change',async event=>{
  if (event.target.id === 'archive') {
    const file=event.target.files[0]
    if (!file) return
    try {
      if (file.size>1500000) throw Error(t('文件过大','File too large'))
      const data=JSON.parse(await file.text())
      if(data.kind!=='sz-pilot-v1') throw Error(t('无效的存档版本','Invalid backup version'))
      const next=E.replay(data.actions)
      if (!confirm(t('账目已核对，恢复至第 ','Ledger verified. Restore day ')+next.day+t(' 天将覆盖当前经营进度。继续？',' and replace current progress?'))) return
      historyLog=data.actions;s=next;actor=0;recipe='S';generation=1;persistence=true
      save();render();message(t('已恢复三个账户的经营记录','All three accounts restored.'))
    } catch { message(t('无法核对备份，已保留原进度','Backup rejected. Current progress preserved.'),true) }
    finally { event.target.value='' }
    return
  }
  if(event.target.id==='shield') document.querySelector('[data-action="challenge"]').textContent =
    t('锁定区域并支付 ','Lock target · ')+(event.target.checked?'40':'20')+t(' 点',' pts')
})
render()
