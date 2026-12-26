// 赏金任务看板。已接任务读原生任务日志，未接任务来自赏金猎人的对话菜单。
// 这里只读游戏状态；传送和搜索都要玩家点按钮，并走客户端原有流程。
import { clientKnowledge, clientMonsterMaps, findClientMonsters } from './lro-client-knowledge.mjs';
import { setAssistantInnerHTML } from './lro-assistant-dom.mjs';

// 任务文字里的地点写法与传送点名称不一致，逐个列出，不做模糊匹配，避免传错地方。
const PLACE_NAMES = {
  'treasure-gef_dun01': ['吉芬地下密穴2层', '吉芬地下洞穴2层'],
  'treasure-gef_dun02': ['吉芬地下密穴3层', '吉芬地下洞穴3层'],
  'treasure-xmas_dun02': ['玩具分类场', '玩具工厂分类场'],
  'treasure-mjolnir_04': ['妙勒尼山脉区域4', '妙尼山脉区域4', '妙勒尼山脉4'],
  'treasure-in_sphinx5': ['史芬克斯密穴5层'],
  'treasure-treasure02': ['沉没之船2层', '沉船2层', '沉没之船2'],
  'treasure-pay_fild11': ['斐扬树林区域11', '斐扬森林区域11', '斐扬树林11'],
  'treasure-prt_sewb4': ['普隆德拉下水道4层', '普隆地下水道4层'],
  'treasure-gef_fild14': ['西边兽人村落'],
  'treasure-moc_fild17': ['苏克拉特沙漠区域17'],
  'treasure-gon_dun03': ['昆仑武陵道院'],
  'treasure-moc_pryd04': ['金字塔迷宫4层', '金字塔4层'],
  'treasure-anthell02': ['蚂蚁地狱密穴2层'],
  'treasure-pay_dun04': ['废弃村落5层'],
  'treasure-orcsdun01': ['兽人地下洞窟1层'],
  'treasure-gl_cas02': ['克雷斯特汉姆古城地上2层'],
  'treasure-gl_chyard': ['克雷斯特汉姆古城地下公墓'],
  'delivery-undersea': ['海底洞穴1层', '海洞1层'],
  'delivery-prontera-sewer': ['下水道1层'],
  'find-spotted-cat': ['走失的花斑喵'],
  'find-adventurer': ['迷路的探险家']
};
const RETURN_TEXT = /回程和赏金猎人对话/;
const EMPTY_MENU = /^(?:当前|目前|今天|今日|本轮)?(?:暂无|没有|尚无)(?:可接取|可领取|可接|可用)?的?(?:个人|世界)?赏金(?:任务|清单)?[。！!]?$/u;

const placeKey = text => String(text || '').normalize('NFKC').toLowerCase().replace(/\s+/gu, '').replace(/楼/g, '层');

export function createBountyClassifier({ destinations, parseLabel, stripSuffix }) {
  const places = { treasure: new Map(), delivery: new Map(), find: new Map() };
  for (const point of destinations) {
    const group = places[point.group];
    if (!group) continue;
    const names = [point.group === 'delivery' ? point.mapLabel : point.title, ...(PLACE_NAMES[point.id] || [])];
    for (const name of names) group.set(placeKey(name), point.id);
  }
  // info 只在已接任务时提供；返回 null 表示这一行不是赏金任务。
  return function classifyBounty(value, info = null) {
    const label = String(value || '').replace(/\s+/gu, ' ').trim();
    const text = label.replace(/^[[【]赏金[\]】]\s*/u, '');
    if (info && RETURN_TEXT.test(info.description)) return { kind: 'return', label };
    const match = text.match(/^[[【]([^\]】]{1,8})[\]】]\s*[-－—：:]?\s*(.+)$/u) || text.match(/^(.{1,6}?)任务\s*[-－—：:]\s*(.+)$/u);
    if (!match) return null;
    const category = match[1].trim().replace(/^(?:超高|初|中|高)[级級]/u, ''), rest = match[2];
    if (/^(?:狩[猎獵]|BOSS)$/iu.test(category)) {
      const name = parseLabel(`[狩猎] ${rest}`)?.name.replace(/^(?:猎杀|獵殺|狩猎|狩獵|击败|击杀)\s*/u, '');
      return name ? { kind: 'monster', group: 'hunt', label, name } : null;
    }
    if (/^(?:收集|采集|採集)$/u.test(category)) {
      const parsed = parseLabel(`[收集] ${rest}`);
      if (!parsed) return { kind: 'other', label };
      return parsed.kind === 'monster' ? { kind: 'monster', group: 'collect', label, name: parsed.name }
        : { kind: 'item', group: 'collect', label, name: parsed.name, ...(info?.items?.[0] ? { itemId: Number(info.items[0][0]), amount: Number(info.items[0][1]) } : {}) };
    }
    if (/^挑[战戰]$/u.test(category)) return { kind: 'other', label };
    const group = /^(?:挖[宝寶]|[寻尋][宝寶])$/u.test(category) ? 'treasure'
      : /^(?:送[货貨]|运送)$/u.test(category) ? 'delivery' : /^(?:[寻尋]找|找人)$/u.test(category) ? 'find' : '';
    if (!group) return null;
    const name = stripSuffix(rest).replace(/^(?:前往|去往|送往|送到|到达|找到位于|找到|寻找)\s*/u, '')
      .replace(/\s*[（(]\s*\d+\s*[,，]\s*\d+\s*[）)]$/u, '').replace(/的?(?:寻宝者|喵喵(?:NPC)?|[宝寶]藏)$/u, '').trim();
    const described = String(info?.description || '').match(/位于(.+?)的(?:寻宝者|喵喵)/u)?.[1];
    return { kind: 'fixed', group, label, name, dest: places[group].get(placeKey(name)) || places[group].get(placeKey(described)) || '' };
  };
}

