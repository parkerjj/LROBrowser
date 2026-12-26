// @vitest-environment jsdom
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractVendorRegion } from './helpers/vendor-runtime';

const source = extractVendorRegion('src/UI/Components/Storage/StorageCommon.js');
const code = source.slice(source.indexOf('function createStorage'), source.indexOf('var init_StorageCommon'));

interface Item { index: number; ITID: number; count?: number; type: number; IsIdentified: number; RefiningLevel?: number }
interface StorageUI {
  _host: HTMLElement; getRoot(): HTMLElement; init(): void; onRemove(): void; onSearch(): void;
  setItems(items: Item[]): void; addItem(item: Item): void; removeItem(index: number, count: number): Item | null;
}
const TYPE = { HEALING: 0, USABLE: 2, ETC: 3, ARMOR: 4, WEAPON: 5, CARD: 6, PETEGG: 7, PETARMOR: 8, AMMO: 10, DELAYCONSUME: 11, SHADOWGEAR: 12, CASH: 18, SEARCH: 99 };
// Descriptions use the wording of the packaged LastRO item table.
const ITEMS: Record<number, { name: string; text?: string[]; weapon?: number }> = {
  501: { name: '红色药水' }, 502: { name: '橙色药水' }, 503: { name: '黄色药水' }, 602: { name: '蝴蝶翅膀' },
  1201: { name: '短剑', weapon: 1 }, 1101: { name: '剑', weapon: 2 }, 1701: { name: '弓', weapon: 11 }, 1202: { name: '匕首', weapon: 1 },
  2301: { name: '棉衬衫', text: ['穿着非常舒服.', '^000088系列^000000: 盔甲 防御: 10', '装备: 所有职业'] },
  2101: { name: '圆盾', text: ['系列: 盾牌 防御: 20', '装备: 所有职业'] },
  2220: { name: '宽边帽', text: ['系列: 帽子 防御: 2', '位置: 头上 重量: 20', '装备: 所有职业'] },
  2601: { name: '戒指', text: ['系列: 装饰品', '装备: 初心者之外所有职业'] },
  4035: { name: '兽人女战士卡片', text: ['系列: 卡片', '装备: 武器'] },
  4001: { name: '波利卡片', text: ['系列: 卡片', '装备: 盔甲'] },
  4056: { name: '尘土蛾卡片', text: ['系列: 卡片', '装备: 相关物'] },
};

function open(tab: number, saved: { orderBy?: string } = {}) {
  const preferences: Record<string, unknown> & { save: () => void } = { save: vi.fn() };
  class GUIComponent {
    static MouseMode = { STOP: 1 };
    _host = document.createElement('div');
    root = document.createElement('div');
    ui = { hide() {}, show() {} };
    constructor() {
      this.root.innerHTML = '<div class="tabs"></div><div class="overlay"></div><div class="container"><div class="content"></div></div><input id="storage-search-input">'
        + '<select class="storage-order-by"><option value="BASE"></option><option value="UPGRADE"></option><option value="DOWNGRADE"></option><option value="CATEGORY"></option></select>';
      this._host.append(this.root); document.body.append(this._host);
    }
    getRoot() { return this.root; }
    draggable() {}
  }
  class StorageFilter { append() {} setItems() {} addItem() {} removeItem() {} remove() {} }
  const context = {
    GUIComponent, document, window, ItemType_default: TYPE,
    DB: {
      INTERFACE_PATH: '', getItemInfo: (id: number) => ({ id }),
      getItemName: (item: Item) => (item.RefiningLevel ? `+${item.RefiningLevel} ` : '') + ITEMS[item.ITID]!.name,
      getPreferredItemDescription: (info: { id: number }) => (ITEMS[info.id]!.text ?? []).join('\n'),
      getWeaponType: (id: number) => ITEMS[id]!.weapon ?? 0,
    },
    Preferences: { get: (_key: string, defaults: object) => Object.assign(preferences, defaults, { tab }, saved) },
    Client: { loadFile() {} }, UIManager: { addComponent: (component: StorageUI) => component }, StorageFilter,
  };
  const storage = runInNewContext(`${code}\ncreateStorage({ name: 'Storage', StorageFilter, hasSearch: true, hasOrderBy: true, htmlText: '', cssText: '' })`, context) as StorageUI;
  storage.init();
  const select = storage.getRoot().querySelector('select')!;
  return {
    storage, preferences, select,
    names: () => [...storage.getRoot().querySelectorAll('.content .item .name')].map(node => node.textContent),
    rows: () => [...storage.getRoot().querySelectorAll('.content .item')],
    choose(value: string) { select.value = value; select.dispatchEvent(new Event('change')); },
  };
}
const item = (index: number, ITID: number, type: number, RefiningLevel = 0): Item => ({ index, ITID, type, count: 1, IsIdentified: 1, RefiningLevel });
afterEach(() => document.body.replaceChildren());

