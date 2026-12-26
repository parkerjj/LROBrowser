// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error The bundled assistant is JavaScript without type declarations.
import { itemLockKey } from '../src/assistant/lro-item-lock.mjs';
import { extractRuntimeNode, extractVendorRegion, readVendorSource } from './helpers/vendor-runtime';

interface Item { index: number; ITID: number; count: number }
type Check = (action: string, items: Item[]) => string;
type Runtime = Record<string, unknown> & {
  ManualItemGuard: { check: Check | null };
  allowManualItemAction: (action: string, items: unknown[]) => boolean;
};

const guardSource = extractVendorRegion('src/UI/ManualItemGuard.js').replace('const ManualItemGuard', 'var ManualItemGuard');
const ITEM: Item = { index: 7, ITID: 1201, count: 1 };
const drop = (from: string, item = ITEM) => ({
  dataTransfer: { getData: () => JSON.stringify({ type: 'item', from, data: item }) },
  preventDefault() {}, stopImmediatePropagation() {},
});

/** 只取指定的原生函数，避免整段组件初始化。 */
const pick = (region: string, name: string) =>
  `${extractRuntimeNode(readVendorSource(), { region, kind: name.includes('.') ? 'assignment' : 'function', name })};`;

function load(code: string, extra: Record<string, unknown> = {}) {
  const chat = vi.fn();
  const context = { console: { error: vi.fn() }, ChatBox_default: { addText: chat, TYPE: { ERROR: 1 }, FILTER: { PUBLIC_LOG: 1, ITEM: 2 } },
    DB: { getMessage: () => '' }, ...extra } as unknown as Runtime;
  runInNewContext(`${guardSource}\n${code}`, context);
  return { context, chat };
}
/** 未安装检查时放行，检查返回原因时拦截并提示，检查抛错时放行。 */
function verify(runtime: ReturnType<typeof load>, action: string, act: () => void, sent: ReturnType<typeof vi.fn>, item: Partial<Item> = ITEM) {
  const { context, chat } = runtime;
  act(); expect(sent, `${action}: no check installed`).toHaveBeenCalledTimes(1);
  const check = vi.fn<Check>(() => '已上锁');
  context.ManualItemGuard.check = check;
  act(); expect(sent, `${action}: blocked`).toHaveBeenCalledTimes(1);
  expect(check.mock.calls).toHaveLength(1);
  expect(check.mock.calls[0]![0]).toBe(action);
  expect(check.mock.calls[0]![1]).toMatchObject([item]);
  expect(chat).toHaveBeenLastCalledWith('已上锁', 1, 1);
  context.ManualItemGuard.check = () => { throw new Error('broken'); };
  act(); expect(sent, `${action}: a broken check never blocks play`).toHaveBeenCalledTimes(2);
  context.ManualItemGuard.check = () => '';
  act(); expect(sent, `${action}: allowed`).toHaveBeenCalledTimes(3);
}