// 一条任务有多个目标时逐个列出，这样每个目标都能传送到自己的地图。
export function acceptedBountyTasks(quests, classify, now = Date.now()) {
  const tasks = [];
  for (const quest of quests) {
    if (Number(quest.end_time) > 0 && Number(quest.end_time) * 1000 < now) continue;
    const base = classify(quest.title, quest);
    if (!base && !quest.known && !quest.hunts.length) continue;
    const key = `quest:${quest.questID}`;
    if (base?.kind === 'return' || !quest.hunts.length) {
      tasks.push({ ...(base || { kind: 'other', label: quest.title }), key, accepted: true });
      continue;
    }
    const done = hunt => hunt.maxCount > 0 && hunt.huntCount >= hunt.maxCount;
    const finished = quest.hunts.every(done);
    for (const hunt of quest.hunts) {
      tasks.push({ kind: finished ? 'return' : done(hunt) ? 'other' : 'monster', group: base?.group || 'hunt', key: `${key}:${hunt.mobGID}`, accepted: true,
        label: quest.hunts.length > 1 ? `${quest.title} · ${hunt.mobName}` : quest.title,
        name: hunt.mobName, mobId: hunt.mobGID, progress: hunt.maxCount > 0 ? `${hunt.huntCount}/${hunt.maxCount}` : '' });
    }
  }
  return tasks;
}

