export function componentRoot(component) {
  return component?.getRoot?.() || component?.ui?.[0]?.shadowRoot || component?.ui?.[0] || null;
}

export function componentVisible(component, page) {
  const root = componentRoot(component);
  const host = root?.host || component?._host || root;
  if (!host?.isConnected || host.hidden) return false;
  const style = page.getComputedStyle(host);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  // Native windows can begin with a hidden tab/decorative div. Its size is
  // not the window's visibility. GUIComponent owns the active state.
  if (typeof component.__active === 'boolean') return component.__active;
  return [host, ...(root?.querySelectorAll?.('div,section,canvas') || [])].some(content => {
    const rect = content.getBoundingClientRect?.();
    return rect?.width > 0 && rect.height > 0;
  });
}

export function containerItems(component) {
  const items = component?.lroReadItems?.() ?? component?.list;
  return Array.isArray(items) ? items : null;
}

/** 原生物品的五组随机词条 [编号, 数值, 参数]，空位为 0；没有词条资料时返回 null。 */
export function nativeItemOptions(item) {
  if (!Array.isArray(item?.Options)) return null;
  return [1, 2, 3, 4, 5].map(n => {
    const option = item.Options[n], id = Number(option?.index) || 0;
    return id ? [id, Number(option.value) || 0, Number(option.param) || 0] : [0, 0, 0];
  });
}

export function vendingRoot(assistant, page) {
  const store = assistant.getAmdModule('UI/Components/NpcStore/NpcStore');
  if (!store || store.Type?.VENDING_STORE === undefined
      || store.getCurrentType?.() !== store.Type.VENDING_STORE
      || !componentVisible(store, page)) return null;
  return componentRoot(store)?.querySelector?.('#NpcStore, .NpcStore') || null;
}
