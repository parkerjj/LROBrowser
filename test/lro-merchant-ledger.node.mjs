import assert from 'node:assert/strict';
import test from 'node:test';
import { cartSignature, lastSale, lowestListing, merchantRows, parseAmount, priceWarnings, PRICE_MAX, recordSale, resumeSession, salesTotal,
  settleSession, startSession, suggestSold, trimSessions } from '../src/assistant/lro-merchant-ledger.mjs';

const potion = (extra = {}) => ({ index: 2, ITID: 501, type: 0, count: 300, IsIdentified: 1, ...extra });
const listing = (extra = []) => [{ index: 2, itemId: 501, key: 'potion', name: '红色药水', price: 50, count: 100 }, { index: 5, itemId: 1201, key: 'knife', name: '短剑', price: 9000, count: 1 }, ...extra];
const cart = [{ key: 'potion', count: 300 }, { key: 'knife', count: 1 }];
const open = () => startSession(listing(), { title: '杂货', cart, now: 1000 });

test('amounts accept only whole numbers inside the packet limits', () => {
  for (const bad of ['', ' ', '0', '-1', '1.5', '1e3', 'abc', '2147483648', '99999999999', null]) assert.equal(parseAmount(bad, PRICE_MAX), null, String(bad));
  assert.equal(parseAmount(' 2147483647 ', PRICE_MAX), PRICE_MAX);
  assert.equal(parseAmount('301', 300), null);
});

test('rows survive slot changes, keep identical pieces apart and refuse unsellable items', () => {
  const rows = merchantRows([potion({ index: 9 }), { index: 3, ITID: 1201, type: 5, IsIdentified: 1 }, { index: 4, ITID: 1201, type: 5, IsIdentified: 1 }]);
  assert.deepEqual(rows.map(row => [row.index, row.count, row.id.endsWith('#1')]), [[3, 1, false], [4, 1, true], [9, 300, false]]);
  assert.equal(merchantRows([potion({ index: 1 })])[0].id, rows[2].id);
  assert.deepEqual([potion({ IsIdentified: 0 }), potion({ IsDamaged: 1 }), potion({ HireExpireDate: 99 }), potion()].map(item => merchantRows([item])[0].refused), ['未鉴定', '已损坏', '有使用期限', '']);
  assert.notEqual(cartSignature(merchantRows([potion()])), cartSignature(merchantRows([potion({ count: 299 })])));
});

test('prices far below the market or the last sale are pointed out', () => {
  const session = open(); recordSale(session, { index: 5, count: 1 }, 2000);
  const warn = (key, price, market) => priceWarnings([{ key, name: '商品', price }], { lowest: () => market, sessions: [session] }).length;
  assert.equal(warn('potion', 80, 100), 0); assert.equal(warn('potion', 79, 100), 1);
  assert.equal(warn('knife', 6300, null), 0); assert.equal(warn('knife', 900, null), 1); assert.equal(warn('knife', 900, 9000), 2);
  assert.equal(lastSale([session], 'potion'), null);
});

test('the market reference uses fresh listings of the same plain item only', () => {
  const now = Date.parse('2026-12-26T12:00:00Z'), record = (price, hours, itemId = '501') => ({ itemId, price, lastSeenAt: new Date(now - hours * 3600000).toISOString() });
  const records = [record(60, 1), record(55, 23), record(10, 25), record(1, 1, '502'), record(0, 1), { itemId: '501', price: 5 }];
  assert.equal(lowestListing(records, merchantRows([potion()])[0], now), 55);
  assert.equal(lowestListing(records, merchantRows([potion({ type: 4 })])[0], now), null);
});