describe('manual item guard', () => {
  it('covers dropping on the ground', () => {
    const sent = vi.fn();
    const runtime = load(pick('src/Controls/MapControl.js', 'onDrop$6'), {
      UIManager: { getComponent: () => ({ name: 'InventoryV0' }) }, EquipmentController: { getUI: () => ({ ui: { is: () => false } }) },
      InventoryController: { getUI: () => ({}) }, MapControl: { onRequestDropItem: sent },
    });
    verify(runtime, 'drop', () => (runtime.context.onDrop$6 as (event: unknown) => void)(drop('Inventory')), sent);
  });

  it.each(['Inventory', 'Storage'])('covers dragging into the cart from %s', from => {
    const sent = vi.fn();
    const runtime = load(pick('src/UI/Components/CartItems/CartItems.js', 'onDrop$9'), {
      InventoryController: { getUI: () => ({ reqMoveItemToCart: sent }) }, StorageController: { reqMoveItemToCart: sent },
    });
    verify(runtime, 'cart', () => (runtime.context.onDrop$9 as (event: unknown) => void)(drop(from)), sent);
  });

  it('covers Alt + right click from the inventory to the cart but not to storage', () => {
    const sent = vi.fn(), stored = vi.fn(), storageHost = { style: { display: 'none' } };
    const runtime = load(pick('src/UI/Components/Inventory/InventoryCommon.js', 'transferItemToOtherUI'), {
      transferInventoryItemStack: () => false, UIManager: {}, StorageController: { getUI: () => ({ _host: storageHost }), reqAddItem: stored },
      CartItems_default: { _host: { style: { display: '' } } }, Component: { reqMoveItemToCart: sent },
    });
    const act = () => (runtime.context.transferItemToOtherUI as (item: Item) => void)(ITEM);
    verify(runtime, 'cart', act, sent);
    runtime.context.ManualItemGuard.check = () => '已上锁';
    storageHost.style.display = '';
    act(); expect(stored).toHaveBeenCalledOnce();
  });

  it('covers Alt + right click from storage to the cart but not to the inventory', () => {
    const sent = vi.fn(), taken = vi.fn(), component: Record<string, unknown> = { reqMoveItemToCart: sent, reqRemoveItem: taken };
    let inventoryOpen = false;
    const runtime = load(pick('src/UI/Components/Storage/StorageCommon.js', 'Component.transferItemToOtherUI'), {
      InventoryController: { getUI: () => ({ ui: { is: () => inventoryOpen } }) }, CartItems_default: { ui: { is: () => true } }, Component: component,
    });
    const act = () => (component.transferItemToOtherUI as (item: Item) => void)(ITEM);
    verify(runtime, 'cart', act, sent);
    runtime.context.ManualItemGuard.check = () => '已上锁';
    inventoryOpen = true;
    act(); expect(taken).toHaveBeenCalledOnce();
  });

  it('covers every way to add an item to a trade, and never the zeny row', () => {
    const sent = vi.fn();
    const runtime = load(`var _tmpCount = {}, _send = [];\n${pick('src/UI/Components/Trade/Trade.js', 'onRequestAddItem')}`, {
      Trade: { reqAddItem: sent }, InventoryController: { getUI: () => ({ getItemByIndex: (index: number) => index === 7 ? ITEM : null }) },
    });
    const add = runtime.context.onRequestAddItem as (index: number, count: number) => void;
    verify(runtime, 'trade', () => { (runtime.context._tmpCount as Record<number, number>)[7] = 0; delete (runtime.context._tmpCount as Record<number, number>)[7]; add(7, 1); }, sent);
    const check = vi.fn<Check>(() => '已上锁');
    runtime.context.ManualItemGuard.check = check;
    add(0, 500);
    expect(check).not.toHaveBeenCalled();
    expect(sent).toHaveBeenLastCalledWith(0, 500);
  });

  it.each([['SELL', 'sell'], ['BUYING_STORE', 'buyingStore']])('covers selling in %s and keeps the chosen items when refused', (type, action) => {
    const sent = vi.fn(), Type = { BUY: 0, SELL: 1, BUYING_STORE: 3 }, content = document.createElement('div');
    const NpcStore: Record<string, unknown> = { Type, onSubmit: sent, getRoot: () => ({ querySelector: (selector: string) => selector.includes('content') ? content : null }) };
    const output: Item[] = [];
    const runtime = load(pick('src/UI/Components/NpcStore/NpcStore.js', 'NpcStore.submit'), { NpcStore, _output: output, _type: Type[type as 'SELL'] });
    verify(runtime, action, () => { output[7] = { ...ITEM }; content.innerHTML = '<p></p>'; (NpcStore.submit as () => void)(); }, sent);
    runtime.context.ManualItemGuard.check = () => '已上锁';
    output[7] = { ...ITEM }; content.innerHTML = '<p></p>';
    (NpcStore.submit as () => void)();
    expect(output[7].count).toBe(1);
    expect(content.childElementCount).toBe(1);
  });

  it('never checks purchases', () => {
    const sent = vi.fn(), check = vi.fn<Check>(() => '已上锁');
    const NpcStore: Record<string, unknown> = { Type: { BUY: 0, SELL: 1, BUYING_STORE: 3 }, onSubmit: sent, getRoot: () => ({ querySelector: () => null }) };
    const runtime = load(pick('src/UI/Components/NpcStore/NpcStore.js', 'NpcStore.submit'), { NpcStore, _output: [{ ...ITEM }], _type: 0 });
    runtime.context.ManualItemGuard.check = check;
    (NpcStore.submit as () => void)();
    expect(check).not.toHaveBeenCalled(); expect(sent).toHaveBeenCalledOnce();
  });

  it('covers opening a vending shop but not a buying shop', () => {
    const sent = vi.fn(), Type = { VENDING_STORE: 0, BUYING_STORE: 1 };
    const Vending: Record<string, unknown> = { Type, onRemove() {}, getRoot: () => ({ querySelector: () => ({ value: '10' }) }) };
    class Packet { storeList: Item[] = []; }
    const runtime = load(pick('src/UI/Components/Vending/Vending.js', 'Vending.onSubmit'), {
      Vending, _type$3: Type.VENDING_STORE, _output$1: [{ ...ITEM }], submitNetworkPacket: sent, VendingModelMessage_default: { setInit() {} },
      SessionStorage_default: { zeny: 1000 }, PACKET: { CZ: { REQ_OPENSTORE2: Packet, REQ_OPEN_BUYING_STORE: Packet } },
    });
    verify(runtime, 'vending', () => (Vending.onSubmit as () => void)(), sent);
    runtime.context.ManualItemGuard.check = () => '已上锁';
    runtime.context._type$3 = Type.BUYING_STORE;
    (Vending.onSubmit as () => void)();
    expect(sent).toHaveBeenCalledTimes(4);
  });
});