describe('native storage display order', () => {
  it('keeps the server order by default and sorts by Chinese name either way, ignoring the refine prefix', () => {
    const view = open(3);
    view.storage.setItems([item(1, 1201, 5, 7), item(2, 1101, 5), item(3, 1202, 5), item(4, 1701, 5, 10)]);
    expect(view.names()).toEqual(['+7 短剑', '剑', '匕首', '+10 弓']);
    view.choose('UPGRADE');
    expect(view.names()).toEqual(['匕首', '+7 短剑', '+10 弓', '剑']);
    view.choose('DOWNGRADE');
    expect(view.names()).toEqual(['剑', '+10 弓', '+7 短剑', '匕首']);
    view.choose('BASE');
    expect(view.names()).toEqual(['+7 短剑', '剑', '匕首', '+10 弓']);
  });

  it('groups weapons by type, armour by slot and cards by the slot they fit', () => {
    const arms = open(3, { orderBy: 'CATEGORY' });
    arms.storage.setItems([item(1, 1701, 5), item(2, 1101, 5), item(3, 1201, 5), item(4, 1202, 5)]);
    expect(arms.names()).toEqual(['匕首', '短剑', '剑', '弓']);
    const armour = open(2, { orderBy: 'CATEGORY' });
    armour.storage.setItems([item(1, 2601, 4), item(2, 2101, 4), item(3, 2301, 4), item(4, 2220, 4)]);
    expect(armour.names()).toEqual(['宽边帽', '棉衬衫', '圆盾', '戒指']);
    const cards = open(5, { orderBy: 'CATEGORY' });
    cards.storage.setItems([item(1, 4056, 6), item(2, 4001, 6), item(3, 4035, 6)]);
    expect(cards.names()).toEqual(['兽人女战士卡片', '波利卡片', '尘土蛾卡片']);
    const items = open(0, { orderBy: 'CATEGORY' });
    items.storage.setItems([item(1, 602, 2), item(2, 501, 0), item(3, 502, 0)]);
    expect(items.names()).toEqual(['橙色药水', '红色药水', '蝴蝶翅膀']);
  });

  it('remembers the choice for the next time the warehouse opens', () => {
    const view = open(0);
    expect(view.select.value).toBe('BASE');
    view.choose('CATEGORY');
    expect(view.preferences.orderBy).toBe('CATEGORY');
    expect(view.preferences.save).toHaveBeenCalled();
    expect(open(0, { orderBy: 'CATEGORY' }).select.value).toBe('CATEGORY');
  });

  it('places one deposited item without rebuilding the other rows', () => {
    const view = open(0, { orderBy: 'UPGRADE' });
    view.storage.setItems([item(1, 503, 0), item(2, 501, 0)]);
    const before = view.rows();
    expect(view.names()).toEqual(['红色药水', '黄色药水']);
    view.storage.addItem(item(3, 502, 0));
    expect(view.names()).toEqual(['橙色药水', '红色药水', '黄色药水'].sort(new Intl.Collator('zh-CN').compare));
    expect(before.every(row => view.rows().includes(row))).toBe(true);
    view.storage.addItem(item(3, 502, 0));
    expect(view.rows()).toHaveLength(3);
    expect(view.rows().find(row => row.getAttribute('data-index') === '3')!.querySelector('.count')!.textContent).toBe('2');
    view.storage.addItem(item(4, 1201, 5));
    expect(view.rows()).toHaveLength(3);
    view.storage.removeItem(1, 1);
    expect(view.names()).toEqual(['橙色药水', '红色药水'].sort(new Intl.Collator('zh-CN').compare));
  });

  it('sorts search results and a server list delivered in several parts', () => {
    const view = open(0, { orderBy: 'DOWNGRADE' });
    view.storage.setItems([item(1, 501, 0), item(2, 602, 2)]);
    view.storage.setItems([item(3, 503, 0), item(4, 502, 0)]);
    const expected = ['红色药水', '蝴蝶翅膀', '黄色药水', '橙色药水'].sort((a, b) => new Intl.Collator('zh-CN').compare(b, a));
    expect(view.names()).toEqual(expected);
    view.storage.getRoot().querySelector('input')!.value = '药水';
    view.storage.onSearch();
    expect(view.names()).toEqual(expected.filter(name => name.includes('药水')));
  });
});
