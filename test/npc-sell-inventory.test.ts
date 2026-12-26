// @vitest-environment jsdom
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { extractRuntimeNode, extractVendorRegion, readVendorSource } from './helpers/vendor-runtime';

const vendor = readVendorSource();
const engine = 'src/Engine/MapEngine/Item.js';
const store = 'src/UI/Components/NpcStore/NpcStore.js';
const convert = 'src/UI/Components/MakeItemSelection/ItemListWindowSelection.js';
const craft = 'src/UI/Components/MakeItemSelection/MakeItemSelection.js';
const soldHandler = /hookPacket\(PACKET\.ZC\.ITEM_DELETE_BUYING_STORE, (\w+)\)/.exec(extractVendorRegion(engine, vendor))?.[1];
const code = [
  extractRuntimeNode(vendor, { kind: 'function', name: 'createInventory' }),
  ...['onItemPickAnswer', 'onEquipementTakeOff', 'onItemEquip', 'onItemCompositionResult', 'onRefineResult', 'onFavItemList']
    .map(name => extractRuntimeNode(vendor, { region: engine, kind: 'function', name })),
  extractRuntimeNode(vendor, { region: 'src/Engine/MapEngine/Skill.js', kind: 'function', name: 'onIdentifyResult' }),
  extractRuntimeNode(vendor, { region: store, kind: 'function', name: 'addItem' }),
  extractRuntimeNode(vendor, { region: store, kind: 'assignment', name: 'NpcStore.setList' }),
  extractRuntimeNode(vendor, { region: convert, kind: 'function', name: 'getItemIndexById' }),
  extractRuntimeNode(vendor, { region: convert, kind: 'assignment', name: 'ItemListWindowSelection.setList' }),
  extractRuntimeNode(vendor, { region: convert, kind: 'assignment', name: 'ItemListWindowSelection.removeItem' }),
  ...['setCookingList', 'selectIndex', 'addMaterial', 'onKeyDown']
    .map(name => extractRuntimeNode(vendor, { region: craft, kind: 'assignment', name: `MakeItemSelection.${name}` })),
  ...soldHandler ? [extractRuntimeNode(vendor, { region: engine, kind: 'function', name: soldHandler })] : [],
].join(';\n').replaceAll('import.meta.url', '""');

const WEAPON = 5, SELL = 1, BOW = 1701;
type Item = { index: number; ITID: number; type: number; count?: number; [key: string]: unknown };
type Inventory = { _host: HTMLElement; list: Item[]; npcsalelock: boolean; setItems(items: Item[]): void; removeItem(index: number, count: number): void; getItemByIndex(index: number): Item | null };

function fixture() {
  class GUIComponent {
    _host = document.createElement('div');
    getRoot() { return this._host; }
  }
  const worn = new Map<number, Item>();
  const equipment = {
    getNumber: () => worn.size, checkEquipLoc: () => 0,
    equip: (item: Item) => { worn.set(item.index, item); },
    unEquip: (index: number) => { const item = worn.get(index); worn.delete(index); return item; },
  };
  const context = vm.createContext({
    document, GUIComponent, refreshLastROAutomationSelects: vi.fn(),
    UIVersionManager: { getInventoryVersion: () => 3 },
    UIManager: { addComponent: (component: unknown) => component, getComponent: () => ({ name: 'InventoryV3' }) },
    Preferences: { get: (_name: string, defaults: object) => ({ ...defaults, tab: 1, save: vi.fn() }) },
    PacketVerManager_default: { value: 0 }, Configs: { get: () => false },
    ItemType_default: { WEAPON, CARD: 6, AMMO: 10 }, EquipmentLocation_default: {},
    EquipmentController: { getUI: () => equipment }, BasicInfoController: { getUI: () => ({}) },
    ItemObtain_default: { append: vi.fn(), set: vi.fn() },
    ChatBox_default: { addText: vi.fn(), TYPE: {}, FILTER: {} },
    SessionStorage_default: { Entity: {} }, RobeTable_default: {},
    Client: { loadFile: vi.fn() },
    DB: { INTERFACE_PATH: '', getItemInfo: () => ({}), getItemName: () => '弓', getMessage: () => '', getPreferredItemResourceName: () => '' },
    _type: SELL, _input: [], _output: [], NpcStore: Object.assign(new GUIComponent(), { Type: { SELL } }),
    ItemListWindowSelection: Object.assign(new GUIComponent(), { addItem: vi.fn() }),
    KEYS: { ESCAPE: 27 }, addElement$2: vi.fn(), bindSelectEvents: vi.fn(), validMultipleMaterials: [1000], validSingleMaterials: [997],
    MakeItemSelection: Object.assign(new GUIComponent(), {
      index: 0, material: [], addItemSub: () => true, setIndex: vi.fn(), remove: vi.fn(), onIndexSelected: vi.fn(),
    }),
    formatStoreItemName: () => '弓', _escapeHTML: String, prettyZeny: String,
  });
  vm.runInContext(`${code}
    var inventory = createInventory({ name: 'InventoryV3', htmlText: '', cssText: '', defaultHeight: 3, favoriteTab: true });
    var InventoryController = { getUI: () => inventory };`, context);
  const inventory = context.inventory as Inventory;
  inventory._host.innerHTML = '<div class="container"><div class="content"></div></div>';
  context.NpcStore._host.innerHTML = '<div class="InputWindow"><div class="content"></div></div>';
  context.ItemListWindowSelection._host.innerHTML = '<div class="container"><div class="content"></div></div>';
  context.MakeItemSelection._host.innerHTML = '<div class="list"></div><div class="materials"></div>';
  return {
    inventory,
    craft: context.MakeItemSelection as {
      index: number; onIndexSelected: ReturnType<typeof vi.fn>; addMaterial(item: Item, from: string): void;
      setCookingList(list: number[], type: number): void; selectIndex(): void; onKeyDown(event: object): void;
    },
    convert: context.ItemListWindowSelection as { setList(items: Item[]): void; removeItem(index: number, count: number): void },
    call: (name: string, pkt: object) => (context[name] as (pkt: object) => void)(pkt),
    pick: (index: number, fields: object = {}) => (context.onItemPickAnswer as (pkt: object) => void)(
      { result: 0, index, count: 1, ITID: BOW, type: WEAPON, IsIdentified: 1, location: 34, slot: {}, favorite: 0, ...fields }),
    /** Opens the NPC sell window the way the server does: it lists every sellable slot by index. */
    sellable() {
      context.NpcStore.setList(inventory.list.map(({ index }) => ({ index, price: 500, overchargeprice: 620 })));
      return [...context.NpcStore._host.querySelectorAll('.item')].map((row: Element) =>
        [Number(row.getAttribute('data-index')), row.querySelector('.amount')?.textContent]);
    },
  };
}