export function createBountyBoard({ page, assistant, storageKey, readJson, writeJson, createWindow, focusWindow, escapeHtml, destinations, classify, travel }) {
  const hunters = destinations.filter(point => point.group === 'bounty');
  let view = null, opened = false, timer = null, token = 0, signature = '';
  let note = '', travelId = '', tasks = [], owner = '';
  // 换角色后原生任务日志可能还是上一个角色的，收到新角色自己的列表前不展示。
  let firstOwner = '';
  const received = { quests: '', hunting: '' };

  const sessionOwner = () => {
    const session = assistant.getAmdModule('Engine/SessionStorage');
    const gid = session?.GID || session?.Character?.GID;
    return session?.AID && gid ? `${session.AID}:${gid}` : '';
  };
  const ready = () => {
    if (!assistant.gameplayVisible || !assistant.settings.bountyEnabled) return false;
    const context = travel().context();
    return Boolean(context.identity && context.map && !context.loading);
  };
  const readSaved = () => {
    const saved = readJson(`${storageKey}:${owner}`, null);
    return { city: hunters.some(point => point.id === saved?.city) ? saved.city : hunters[0].id,
      savedAt: Number(saved?.savedAt) || 0, labels: Array.isArray(saved?.labels) ? saved.labels.filter(label => typeof label === 'string') : [] };
  };
  const writeSaved = patch => {
    let ok = false;
    try { ok = writeJson(`${storageKey}:${owner}`, { ...readSaved(), ...patch }) !== false; } catch { /* 下面统一提示 */ }
    if (!ok) note = '清单保存失败，请检查浏览器存储空间。';
  };
  const syncOwner = () => {
    const current = sessionOwner();
    if (!current || current === owner) return;
    owner = current; firstOwner ||= current;
    token++; note = ''; travelId = ''; tasks = []; signature = '';
  };
  const collect = (settle = false) => {
    const snapshot = assistant.getAmdModule('UI/Components/Quest/Quest')?.lroReadBounties?.() || [];
    const accepted = acceptedBountyTasks(snapshot.filter(quest => (received[quest.fromHuntingList ? 'hunting' : 'quests'] || firstOwner) === owner), classify);
    const taken = offer => accepted.some(task => (offer.dest && offer.dest === task.dest)
      || (offer.name && offer.name === task.name && offer.group === task.group) || offer.label === task.label);
    const saved = readSaved();
    const known = saved.labels.map(label => classify(label)).filter(Boolean), offers = known.filter(offer => !taken(offer));
    // 接过的任务从清单里删掉，否则做完交掉后又会显示成“可接”。只在刚收到服务器列表时删：
    // 平时任务日志可能还留着刚交掉的旧任务，会把猎人新给的同名任务误删。
    if (settle && offers.length < known.length) writeSaved({ labels: offers.map(offer => offer.label) });
    return { saved, tasks: [...accepted, ...offers.map(offer => ({ ...offer, key: `menu:${offer.label}`, accepted: false }))] };
  };

  const go = id => {
    note = ''; travelId = id;
    travel().request(id);
  };
  const act = async (key, action) => {
    sync();
    const task = tasks.find(row => row.key === key);
    if (!task || !ready()) return;
    const run = ++token, who = owner;
    if (task.kind === 'item') { assistant.searchBountyItem(task.itemId ? `#${task.itemId}` : task.name); return; }
    if (task.kind === 'return') { go(readSaved().city); sync(); return; }
    if (task.kind === 'fixed') { if (task.dest) go(task.dest); sync(); return; }
    if (task.kind !== 'monster') return;
    if (action === 'info') { assistant.encyclopedia.openMonsterMap(task.mobId || assistant.resolveBountyMonsterId(task.name) || task.name, task.name); return; }
    note = `正在查找${task.name}的出没地图…`; travelId = ''; sync();
    const current = () => run === token && who === owner && opened && ready();
    try {
      const data = await clientKnowledge(assistant);
      if (!current()) return;
      const ids = task.mobId ? [task.mobId] : findClientMonsters(data, assistant.resolveBountyMonsterId(task.name), task.name).map(([id]) => id);
      const navigation = assistant.getAmdModule('DB/WorldMapData')?.navigationMobs;
      const best = ids.flatMap(id => clientMonsterMaps(data, navigation, id)).sort((a, b) => (b[2] ?? -1) - (a[2] ?? -1))[0];
      if (!best) throw new Error(`客户端资料没有${task.name}的出没地图`);
      const [map, info, count] = best;
      const teleport = assistant.getAmdModule('UI/WorldMapActions')?.teleport;
      if (typeof teleport !== 'function') throw new Error('原生传送功能尚未就绪');
      note = `${task.name}：${info.name || map}（${map}）${count === null ? '' : `，资料数量 ${count} 只`}`;
      sync();
      const sent = await teleport(map);
      if (current() && !sent) { note += '。未发送传送请求。'; sync(); }
    } catch (error) {
      if (current()) { note = error?.message || '无法取得怪物地图'; sync(); }
    }
  };

  const ensureWindow = () => {
    if (view) return view;
    view = createWindow({ title: '赏金任务看板', positionKey: 'bountyBoard', width: 380,
      content: '.city,.task{display:flex;gap:6px;align-items:center}.city{padding-bottom:5px}.city select,.task span{flex:1;min-width:0}.task{border-top:1px solid #ddd;padding:4px 0}.task-list{max-height:44vh;overflow:auto}.task small,.board-note{color:#536779}.board-note{padding-top:5px;border-top:1px solid #ddd}' });
    view.panel.setAttribute('role', 'dialog');
    view.panel.setAttribute('aria-label', '赏金任务看板');
    setAssistantInnerHTML(view.body, `<div class="city"><select aria-label="赏金猎人所在城市">${hunters.map(point => `<option value="${point.id}">${escapeHtml(point.mapLabel)}赏金猎人</option>`).join('')}</select><button type="button" class="city-go">传送</button></div><div class="task-list"></div><div class="board-note" role="status"></div>`);
    view.body.querySelector('select').addEventListener('change', event => { syncOwner(); if (owner) writeSaved({ city: event.target.value }); });
    view.body.querySelector('.city-go').addEventListener('click', () => { if (!ready()) return; token++; go(view.body.querySelector('select').value); sync(); });
    view.body.querySelector('.task-list').addEventListener('click', event => {
      const button = event.target.closest('[data-task]');
      if (button) void act(button.dataset.task, button.dataset.action);
    });
    view.shadow.querySelector('.close').addEventListener('click', close);
    return view;
  };

  function sync() {
    if (!view || view.host.hidden) return;
    syncOwner();
    if (!owner) return;
    const collected = collect(), moving = travel().pending;
    tasks = collected.tasks;
    const status = note || (travelId && travel().statusId === travelId ? travel().status : '')
      || (collected.saved.savedAt ? `可接清单读取于 ${new Date(collected.saved.savedAt).toLocaleString('zh-CN', { hour12: false })}，与赏金猎人对话可更新。` : '与赏金猎人对话后，这里会列出可接任务。');
    const next = JSON.stringify([owner, tasks, status, collected.saved.city, moving?.destination.id]);
    // 内容没变就不写 DOM，避免打断玩家正在点的按钮。
    if (next === signature) return;
    signature = next;
    const button = (task, action, text) => `<button type="button" data-task="${escapeHtml(task.key)}" data-action="${action}"${moving && action === 'go' ? ' disabled' : ''}>${text}</button>`;
    const actions = task => task.kind === 'item' ? button(task, 'search', '搜商店')
      : task.kind === 'monster' ? button(task, 'info', '查怪物') + button(task, 'go', '传送')
        : task.kind === 'return' ? button(task, 'go', '回赏金猎人')
          : task.kind === 'fixed' && task.dest ? button(task, 'go', '传送') : '';
    setAssistantInnerHTML(view.body.querySelector('.task-list'), tasks.map(task => `<div class="task"><span><small>${task.accepted ? '已接' : '可接'}</small> ${escapeHtml(task.label)}${task.amount > 0 ? ` ×${task.amount}` : ''}${task.progress ? `（${escapeHtml(task.progress)}）` : ''}</span>${actions(task)}</div>`).join('') || '<div class="task"><span>当前没有赏金任务。</span></div>');
    view.body.querySelector('select').value = collected.saved.city;
    view.body.querySelector('.city-go').disabled = Boolean(moving);
    view.body.querySelector('.board-note').textContent = status;
  }

  function syncVisibility(visible = assistant.gameplayVisible) {
    if (!view) return;
    const hidden = !opened || !visible || !assistant.settings.bountyEnabled;
    if (view.host.hidden !== hidden) view.host.hidden = hidden;
    if (hidden && timer !== null) { page.clearInterval(timer); timer = null; }
    if (!hidden && timer === null) { timer = page.setInterval(sync, 1000); signature = ''; sync(); }
  }

  function close() { opened = false; token++; note = ''; syncVisibility(); }

  return {
    get window() { return view; },
    get tasks() { return tasks; },
    // 赏金猎人菜单打开时调用；其他 NPC 的菜单不会改动已保存的清单。
    capture(labels) {
      if (!ready()) return;
      syncOwner();
      if (!owner) return;
      const offers = labels.map(label => classify(label)).filter(Boolean);
      const recognised = offers.some(offer => offer.kind === 'monster' || offer.kind === 'item' || offer.dest);
      if (!recognised && !labels.some(label => EMPTY_MENU.test(String(label).trim()))) return;
      note = '';
      writeSaved({ savedAt: Date.now(), labels: offers.map(offer => offer.label) });
      sync();
    },
    // kind：'quests' 为角色任务列表，'hunting' 为服务器赏金列表。
    listReceived(kind) {
      received[kind] = sessionOwner(); firstOwner ||= received[kind];
      if (!assistant.settings.bountyEnabled) return;
      syncOwner();
      if (kind === 'hunting' && owner && readSaved().labels.length) collect(true);
    },
    open() {
      if (!assistant.settings.bountyEnabled) return;
      ensureWindow();
      opened = true;
      syncVisibility();
      if (view.host.hidden) return;
      signature = ''; sync();
      focusWindow(view.host);
      assistant.restoreWindowPosition(view.host, view.positionKey);
    },
    close, sync, syncVisibility,
    // 不同服务器的账号编号可能相同，换服后一律等新列表到了再展示。
    profileChanged() { close(); owner = ''; firstOwner = received.quests = received.hunting = 'changed'; }
  };
}
