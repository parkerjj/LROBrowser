import { itemLockKey } from './lro-item-lock.mjs';

// 开店助手的纯逻辑：手推车商品、价格提醒和销售记录。不读界面，也不发包。
export const PRICE_MAX = 2147483647;
export const COUNT_MAX = 32767; // 开店封包用 short 传数量
const DAY = 86400000, SESSION_LIMIT = 50;

/** 只认整数写法；空白、小数、负数和超过上限都返回 null，不做猜测。 */
export function parseAmount(text, max) {
  const value = String(text ?? '').trim();
  return /^\d{1,10}$/.test(value) && Number(value) >= 1 && Number(value) <= max ? Number(value) : null;
}

/** 手推车物品 → 商品行。id 是“特征#第几件”，重登后栏位变化也能对上，完全相同的多件仍能区分。 */
export function merchantRows(items) {
  const seen = new Map();
  return [...items].sort((a, b) => a.index - b.index).map(item => {
    const key = itemLockKey(item), nth = seen.get(key) || 0;
    seen.set(key, nth + 1);
    const refused = Number(item.IsIdentified) !== 1 ? '未鉴定' : Number(item.IsDamaged) ? '已损坏' : Number(item.HireExpireDate) > 0 ? '有使用期限' : '';
    return { id: `${key}#${nth}`, key, index: Number(item.index), itemId: Number(item.ITID), count: Math.min(Number(item.count) || 1, COUNT_MAX), refused, item };
  });
}

/** 栏位、物品和数量都没变才算同一车货；玩家核对过的内容只对那一车有效。 */
export const cartSignature = rows => JSON.stringify(rows.map(row => [row.index, row.id, row.count, row.refused]));

export function lastSale(sessions, key) {
  let last = null;
  for (const session of sessions) for (const sale of session.sales) {
    const item = session.items.find(entry => entry.index === sale.index);
    if (item?.key === key && (!last || sale.time >= last.time)) last = { price: item.price, time: sale.time };
  }
  return last;
}

/** 明显偏低才提醒：比近一天看到的最低挂牌价低 20% 以上，或比上次售价低 30% 以上。 */
export function priceWarnings(rows, { lowest, sessions }) {
  return rows.flatMap(row => {
    const market = lowest(row), sold = lastSale(sessions, row.key), out = [];
    if (market && row.price < market * 0.8) out.push(`「${row.name}」单价 ${row.price.toLocaleString('zh-CN')}，低于近一天看到的最低挂牌价 ${market.toLocaleString('zh-CN')}`);
    if (sold && row.price < sold.price * 0.7) out.push(`「${row.name}」单价 ${row.price.toLocaleString('zh-CN')}，低于上次售价 ${sold.price.toLocaleString('zh-CN')}`);
    return out;
  });
}

const countByKey = rows => rows.reduce((counts, row) => counts.set(row.key, (counts.get(row.key) || 0) + row.count), new Map());

/** 服务器发来的营业清单是唯一依据。listing: [{ index, itemId, key, name, price, count }]。 */
export function startSession(listing, { title, cart, now }) {
  const total = countByKey(cart);
  return {
    id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 10)}`, title, started: now, ended: 0, reason: '', sales: [],
    items: listing.map(({ count, ...item }) => ({ ...item, quantity: count, remaining: count, cartAtOpen: total.get(item.key) ?? null })),
  };
}

function sell(session, item, count, now, source) {
  session.sales.push({ index: item.index, count, time: now, source });
  item.remaining -= count;
  if (session.items.every(entry => entry.remaining === 0)) finishSession(session, '全部售完', now);
}

export function finishSession(session, reason, now) {
  session.ended = now; session.reason = reason;
}

/** 重新上线后收到的清单与未结束的摊位逐项相符时，把少掉的数量记为离线售出；对不上则不改动并返回 false。 */
export function resumeSession(session, listing, now) {
  if (session.ended || !listing.length) return false;
  const left = new Map(listing.map(entry => [entry.index, entry]));
  if (left.size !== listing.length || listing.some(entry => {
    const item = session.items.find(candidate => candidate.index === entry.index);
    return !item || item.itemId !== entry.itemId || item.price !== entry.price || entry.count > item.remaining;
  })) return false;
  for (const item of session.items) {
    const sold = item.remaining - (left.get(item.index)?.count ?? 0);
    if (sold > 0) sell(session, item, sold, now, 'offline');
  }
  return true;
}

/** 在线售出通知；数量对不上时不记，返回 false。 */
export function recordSale(session, { index, count }, now) {
  const item = session.items.find(entry => entry.index === Number(index));
  if (!item || session.ended || !Number.isInteger(count) || count < 1 || count > item.remaining) return false;
  sell(session, item, count, now, 'online');
  return true;
}

/** 按手推车差额给出建议；同款多栏、中途补货、之后又摆过同款、手推车是空的等无法判断的返回 null，由玩家填写。 */
export function suggestSold(session, cart, sessions = []) {
  const now = countByKey(cart), later = sessions.slice(sessions.indexOf(session) + 1).flatMap(entry => entry.items.map(item => item.key));
  return session.items.map(item => {
    const same = session.items.filter(entry => entry.key === item.key).length;
    if (!cart.length || same > 1 || item.cartAtOpen === null || later.includes(item.key)) return null;
    const sold = item.cartAtOpen - (now.get(item.key) || 0) - (item.quantity - item.remaining);
    return sold >= 0 && sold <= item.remaining ? sold : null;
  });
}

/** 玩家确认离线销量并结束这次摆摊；任何一项不合法就整单不记。 */
export function settleSession(session, counts, now) {
  if (session.ended || counts.length !== session.items.length
    || counts.some((count, n) => !Number.isInteger(count) || count < 0 || count > session.items[n].remaining)) return false;
  counts.forEach((count, n) => { if (count) sell(session, session.items[n], count, now, 'manual'); });
  finishSession(session, '已按手推车核对', now);
  return true;
}

export function salesTotal(sessions, since = 0) {
  let count = 0, amount = 0;
  for (const session of sessions) for (const sale of session.sales) {
    if (sale.time < since) continue;
    count += sale.count; amount += sale.count * (session.items.find(item => item.index === sale.index)?.price || 0);
  }
  return { count, amount };
}

/** 只留最近 50 次；没核对的摊位不删。 */
export const trimSessions = sessions => sessions.filter((session, n) => !session.ended || n >= sessions.length - SESSION_LIMIT);

/** 助手商店记录里近一天的最低挂牌价。装备的精炼、词条差别太大，不给参考价。 */
export function lowestListing(records, row, now) {
  if ([4, 5, 8, 12].includes(Number(row.item.type))) return null;
  const prices = records.filter(record => Number(record.itemId) === row.itemId && Number(record.price) > 0 && now - Date.parse(record.lastSeenAt) < DAY).map(record => Number(record.price));
  return prices.length ? Math.min(...prices) : null;
}