describe('item lock identity with the real packet parsers', () => {
  type Affix = [index: number, value: number, param: number];
  const names = ['SPLIT_SEND_ITEMLIST_EQUIP2', 'ITEM_PICKUP_ACK8', 'ADD_ITEM_TO_STORE4', 'ADD_ITEM_TO_CART4'];
  const context = { PACKET: { ZC: {} as Record<string, new (reader: unknown, end: number) => Record<string, unknown>> }, Struct: class {} };
  runInNewContext(names.map(name => pick('src/Network/PacketStructure.js', `PACKET.ZC.${name}`)).join('\n'), context);

  /** 按解析函数读取的先后顺序给值；字段名完全由原生代码决定。 */
  function parse(name: string, values: number[], affixes: Affix[]) {
    let next = 0, option = 0;
    const read = () => values[next++] ?? 0;
    const reader = { readUChar: read, readChar: read, readShort: read, readUShort: read, readLong: read, readULong: read, tell: () => 0,
      readStruct: () => { const [index, value, param] = affixes[option++] ?? [0, 0, 0]; return { index, value, param }; } };
    return new context.PACKET.ZC[name]!(reader, 68);
  }
  const CARDS = [4001, 0, 0, 0], REFINE = 7, GRADE = 3;
  const equip = (affixes: Affix[], expires = 0) => (parse('SPLIT_SEND_ITEMLIST_EQUIP2',
    [0, 5, 1201, 5, 2, 0, ...CARDS, expires, 0, 0, affixes.length, REFINE, GRADE, 1], affixes).ItemInfo as Record<string, unknown>[])[0]!;
  const looted = (affixes: Affix[]) => parse('ITEM_PICKUP_ACK8', [5, 1, 1201, 1, 0, ...CARDS, 2, 5, 0, 0, 0, 0, 0, REFINE, GRADE], affixes);
  const moved = (name: string, affixes: Affix[]) => parse(name, [9, 1, 1201, 5, 1, 0, ...CARDS, REFINE, GRADE], affixes);

  it('keeps the same lock in the inventory, after looting, in storage and in the cart', () => {
    const affixes: Affix[] = [[17, 300, 0], [3, 20, 1]], key = itemLockKey(equip(affixes));
    expect(equip(affixes)).toMatchObject({ ITID: 1201, RefiningLevel: REFINE, enchantgrade: GRADE });
    expect(itemLockKey(looted(affixes))).toBe(key);
    expect(moved('ADD_ITEM_TO_STORE4', affixes)).toMatchObject({ ITID: 1201, RefiningLevel: REFINE, grade: GRADE });
    expect(itemLockKey(moved('ADD_ITEM_TO_STORE4', affixes))).toBe(key);
    expect(itemLockKey(moved('ADD_ITEM_TO_CART4', affixes))).toBe(key);
    expect(itemLockKey(equip(affixes, 1_800_000_000)), 'storage and cart updates carry no expiry').toBe(key);
  });

  it('tells apart weapons that differ only in their random options', () => {
    const variants: Affix[][] = [[], [[17, 300, 0]], [[17, 301, 0]], [[18, 300, 0]], [[17, 300, 1]], [[17, 300, 0], [3, 20, 0]]];
    expect(new Set(variants.map(affixes => itemLockKey(equip(affixes)))).size).toBe(variants.length);
  });
});