describe('NPC sell list', () => {
  it.each([false, true])('offers items picked up in this session (personal-tab sale lock: %s)', locked => {
    const h = fixture();
    h.inventory.npcsalelock = locked;
    h.inventory.setItems([{ index: 2, ITID: BOW, type: WEAPON, PlaceETCTab: 0 }]);
    h.pick(3);
    h.pick(4, { count: 7, type: 3, favorite: undefined });
    expect(h.sellable()).toEqual([[2, '1'], [3, '1'], [4, '7']]);
    h.inventory.removeItem(4, 3);
    expect(h.sellable()).toEqual([[2, '1'], [3, '1'], [4, '4']]);
  });

  it('keeps personal-tab items protected by the lock, however they entered the bag', () => {
    const h = fixture();
    h.inventory.npcsalelock = true;
    h.inventory.setItems([{ index: 2, ITID: BOW, type: WEAPON, PlaceETCTab: 4 }]);
    h.pick(3, { favorite: 1 });
    h.pick(4);
    h.call('onFavItemList', { index: 4, favorite: 0 });
    expect(h.sellable()).toEqual([]);
    h.call('onFavItemList', { index: 4, favorite: 1 });
    expect(h.sellable()).toEqual([[4, '1']]);
    h.inventory.npcsalelock = false;
    expect(h.sellable()).toEqual([[2, '1'], [3, '1'], [4, '1']]);
  });

  it.each<[string, (h: ReturnType<typeof fixture>) => void]>([
    ['identified', h => { h.call('onIdentifyResult', { index: 3, result: 0 }); }],
    ['refined', h => { h.call('onRefineResult', { itemIndex: 3, result: 0, RefiningLevel: 1 }); }],
    ['given a card', h => { h.pick(9, { ITID: 4001, type: 6 }); h.call('onItemCompositionResult', { equipIndex: 3, cardIndex: 9, result: 0 }); }],
    ['worn and taken off', h => {
      h.call('onItemEquip', { index: 3, wearLocation: 34, result: 1 });
      h.call('onEquipementTakeOff', { index: 3, wearLocation: 34, result: 1 });
    }],
  ])('still offers a picked-up item after it was %s', (_label, change) => {
    const h = fixture();
    h.pick(3, { IsIdentified: 0 });
    change(h);
    expect(h.inventory.getItemByIndex(3)?.count).toBe(1);
    expect(h.sellable()).toEqual([[3, '1']]);
  });

  it('leaves the bag alone while materials are only being chosen for conversion', () => {
    const h = fixture();
    h.pick(3, { count: 10, type: 3 });
    h.pick(4);
    h.convert.setList(h.inventory.list);
    h.convert.removeItem(3, 5);
    h.convert.removeItem(4, 1);
    // The server alone removes what a conversion used up; cancelling removes nothing.
    expect(h.sellable()).toEqual([[3, '10'], [4, '1']]);
  });

  it('frees the slot of an item sold to a buying store, so the next item there is not merged into it', () => {
    const h = fixture();
    h.pick(3, { ITID: 909, count: 10, type: 3 });
    h.call(String(soldHandler), { index: 3, count: 4, zeny: 100 });
    expect(h.sellable()).toEqual([[3, '6']]);
    h.call(String(soldHandler), { index: 3, count: 6, zeny: 100 });
    h.pick(3);
    expect(h.sellable()).toEqual([[3, '1']]);
    expect(h.inventory.getItemByIndex(3)?.ITID).toBe(BOW);
  });

  it('cancels crafting on Escape: the server is told and the material returns to the bag', () => {
    const h = fixture();
    const material = { index: 5, ITID: 1000, type: 3, count: 1, PlaceETCTab: 0 };
    h.pick(5, material);
    h.craft.addMaterial({ ...material }, 'Inventory');
    expect(h.sellable()).toEqual([]);
    h.craft.onKeyDown({ which: 27, key: 'Escape' });
    expect(h.craft.onIndexSelected).toHaveBeenCalledWith(-1, expect.anything(), undefined);
    expect(h.sellable()).toEqual([[5, '1']]);
  });

  it('does not return materials of a finished craft when a later cooking window is cancelled', () => {
    const h = fixture();
    const material = { index: 5, ITID: 1000, type: 3, count: 1, PlaceETCTab: 0 };
    h.pick(5, material);
    h.craft.addMaterial({ ...material }, 'Inventory');
    h.craft.index = 1201;
    h.craft.selectIndex();
    h.craft.setCookingList([501], 1);
    h.craft.index = -1;
    h.craft.selectIndex();
    expect(h.sellable()).toEqual([]);
  });
});
