// @vitest-environment jsdom
import vm from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractVendorRegion } from './helpers/vendor-runtime';

interface Item { index: number; ITID: number; type: number; count?: number; IsIdentified: number; IsDamaged?: number }
interface Row { index: number; ITID: number; count: number; price: number }
interface NativeVending {
  isOpen: boolean; Type: { VENDING_STORE: number; BUYING_STORE: number };
  setType(type: number): void; onVendingSkill(packet: { itemcount: number }): void; onBuyingSkill(packet: { itemcount: number }): void; onSubmit(): void; append(): void; onKeyDown(event: KeyboardEvent): boolean; lroFill(rows: Row[], title: string): string;
}

function fixture(slots = 4) {
  const host = document.createElement('div'); document.body.append(host);
  const sent: { storeName: string; storeList: Row[] }[] = [], messages: number[] = [];
  const cart = { list: [
    { index: 2, ITID: 501, type: 0, count: 300, IsIdentified: 1 }, { index: 5, ITID: 1201, type: 5, count: 1, IsIdentified: 1 },
    { index: 6, ITID: 1201, type: 5, count: 1, IsIdentified: 1 }, { index: 7, ITID: 1202, type: 5, count: 1, IsIdentified: 0 }, { index: 8, ITID: 1203, type: 5, count: 1, IsIdentified: 1, IsDamaged: 1 },
  ] as Item[], getItemByIndex: (index: number) => cart.list.find(item => item.index === index) ?? null };
  class GUIComponent {
    static MouseMode = { STOP: 0 }; _host = host; onAppend?(): void; onRemove?(): void; draggable() {} focus() {} _fixPositionOverflow() {} getRoot() { return host; }
    isEditableFocused() { return false; }
    append() { document.body.append(host); this.onAppend?.(); }
    remove() { if (!host.parentNode) return; this.onRemove?.(); host.remove(); }
  }
  class OpenStore { storeName = ''; result = 0; storeList: Row[] = []; }
  const inits = ['DBManager', 'NetworkManager', 'PacketStructure', 'ItemType', 'Client', 'Preferences$1', 'SessionStorage', 'MouseEventHandler', 'KeyEventHandler', 'UIManager',
    'GUIComponent', 'Elements', 'ItemInfo', 'InputBox', 'CartItems', 'VendingModelMessage', 'Renderer', 'Inventory', 'BasicInfo'];
  const context = vm.createContext({ document, window, console, GUIComponent, CartItems_default: cart, KEYS: {}, Mouse: {}, SessionStorage_default: { zeny: 1 },
    ItemType_default: { WEAPON: 5, ARMOR: 4, SHADOWGEAR: 12, PETEGG: 7, PETARMOR: 8 }, Preferences: { get: (_name: string, value: object) => ({ ...value, save() {} }) },
    DB: { INTERFACE_PATH: '', getItemInfo: () => ({}), getItemName: (item: Item) => `物品${item.ITID}`, getMessage: () => '' }, Client: { loadFile: vi.fn() },
    UIManager: { addComponent: (component: unknown) => component }, VendingModelMessage_default: { setInit: (id: number) => messages.push(id), onRemove() {} },
    PACKET: { CZ: { REQ_OPENSTORE2: OpenStore, REQ_OPEN_BUYING_STORE: OpenStore } }, Network: { sendPacket: (packet: OpenStore) => sent.push({ storeName: packet.storeName, storeList: packet.storeList.map(row => ({ ...row })) }) },
    allowManualItemAction: () => true, lastroBindNestedWindowState() {}, Renderer: { width: 800, height: 600 },
    BasicInfoController: { getUI: () => ({}) }, InventoryController: { getUI: () => ({ list: [] }) } });
  vm.runInContext('function __esmMin(fn) { return () => fn(); }\n' + inits.map(name => `function init_${name}() {}`).join('\n') + '\n'
    + ['Vending.html?raw', 'Vending.css?raw', 'Vending.js'].map(name => extractVendorRegion('src/UI/Components/Vending/' + name)).join('\n')
    + '\ninit_Vending(); globalThis.vending = Vending; globalThis.html = Vending.render();', context);
  const vending = context.vending as NativeVending;
  host.innerHTML = context.html as string;
  const open = () => { vending.setType(vending.Type.VENDING_STORE); vending.onVendingSkill({ itemcount: slots }); };
  const offered = () => [...host.querySelectorAll<HTMLElement>('.OutputWindow .item')].map(node => Number(node.dataset.index));
  return { host, cart, vending, sent, messages, open, offered, shopname: () => host.querySelector<HTMLInputElement>('.shopname')! };
}