describe('KoreEngine independence', () => {
  const runtime = readFileSync('generated/runtime/Online.js', 'utf8');

  it('KE item actions are sent unchanged while the guard refuses everything', () => {
    const start = runtime.indexOf('globalThis.KoreEngineNativeAction = (action) => {');
    const handler = runtime.slice(start, runtime.indexOf('\n};', start) + 3);
    expect(start).toBeGreaterThan(0);
    expect(handler).not.toMatch(/ManualItemGuard|allowManualItemAction/);
    const sent: { name: string; packet: Record<string, unknown> }[] = [], check = vi.fn<Check>(() => '已上锁');
    const CZ = new Proxy({} as Record<string, unknown>, { get: (target, name: string) => target[name] ??= class { static packet = name; } });
    const { context } = load(handler, {
      PACKET: { CZ }, PacketVerManager_default: { value: 20211103 }, _socket: undefined,
      sendKoreEnginePacket: (_action: unknown, packet: Record<string, unknown>) => {
        sent.push({ name: (packet.constructor as unknown as { packet: string }).packet, packet: { ...packet } }); return true;
      },
    });
    context.ManualItemGuard.check = check;
    const act = context.KoreEngineNativeAction as (action: unknown) => boolean;
    expect(act({ type: 'DropItem', inventoryIndex: 7, amount: 3 })).toBe(true);
    expect(act({ type: 'ShopSell', items: [{ inventoryIndex: 7, amount: 3 }] })).toBe(true);
    expect(act({ type: 'StorageTransfer', toStorage: true, inventoryIndex: 7, amount: 3 })).toBe(true);
    expect(sent).toEqual([
      { name: 'ITEM_THROW2', packet: { Index: 7, count: 3 } },
      { name: 'PC_SELL_ITEMLIST', packet: { itemList: [{ index: 7, count: 3 }] } },
      { name: 'MOVE_ITEM_FROM_BODY_TO_STORE2', packet: { index: 7, count: 3 } },
    ]);
    expect(check).not.toHaveBeenCalled();
  });

  it('the guard is only reachable from the manual entry points', () => {
    const calls = [...runtime.matchAll(/allowManualItemAction\("(\w+)"/g)].map(match => match[1]);
    expect(calls.sort()).toEqual(['cart', 'cart', 'cart', 'drop', 'trade', 'vending']);
    expect(runtime.match(/allowManualItemAction\(/g)).toHaveLength(8);
    const network = extractVendorRegion('src/Network/NetworkManager.js', runtime);
    expect(network).not.toMatch(/ManualItemGuard|allowManualItemAction/);
  });
});
