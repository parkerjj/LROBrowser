import { componentVisible, containerItems } from './lro-assistant-ui.mjs';
import { cartSignature, COUNT_MAX, finishSession, lastSale, lowestListing, merchantRows, parseAmount, PRICE_MAX, priceWarnings, recordSale,
  resumeSession, salesTotal, settleSession, startSession, suggestSold, trimSessions } from './lro-merchant-ledger.mjs';

// 开店助手：记住价格，按玩家的点击把商品填进原生开店窗口。“开店”始终由玩家在原生窗口里点；销售记录只听服务器封包。
const VENDING_SKILL = 41, OPEN_TIMEOUT = 8000, TEMPLATE_LIMIT = 20, DRAFT_LIMIT = 500;
const zeny = value => Number(value).toLocaleString('zh-CN');
const when = time => new Date(time).toLocaleString('zh-CN', { hour12: false, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const plain = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};

export function createMerchant({ page, assistant, guard, storageKey, readJson, writeJson, createWindow, focusWindow, describe, records }) {
  let enabled = false, opened = false, view = null, tab = 'prepare', message = '', query = '', unpricedOnly = false;
  let paintedFor = '', rows = [], signature = '', confirmed = '', warnings = [], settling = '', waiting = null;
  let live = null; // 本次连接里正在营业的摊位 { entity, id, hidden }
  let fresh = null; // 本次连接里刚打开过开店窗口的角色
  const amd = name => assistant.getAmdModule(name);
  const native = name => amd(`UI/Components/${name}/${name}`);
  const entity = () => amd('Engine/SessionStorage')?.Entity;

  function owner() {
    const session = amd('Engine/SessionStorage'), character = session?.Character?.GID ?? session?.GID ?? session?.Entity?.GID;
    return Number(session?.AID) > 0 && Number(character) > 0 ? `${session.AID}:${character}` : '';
  }
  function load() {
    const saved = plain(owner() && readJson(`${storageKey}:${owner()}`, null));
    return { title: typeof saved.title === 'string' ? saved.title : '', draft: plain(saved.draft),
      templates: Array.isArray(saved.templates) ? saved.templates : [], sessions: Array.isArray(saved.sessions) ? saved.sessions : [] };
  }
  function edit(change) {
    if (!owner()) return false;
    const data = load(); change(data);
    data.sessions = trimSessions(data.sessions);
    data.draft = Object.fromEntries(Object.entries(data.draft).slice(-DRAFT_LIMIT));
    let saved = false;
    try { saved = writeJson(`${storageKey}:${owner()}`, data) !== false; } catch { /* 按保存失败处理。 */ }
    if (!saved) say('保存失败，请重试。');
    return saved;
  }
  function say(text) {
    message = text;
    const status = view?.body.querySelector('.status');
    if (status) status.textContent = text;
  }

  const cart = () => merchantRows(containerItems(native('OnPushCart')) || []);
  const lowest = row => lowestListing(records(), row, Date.now());
  const ownShopOpen = () => componentVisible(native('VendingShop'), page);
  function slots() {
    const level = Number(native('SkillList')?.getSkillById?.(VENDING_SKILL)?.level) || 0;
    return level ? level + 2 : 0;
  }
  function readCart() {
    rows = cart().map(row => ({ ...row, ...describe(row.item) }));
    signature = cartSignature(rows);
  }

  // ---- 准备与填入 ----
  function plan(data) {
    const chosen = rows.filter(row => data.draft[row.id]?.on && !row.refused), limit = slots();
    if (!chosen.length) throw new Error('请先勾选要卖的商品。');
    if (limit && chosen.length > limit) throw new Error(`选了 ${chosen.length} 种，露天商店最多摆 ${limit} 种。`);
    if (!data.title.trim()) throw new Error('请填写店名。');
    return chosen.map(row => {
      const { price, count } = data.draft[row.id], unit = parseAmount(price, PRICE_MAX), amount = String(count ?? '').trim() ? parseAmount(count, row.count) : row.count;
      if (!unit) throw new Error(`「${row.name}」的单价要填 1 到 ${zeny(PRICE_MAX)} 的整数。`);
      if (!amount) throw new Error(`「${row.name}」的数量要填 1 到 ${row.count}，留空表示全部。`);
      return { ...row, price: unit, count: amount };
    });
  }
  function fill() {
    if (!owner()) return say('进入游戏后才能使用。');
    if (waiting) return say('正在等待开店窗口…');
    if (cartSignature(cart()) !== signature) { paint(); return say('手推车刚有变化，已刷新列表，请核对后再点一次。'); }
    const data = load();
    let chosen;
    try { chosen = plan(data); } catch (error) { return say(error.message); }
    const locked = guard?.check?.('vending', chosen.map(row => row.item));
    if (locked) return say(locked);
    if (ownShopOpen()) return say('正在摆摊，请先收摊。');
    const title = data.title.trim(), key = JSON.stringify([title, chosen.map(row => [row.id, row.price, row.count])]);
    warnings = priceWarnings(chosen, { lowest, sessions: data.sessions });
    if (warnings.length && confirmed !== key) { confirmed = key; paintFooter(); return say('有价格明显偏低，请核对。确认无误再点一次。'); }
    confirmed = ''; warnings = []; paintFooter();
    const order = { rows: chosen.map(({ index, itemId, count, price }) => ({ index, ITID: itemId, count, price })), title, signature, entity: entity() };
    if (native('Vending')?.isOpen) return deliver(order);
    const player = entity(), skills = native('SkillList');
    if (player?.ACTION && player.action === player.ACTION.SIT) return say('请先站起来再开店。');
    if (!skills?.getSkillById?.(VENDING_SKILL)?.level) return say('没有学会露天商店，也没有打开开店窗口。');
    waiting = { ...order, timer: page.setTimeout(() => { waiting = null; say('没有等到开店窗口，请看聊天栏里的游戏提示。'); }, OPEN_TIMEOUT) };
    say('正在使用露天商店…');
    skills.useSkillID(VENDING_SKILL);
  }
  function stopWaiting() {
    if (waiting) page.clearTimeout(waiting.timer);
    waiting = null;
  }
  /** 商品、数量、单价或店名改过之后：之前的价格确认和还没填进去的那一单都作废。 */
  function revised() {
    confirmed = ''; warnings = [];
    if (waiting) { stopWaiting(); say('内容已修改，请重新点“填入开店窗口”。'); }
  }
  function deliver(order) {
    if (order.entity !== entity() || cartSignature(cart()) !== order.signature) return say('手推车刚有变化，没有填入，请核对后重试。');
    const refused = native('Vending')?.lroFill?.(order.rows, order.title) ?? '当前版本不支持自动填入。';
    say(refused || `已填好 ${order.rows.length} 种商品。请核对后，在游戏的开店窗口里点“开店”。`);
  }

  // ---- 模板 ----
  function saveTemplate(name) {
    if (!name) return say('请先填写模板名称。');
    const data = load(), chosen = rows.filter(row => data.draft[row.id]?.on && !row.refused);
    if (!chosen.length) return say('请先勾选要保存的商品。');
    const found = data.templates.findIndex(template => template.name === name);
    if (found < 0 && data.templates.length >= TEMPLATE_LIMIT) return say(`最多保存 ${TEMPLATE_LIMIT} 套模板，请先删除不用的。`);
    const template = { name, title: data.title, rows: chosen.map(row => ({ id: row.id, name: row.name, price: data.draft[row.id].price ?? '', count: data.draft[row.id].count ?? '' })) };
    if (edit(next => { if (found < 0) next.templates.push(template); else next.templates[found] = template; })) { paint(); say(`${found < 0 ? '已保存' : '已更新'}模板“${name}”。`); }
  }
  function applyTemplate(name) {
    const template = load().templates.find(entry => entry.name === name);
    if (!template) return say('请先选择模板。');
    const available = new Set(rows.filter(row => !row.refused).map(row => row.id)), missing = template.rows.filter(row => !available.has(row.id));
    const saved = edit(data => {
      for (const row of rows) if (data.draft[row.id]) data.draft[row.id].on = false;
      for (const { id, price, count } of template.rows) if (available.has(id)) data.draft[id] = { on: true, price, count };
      data.title = template.title;
    });
    if (!saved) return;
    const cancelled = Boolean(waiting);
    revised(); paint();
    say((missing.length ? `手推车里没有：${missing.map(row => row.name).join('、')}。其余已勾选。` : `已套用模板“${name}”。`) + (cancelled ? '请重新点“填入开店窗口”。' : ''));
  }

  // ---- 销售记录 ----
  function listed(packet) {
    const inCart = new Map(cart().map(row => [row.index, row]));
    return merchantRows(packet.itemList).map(row => {
      const own = inCart.get(row.index), source = own?.itemId === row.itemId ? own : row;
      return { index: row.index, itemId: row.itemId, key: source.key, name: describe(source.item).name, price: Number(row.item.price), count: row.count };
    });
  }
  function shopOpened(packet) {
    const account = Number(amd('Engine/SessionStorage')?.AID);
    if (!owner() || !Array.isArray(packet.itemList) || !packet.itemList.length || packet.AID && Number(packet.AID) !== account) return;
    const listing = listed(packet), now = Date.now(), isNew = fresh === entity();
    fresh = null;
    edit(data => {
      let session = isNew ? null : [...data.sessions].reverse().find(entry => resumeSession(entry, listing, now));
      if (!session) {
        // 新摊位开张时，这次连接里的上一个摊位一定已经收了。
        const previous = live?.entity === entity() && data.sessions.find(entry => entry.id === live.id && !entry.ended);
        if (previous) finishSession(previous, '已收摊', now);
        session = startSession(listing, { title: String(native('Vending')?._shopname || ''), cart: cart(), now });
        data.sessions.push(session);
      }
      live = session.ended ? null : { entity: entity(), id: session.id, hidden: 0 };
    });
    paintLedger();
  }
  function sold(packet) {
    if (live?.entity !== entity()) return;
    edit(data => {
      const session = data.sessions.find(entry => entry.id === live.id);
      if (!session || !recordSale(session, { index: packet.index, count: Number(packet.count) }, Date.now())) { say('有一笔售出通知和记录对不上，没有记账。'); return; }
      if (session.ended) live = null;
    });
    paintLedger();
  }
  /** 营业窗口关了就是收摊。断线或回到选角时窗口也会消失，所以要求人还在游戏里，并且连续两次都看不到。 */
  function watchShop() {
    if (!live) return;
    if (live.entity !== entity()) { live = null; paintLedger(); return; }
    if (!assistant.gameplayVisible || ownShopOpen()) { live.hidden = 0; return; }
    if (++live.hidden < 2) return;
    const { id } = live; live = null;
    edit(data => { const session = data.sessions.find(entry => entry.id === id && !entry.ended); if (session) finishSession(session, '已收摊', Date.now()); });
    paintLedger();
  }

  // ---- 界面 ----
  function element(tag, props = {}, ...children) {
    const node = page.document.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
      if (name === 'data') Object.assign(node.dataset, value);
      else if (name === 'role' || name.startsWith('aria-')) node.setAttribute(name, value);
      else node[name] = value;
    }
    node.append(...children.filter(child => child !== null));
    return node;
  }
  const button = (action, text, props = {}) => element('button', { type: 'button', textContent: text, ...props, data: { action, ...props.data } });

  function paintPrepare(data) {
    readCart();
    const list = element('div', { className: 'rows' });
    for (const row of rows) {
      const draft = plain(data.draft[row.id]), low = lowest(row), last = lastSale(data.sessions, row.key);
      const hints = [row.detail, low ? `近一天最低 ${zeny(low)}` : '', last ? `上次售出 ${zeny(last.price)}` : ''].filter(Boolean).join(' · ');
      list.append(element('div', { className: 'row', data: { row: row.id } },
        element('input', { type: 'checkbox', checked: Boolean(draft.on) && !row.refused, disabled: Boolean(row.refused), data: { field: 'on' }, 'aria-label': `卖「${row.name}」` }),
        element('div', { className: 'name' }, element('div', { textContent: `${row.name} × ${row.count}` }), hints ? element('div', { className: 'muted', textContent: hints }) : null),
        ...(row.refused ? [element('div', { className: 'refused', textContent: `${row.refused}，不能卖` })] : [
          element('input', { className: 'count', value: draft.count ?? '', placeholder: '全部', inputMode: 'numeric', maxLength: 5, data: { field: 'count' }, 'aria-label': `「${row.name}」数量` }),
          element('input', { className: 'price', value: draft.price ?? '', placeholder: '单价', inputMode: 'numeric', maxLength: 10, data: { field: 'price' }, 'aria-label': `「${row.name}」单价` })])));
    }
    if (!rows.length) list.append(element('div', { className: 'empty', textContent: owner() ? '手推车里没有物品。' : '进入游戏后才能使用。' }));
    const template = element('select', { className: 'template', 'aria-label': '模板' }, element('option', { value: '', textContent: '选择模板' }), ...data.templates.map(entry => element('option', { value: entry.name, textContent: entry.name })));
    return [
      element('div', { className: 'actions' }, element('input', { className: 'query', type: 'search', placeholder: '搜索商品', value: query, 'aria-label': '搜索商品' }),
        element('label', {}, element('input', { className: 'unpriced', type: 'checkbox', checked: unpricedOnly }), '只看没定价的')),
      list,
      element('div', { className: 'actions' }, element('label', { className: 'grow' }, '店名 ', element('input', { className: 'title', maxLength: 36, value: data.title }))),
      element('div', { className: 'actions' }, template, button('apply', '套用'), button('remove-template', '删除'),
        element('input', { className: 'template-name', placeholder: '模板名称', maxLength: 20, 'aria-label': '模板名称' }), button('save-template', '保存模板')),
      // 只更新文字、不重建按钮：改完单价直接点按钮时，失去焦点会先触发更新，换掉按钮就会丢失这次点击。
      element('div', { className: 'actions' }, element('span', { className: 'grow summary' }), button('fill', '填入开店窗口')),
      element('div', { className: 'warnings' }),
    ];
  }
  function paintFooter() {
    const summary = view?.body.querySelector('.summary');
    if (!summary) return;
    const data = load(), limit = slots();
    let count = 0, total = 0, unknown = 0;
    for (const row of rows) {
      const draft = data.draft[row.id];
      if (!draft?.on || row.refused) continue;
      const price = parseAmount(draft.price, PRICE_MAX), amount = String(draft.count ?? '').trim() ? parseAmount(draft.count, row.count) : row.count;
      count++; if (price && amount) total += price * amount; else unknown++;
    }
    summary.textContent = `已选 ${count}${limit ? ` / ${limit}` : ''} 种，挂牌总额 ${zeny(total)} Z${unknown ? `（${unknown} 种没填好）` : ''}`;
    view.body.querySelector('[data-action="fill"]').textContent = warnings.length ? '仍按这些价格填入' : '填入开店窗口';
    view.body.querySelector('.warnings').replaceChildren(...warnings.map(text => element('div', { className: 'warning', textContent: text })));
    filterRows();
  }
  function filterRows() {
    const words = query.normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean), draft = load().draft;
    for (const node of view.body.querySelectorAll('.row')) {
      const row = rows.find(entry => entry.id === node.dataset.row), text = `${row.name} ${row.detail}`.normalize('NFKC').toLowerCase();
      node.hidden = !words.every(word => text.includes(word)) || unpricedOnly && (Boolean(row.refused) || Boolean(parseAmount(draft[row.id]?.price, PRICE_MAX)));
    }
  }
  function paintSales(data) {
    const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
    const today = salesTotal(data.sessions, midnight.getTime()), all = salesTotal(data.sessions);
    const list = element('div', { className: 'rows' });
    for (const session of [...data.sessions].reverse()) {
      const isLive = live?.id === session.id, state = isLive ? '营业中' : session.ended ? `${session.reason} ${when(session.ended)}` : '销量待核对';
      const total = salesTotal([session]), hints = settling === session.id && !session.ended && !isLive ? suggestSold(session, cart(), data.sessions) : null;
      list.append(element('div', { className: 'session', data: { session: session.id } },
        element('div', { className: 'actions' }, element('strong', { className: 'grow', textContent: session.title || '（店名未知）' }), element('span', { className: 'muted', textContent: `${when(session.started)} 开店 · ${state}` })),
        ...session.items.map((item, n) => element('div', { className: 'sale' }, element('span', { className: 'grow', textContent: `${item.name} · 单价 ${zeny(item.price)}` }),
          element('span', { textContent: `已售 ${item.quantity - item.remaining} / ${item.quantity}` }),
          hints && item.remaining ? element('label', {}, ' 又卖出 ', element('input', { className: 'settle', value: hints[n] ?? '', inputMode: 'numeric', maxLength: 5, data: { item: n }, 'aria-label': `「${item.name}」离线售出数量` }), ` / ${item.remaining}`) : null)),
        element('div', { className: 'actions' }, element('span', { className: 'grow', textContent: `成交 ${zeny(total.amount)} Z` }),
          hints ? button('settle', '确认并结束这次记录') : !session.ended && !isLive ? button('start-settle', '按手推车核对') : null)));
      if (hints) list.append(element('div', { className: 'muted', textContent: '数量按手推车差额估算，只供参考；期间取出、使用或补过货时请自己改，空着的估算不出来。填写还没记录的售出数量，没卖出填 0。' }));
    }
    if (!data.sessions.length) list.append(element('div', { className: 'empty', textContent: '还没有摆摊记录。启用后开店会自动记录。' }));
    return [element('div', { textContent: `今天成交 ${today.count} 件，${zeny(today.amount)} Z；全部记录 ${all.count} 件，${zeny(all.amount)} Z（按挂牌价，未扣手续费）` }), list];
  }
  function paint() {
    if (!view) return;
    paintedFor = owner();
    const data = load(), pending = data.sessions.filter(session => !session.ended && session.id !== live?.id).length;
    const tabs = element('div', { className: 'actions tabs', role: 'tablist' }, ...[['prepare', '准备商品'], ['sales', `销售记录${pending ? `（待核对 ${pending}）` : ''}`]]
      .map(([name, text]) => button('tab', text, { role: 'tab', 'aria-selected': String(tab === name), data: { tab: name } })));
    const scroll = view.body.dataset.tab === tab ? view.body.querySelector('.rows')?.scrollTop : 0;
    view.body.dataset.tab = tab;
    view.body.replaceChildren(tabs, ...(tab === 'prepare' ? paintPrepare(data) : paintSales(data)), element('div', { className: 'status', role: 'status', textContent: message }));
    if (tab === 'prepare') paintFooter();
    view.body.querySelector('.rows').scrollTop = scroll || 0;
  }
  const typing = () => Boolean(view?.shadow.activeElement?.matches('input:not([type="checkbox"]),select'));
  const showing = () => opened && Boolean(view) && !view.host.hidden;
  function paintLedger() { if (showing() && tab === 'sales' && !typing()) paint(); }

  // 换了角色而窗口还是上一个角色的内容时，只刷新，不把这次操作记到新角色名下。
  function outdated() { if (owner() === paintedFor) return false; settling = confirmed = ''; warnings = []; paint(); return true; }
  function changed(target) {
    if (outdated()) return;
    if (target.matches('.query')) { query = target.value; filterRows(); return; }
    if (target.matches('.unpriced')) { unpricedOnly = target.checked; filterRows(); return; }
    let saved;
    if (target.matches('.title')) saved = edit(data => { data.title = target.value; });
    else if (target.dataset.field) {
      const id = target.closest('.row').dataset.row, value = target.type === 'checkbox' ? target.checked : target.value;
      saved = edit(data => {
        const draft = { ...plain(data.draft[id]), [target.dataset.field]: value };
        delete data.draft[id]; data.draft[id] = draft; // 最近改过的排在后面，超出上限时先丢旧的
      });
    } else return;
    revised();
    // 没存上就把界面改回保存过的内容，否则填进去的和看到的会不一样。
    if (saved) paintFooter(); else { paint(); say('保存失败，已改回上次保存的内容。'); }
  }
  function clicked(target) {
    if (outdated()) return;
    const { action } = target.dataset, field = name => view.body.querySelector(name)?.value.trim() || '';
    if (action === 'tab') { tab = target.dataset.tab; settling = ''; message = ''; paint(); }
    else if (action === 'fill') fill();
    else if (action === 'apply') applyTemplate(field('.template'));
    else if (action === 'save-template') saveTemplate(field('.template-name'));
    else if (action === 'remove-template') {
      const name = field('.template');
      if (!name) say('请先选择模板。');
      else if (edit(data => { data.templates = data.templates.filter(entry => entry.name !== name); })) { paint(); say(`已删除模板“${name}”。`); }
    } else if (action === 'start-settle') { settling = target.closest('.session').dataset.session; paint(); }
    else if (action === 'settle') {
      const box = target.closest('.session'), counts = new Map([...box.querySelectorAll('.settle')].map(input => [Number(input.dataset.item), input.value.trim() === '0' ? 0 : parseAmount(input.value, COUNT_MAX)]));
      let done = false;
      const saved = edit(data => { const session = data.sessions.find(entry => entry.id === box.dataset.session); done = settleSession(session, session.items.map((_, n) => counts.has(n) ? counts.get(n) : 0), Date.now()); });
      if (!done) say('每一项都要填 0 到剩余数量之间的整数。'); else if (saved) { settling = ''; paint(); say('已记录。'); }
    }
  }
  function ensureWindow() {
    if (view) return;
    view = createWindow({ title: '开店助手', positionKey: 'merchant', width: 460,
      content: 'input[type="checkbox"]{width:13px;height:13px;min-width:13px;margin:0 3px 0 0;padding:0;border:0;background:none;box-shadow:none;vertical-align:-2px}.rows{max-height:320px;overflow:auto;margin:4px 0;border:1px solid #c8d4e2}.row,.sale{display:flex;align-items:center;gap:5px;padding:3px 4px;border-bottom:1px solid #eee}.name,.grow{flex:1;min-width:0;overflow-wrap:anywhere}.count{width:52px}.price{width:88px}.title{width:260px}.template{width:110px}.template-name{width:90px}.settle{width:46px}.refused{color:#888}.warning,.status{color:#a33}.status{min-height:15px;margin-top:3px}.session{padding:4px;border-bottom:1px solid #c8d4e2}.tabs button[aria-selected="true"]{font-weight:bold;border-color:#39f}.actions{margin:3px 0}' });
    view.body.addEventListener('input', event => {
      if (event.target.matches('.query')) changed(event.target);
      else if (event.target.matches('.title,.price,.count')) revised(); // 还在输入、没保存的内容也算改过
    });
    view.body.addEventListener('change', event => changed(event.target));
    view.body.addEventListener('click', event => { const target = event.target.closest('button[data-action]'); if (target) clicked(target); });
    view.onClose = () => { opened = false; };
  }
  function syncVisibility() { if (view) view.host.hidden = !enabled || !opened || !assistant.gameplayVisible; }

  return {
    get window() { return view; },
    setEnabled(value) {
      enabled = Boolean(value);
      if (!enabled) { opened = false; stopWaiting(); live = fresh = null; }
      syncVisibility();
    },
    open() {
      if (!enabled) return;
      ensureWindow(); opened = true; message = ''; syncVisibility(); paint();
      page.requestAnimationFrame?.(() => assistant.restoreWindowPosition(view.host, view.positionKey));
      focusWindow(view.host);
    },
    /** kind: 'open' 服务器允许开店；'listing' 自己的营业清单；'sold' 售出一笔。 */
    receive(kind, packet) {
      if (!enabled) return;
      if (kind === 'open') {
        fresh = entity();
        if (waiting) { const order = waiting; stopWaiting(); deliver(order); }
      } else if (kind === 'listing') shopOpened(packet);
      else if (kind === 'sold') sold(packet);
    },
    sync() {
      if (!enabled) return;
      watchShop();
      if (!showing() || typing() || outdated()) return;
      if (tab === 'prepare' && cartSignature(cart()) !== signature) paint();
    },
    profileChanged() { stopWaiting(); live = fresh = null; opened = false; confirmed = settling = ''; warnings = []; syncVisibility(); },
    syncVisibility,
  };
}
