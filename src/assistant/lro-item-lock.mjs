import { setAssistantInnerHTML } from './lro-assistant-dom.mjs';
import { componentRoot, containerItems } from './lro-assistant-ui.mjs';

// 装备锁：只拦玩家在界面上的手动处置。检查点在原生界面入口（ManualItemGuard），
// 不包装发包函数；KE 直接发包，不受影响。
const ACTIONS = { drop: '丢在地上', cart: '放入手推车', trade: '交易', sell: '卖给 NPC', buyingStore: '卖给收购商店', vending: '摆摊出售' };

/**
 * 客户端没有物品的永久编号，因此属性完全相同的物品共用一把锁；不含位置、数量、损坏等会变的内容。
 * 存仓和放手推车的更新封包把阶级叫 grade，而且不带到期时间，所以到期时间不参与识别。
 */
export function itemLockKey(item) {
  if (!(Number(item?.ITID) > 0)) return '';
  const number = value => Number(value) || 0;
  return JSON.stringify([number(item.ITID), number(item.RefiningLevel), number(item.enchantgrade || item.grade),
    [1, 2, 3, 4].map(n => number(item.slot?.[`card${n}`])),
    [1, 2, 3, 4, 5].map(n => [number(item.Options?.[n]?.index), number(item.Options?.[n]?.value), number(item.Options?.[n]?.param)]).filter(option => option[0])]);
}

export function createItemLock({ page, assistant, guard, storageKey, readJson, writeJson, createWindow, focusWindow, categories, classify }) {
  let enabled = false, opened = false, view = null, viewed = null;
  const amd = name => assistant.getAmdModule(name);
  const account = () => Number(amd('Engine/SessionStorage')?.AID) || 0;

  function rules() {
    const saved = readJson(`${storageKey}:${account()}`, null);
    const booleans = value => Object.fromEntries(Object.entries(value && typeof value === 'object' ? value : {}).filter(entry => typeof entry[1] === 'boolean'));
    return { categories: booleans(saved?.categories), items: booleans(saved?.items) };
  }
  function edit(change) {
    if (!account()) return false;
    const next = rules(); change(next);
    let saved = false;
    try { saved = writeJson(`${storageKey}:${account()}`, next); } catch { /* 按保存失败处理。 */ }
    paintButton(); paintSettings();
    return saved;
  }
  const locked = (item, current = rules()) => current.items[itemLockKey(item)] ?? current.categories[classify(item)] ?? false;

  function check(action, items) {
    const current = rules(), blocked = items.filter(item => locked(item, current));
    if (!blocked.length) return '';
    const name = amd('DB/DBManager')?.getItemName?.(blocked[0], { showItemOptions: false }) || `物品 #${blocked[0].ITID}`;
    return `「${name}」${blocked.length > 1 ? `等 ${blocked.length} 件物品` : ''}已上锁，不能${ACTIONS[action]}。可在物品详情中解锁。`;
  }

  function owned(item) {
    const key = itemLockKey(item);
    if (!key) return false;
    const worn = amd('UI/Components/Equipment/Equipment')?.lroReadEquipment?.().map(entry => entry.item) || [];
    return ['Inventory/Inventory', 'Storage/Storage', 'OnPushCart/OnPushCart'].flatMap(name => containerItems(amd(`UI/Components/${name}`)) || [])
      .concat(worn).some(entry => itemLockKey(entry) === key);
  }
  function paintButton() {
    const root = componentRoot(amd('UI/Components/ItemInfo/ItemInfo'));
    let bar = root?.querySelector('.lro-item-lock');
    if (!enabled || !viewed) { bar?.remove(); return; }
    if (!root) return;
    if (!bar) {
      bar = page.document.createElement('div'); bar.className = 'lro-item-lock';
      bar.style.cssText = 'margin-top:3px;padding:3px 6px;background:#fff;border-radius:5px;pointer-events:auto';
      const button = page.document.createElement('button'); button.type = 'button'; button.className = 'ui-btn';
      for (const type of ['pointerdown', 'mousedown']) button.addEventListener(type, event => event.stopPropagation());
      button.addEventListener('click', event => {
        event.preventDefault(); event.stopPropagation();
        const item = viewed, next = !locked(item);
        const saved = edit(current => {
          // 与分类设置一致时不必单独记录。
          if (next === (current.categories[classify(item)] ?? false)) delete current.items[itemLockKey(item)];
          else current.items[itemLockKey(item)] = next;
        });
        if (!saved) button.textContent = '保存失败，请重试';
      });
      bar.append(button); (root.querySelector('.ItemInfo') || root).append(bar);
    }
    const button = bar.firstElementChild, on = locked(viewed);
    button.textContent = on ? '🔒 已上锁，点此解锁' : '🔓 未上锁，点此上锁';
    button.title = '属性完全相同的物品会一起上锁或解锁';
    button.setAttribute('aria-pressed', String(on));
  }

  function paintSettings() {
    if (!view) return;
    const current = rules();
    for (const box of view.body.querySelectorAll('[data-category]')) box.checked = current.categories[box.dataset.category] ?? false;
    view.body.querySelector('.status').textContent = account() ? '' : '进入游戏后才能设置。';
  }
  function ensureWindow() {
    if (view) return;
    view = createWindow({ title: '装备锁', positionKey: 'itemLockSettings', width: 300,
      content: '.lock-grid{display:grid;grid-template-columns:1fr 1fr;gap:4px 8px;margin-bottom:6px}.lock-grid label{display:flex;align-items:center;gap:4px}.hint{color:#666;margin-top:3px}.status{min-height:15px;margin-top:4px;color:#a33}' });
    setAssistantInnerHTML(view.body, `<div class="lock-grid">${categories.map(([key, label]) => `<label><input type="checkbox" data-category="${key}">${label}</label>`).join('')}</div>
      <div class="hint">勾选的类别全部上锁；单件物品在物品详情窗口里上锁或解锁，优先于类别。</div>
      <div class="hint">上锁后不能手动丢弃、交易、放入手推车、摆摊、卖给 NPC 或收购商店。存仓库、使用、穿戴、邮寄不受限制。</div>
      <div class="hint">精炼、插卡或附魔后属性变了，需要重新给单件上锁。</div>
      <div class="hint">只管手动操作。KE 按自己的配置处理物品，不看这里的锁。</div><div class="status" role="status"></div>`);
    view.body.addEventListener('change', event => {
      const key = event.target.dataset?.category;
      if (!key) return;
      const saved = edit(current => { if (event.target.checked) current.categories[key] = true; else delete current.categories[key]; });
      if (!saved && account()) view.body.querySelector('.status').textContent = '保存失败，请重试。';
    });
    view.onClose = () => { opened = false; };
  }
  function syncVisibility() { if (view) view.host.hidden = !enabled || !opened || !assistant.gameplayVisible; }

  return {
    get window() { return view; },
    setEnabled(value) {
      enabled = Boolean(value);
      if (guard) guard.check = enabled ? check : null;
      if (!enabled) opened = false;
      paintButton(); syncVisibility();
    },
    itemViewed(item) { viewed = enabled && owned(item) ? item : null; paintButton(); },
    openSettings() {
      if (!enabled) return;
      ensureWindow(); opened = true; paintSettings(); syncVisibility();
      page.requestAnimationFrame?.(() => assistant.restoreWindowPosition(view.host, view.positionKey));
      focusWindow(view.host);
    },
    profileChanged() { viewed = null; opened = false; paintButton(); syncVisibility(); },
    syncVisibility,
  };
}