afterEach(() => { document.body.replaceChildren(); });

describe('filling the native vending window', () => {
  it('sells exactly the requested slots, amounts and prices, and only when the player submits', () => {
    const f = fixture(); f.open();
    const rows = [{ index: 2, ITID: 501, count: 120, price: 50 }, { index: 6, ITID: 1201, count: 1, price: 9000 }];
    expect(f.vending.lroFill(rows, '杂货')).toBe('');
    expect(f.sent).toEqual([]); expect(f.offered()).toEqual([2, 6]); expect(f.shopname().value).toBe('杂货');
    expect(f.host.querySelector('.InputWindow .item[data-index="2"] .amount')!.textContent).toBe('180');
    f.vending.onSubmit();
    expect(f.sent).toHaveLength(1); expect(f.sent[0]!.storeName).toBe('杂货');
    expect(f.sent[0]!.storeList.map(({ index, ITID, count, price }) => ({ index, ITID, count, price }))).toEqual(rows);
    expect(f.cart.list[0]!.count).toBe(300);
  });

  it('replaces whatever was in the window instead of adding to it', () => {
    const f = fixture(); f.open();
    f.vending.lroFill([{ index: 2, ITID: 501, count: 300, price: 1 }, { index: 5, ITID: 1201, count: 1, price: 1 }], '旧');
    expect(f.vending.lroFill([{ index: 2, ITID: 501, count: 10, price: 70 }], '新')).toBe('');
    f.vending.onSubmit();
    expect(f.sent[0]!.storeList.map(({ index, count, price }) => [index, count, price])).toEqual([[2, 10, 70]]);
  });

  it('comes back into the page after it was closed with ESC', () => {
    const f = fixture(); f.vending.append(); f.open();
    f.vending.onKeyDown(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(f.host.isConnected).toBe(false); expect(f.vending.isOpen).toBe(false);
    f.open(); expect(f.host.isConnected).toBe(true); expect(f.host.style.display).toBe('');
    expect(f.vending.lroFill([{ index: 2, ITID: 501, count: 10, price: 70 }], '店')).toBe(''); expect(f.offered()).toEqual([2]);
    f.vending.onKeyDown(new KeyboardEvent('keydown', { key: 'Escape' })); expect(f.host.isConnected).toBe(false);
    f.vending.setType(f.vending.Type.BUYING_STORE); f.vending.onBuyingSkill({ itemcount: 4 }); expect(f.host.isConnected).toBe(true);
  });

  it('refuses the whole order and leaves the window alone when any row is wrong', () => {
    const f = fixture(2), good = { index: 2, ITID: 501, count: 10, price: 70 };
    expect(f.vending.lroFill([good], '店')).not.toBe('');
    f.open(); expect(f.vending.lroFill([good], '店')).toBe('');
    const bad: Row[][] = [[], [good, good], [good, { ...good, index: 5, ITID: 1201, count: 1 }, { ...good, index: 6, ITID: 1201, count: 1 }], [good, { ...good, index: 99 }], [good, { ...good, index: 5 }],
      ...[{ index: 7, ITID: 1202, count: 1, price: 1 }, { index: 8, ITID: 1203, count: 1, price: 1 }].map(row => [good, row]),
      ...[0, -1, 1.5, 301, NaN].map(count => [{ ...good, count }]), ...[0, -1, 1.5, 2147483648, NaN].map(price => [{ ...good, price }])];
    for (const rows of bad) expect(f.vending.lroFill(rows, '坏')).not.toBe('');
    expect(f.offered()).toEqual([2]); expect(f.shopname().value).toBe('店');
    f.vending.setType(f.vending.Type.BUYING_STORE); expect(f.vending.lroFill([good], '店')).not.toBe('');
  });
});