test('online sales count down the stall and the last one closes it', () => {
  const session = open();
  assert.equal(recordSale(session, { index: 2, count: 30 }, 2000), true);
  for (const bad of [{ index: 9, count: 1 }, { index: 2, count: 71 }, { index: 2, count: 0 }, { index: 5, count: 2 }]) assert.equal(recordSale(session, bad, 2000), false);
  assert.deepEqual(salesTotal([session]), { count: 30, amount: 1500 });
  assert.deepEqual(salesTotal([session], 2001), { count: 0, amount: 0 });
  recordSale(session, { index: 2, count: 70 }, 3000); assert.equal(session.ended, 0);
  recordSale(session, { index: 5, count: 1 }, 4000); assert.equal(session.ended, 4000); assert.equal(session.reason, '全部售完');
  assert.equal(recordSale(session, { index: 5, count: 1 }, 5000), false);
});

test('coming back to the same stall books exactly what the server list is missing', () => {
  const session = open();
  assert.equal(resumeSession(session, [{ ...listing()[0], count: 40 }], 9000), true);
  assert.deepEqual(session.sales, [{ index: 2, count: 60, time: 9000, source: 'offline' }, { index: 5, count: 1, time: 9000, source: 'offline' }]);
  assert.equal(session.ended, 0);
  assert.equal(resumeSession(session, [{ ...listing()[0], count: 40 }], 9500), true);
  assert.equal(session.sales.length, 2, 'the same list twice adds nothing');
});

test('a list that is not this stall changes nothing', () => {
  for (const other of [[], [{ ...listing()[0], price: 51 }], [{ ...listing()[0], itemId: 502 }], [{ ...listing()[0], count: 101 }], [{ ...listing()[0], index: 7 }], [listing()[0], listing()[0]]]) {
    const session = open(), before = JSON.stringify(session);
    assert.equal(resumeSession(session, other, 9000), false);
    assert.equal(JSON.stringify(session), before);
  }
});

test('the cart only suggests offline sales and stays silent when it cannot tell', () => {
  const session = open(); recordSale(session, { index: 2, count: 10 }, 2000);
  assert.deepEqual(suggestSold(session, [{ key: 'potion', count: 250 }]), [40, 1]);
  assert.deepEqual(suggestSold(session, [{ key: 'potion', count: 500 }, { key: 'knife', count: 1 }]), [null, 0], 'restocked');
  assert.deepEqual(suggestSold(session, [{ key: 'other', count: 1 }]), [null, 1], 'more went missing than was for sale');
  assert.deepEqual(suggestSold(session, []), [null, null], 'an empty cart may simply not be loaded or worn');
  const later = startSession([listing()[0]], { title: '', cart, now: 3000 }), left = [{ key: 'potion', count: 250 }];
  assert.deepEqual(suggestSold(session, left, [session, later]), [null, 1], 'a later stall may have sold them');
  assert.deepEqual(suggestSold(later, left, [session, later]), [50], 'an earlier stall does not matter');
  const twins = startSession(listing([{ ...listing()[1], index: 6 }]), { title: '', cart, now: 1 });
  assert.deepEqual(suggestSold(twins, cart), [0, null, null]);
  assert.deepEqual(suggestSold(startSession(listing(), { title: '', cart: [], now: 1 }), cart), [null, null], 'the cart was not loaded when the stall opened');
});

test('settling books only what the player confirmed, all or nothing', () => {
  const session = open(), before = JSON.stringify(session);
  for (const bad of [[1], [101, 0], [-1, 0], [1.5, 0], [null, 0]]) { assert.equal(settleSession(session, bad, 5000), false); assert.equal(JSON.stringify(session), before); }
  assert.equal(settleSession(session, [100, 0], 5000), true);
  assert.deepEqual(session.sales, [{ index: 2, count: 100, time: 5000, source: 'manual' }]);
  assert.equal(session.reason, '已按手推车核对'); assert.equal(settleSession(session, [0, 0], 6000), false);
  const all = open(); settleSession(all, [100, 1], 5000); assert.equal(all.ended, 5000);
});

test('old finished stalls are dropped but unsettled ones are kept', () => {
  const sessions = Array.from({ length: 60 }, (_, n) => ({ id: n, ended: n === 3 ? 0 : 1 }));
  assert.deepEqual(trimSessions(sessions).slice(0, 2).map(session => session.id), [3, 10]);
});
