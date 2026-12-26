// 前往摊位并开店：发一次原生传送请求，到达后核对摊位再打开。不替玩家走路，不重试。
const ARRIVE_TIMEOUT_MS = 15000;
const FIND_TIMEOUT_MS = 6000;
const NEAR_CELLS = 5;
const VIEW_CELLS = 14; // 服务器只下发这个距离内的摊位

const mapCode = value => String(value || '').trim().replace(/\.gat$/i, '').toLowerCase();

/** unavailable() 返回不能前往的原因，可以时返回空字符串；途中每次检查都会再问一遍。 */
export function createShopVisit({ page, context, teleport, vendors, titleOf, normalizeTitle, unavailable, report }) {
  let run = null;
  const title = value => normalizeTitle(String(value || '').replace(/\^[0-9a-f]{6}/gi, ''));

  function canVisit(record) {
    return /^[a-z0-9_@-]+$/.test(mapCode(record?.map)) && Number.isInteger(record.x) && Number.isInteger(record.y)
      && record.x > 0 && record.y > 0 && Boolean(title(record.shop));
  }
  function finish(text, tone) {
    if (run) page.clearInterval(run.timer);
    run = null; report(text, tone);
  }
  // 必须店名、坐标、店主全部一致且只有一家，避免收摊或换人后开错店。
  const standing = record => vendors().filter(entity => Math.round(entity.position?.[0]) === record.x && Math.round(entity.position?.[1]) === record.y);
  function find(record) {
    const here = standing(record);
    const owner = String(record.seller || record.vendorName || '').trim();
    const named = here.filter(entity => title(titleOf(entity)) === title(record.shop) && (!record.shopId || String(entity.GID) === String(record.shopId)));
    const matches = named.filter(entity => !owner || entity.display?.name?.trim() === owner);
    if (matches.length === 1) return { entity: matches[0] };
    if (matches.length) return { reason: '这个位置有多家同名商店，请手动打开' };
    if (named.some(entity => !entity.display?.name)) return { reason: '还不知道店主是谁，无法核对，没有打开' };
    return { reason: here.length ? `这个位置现在是「${title(titleOf(here[0]))}」，与记录不符，没有打开` : '没找到这家店，可能已收摊' };
  }
  function open(entity, record) {
    finish(`已到摊位，正在打开「${title(record.shop)}」`, 'ok');
    entity.onRoomEnter();
  }
  /** 已在摊位旁，或摊位那一格的商店已在视野内：不需要再传送。 */
  function atStall(now, record) {
    if (!now.identity || now.loading || now.map !== mapCode(record.map)) return false;
    const cells = Math.max(Math.abs(now.x - record.x), Math.abs(now.y - record.y));
    return cells <= NEAR_CELLS || (cells <= VIEW_CELLS && standing(record).length > 0);
  }

  function check() {
    if (!run) return;
    const now = context(), time = page.performance.now(), refused = unavailable();
    if (now.identity && now.identity !== run.identity) return finish('角色已切换，已停止前往', 'error');
    if (!now.identity && !now.loading) return finish('请重新进入游戏后再前往', 'error');
    if (refused) return finish(`${refused}，已停止前往`, 'error');
    const { record } = run;
    if (!atStall(now, record)) {
      if (time - run.startedAt >= ARRIVE_TIMEOUT_MS) finish(run.arrivedAt === undefined ? '没有到达摊位，请查看游戏提示' : '没找到这家店，可能已收摊', 'error');
      return;
    }
    run.arrivedAt ??= time;
    const found = find(record);
    if (found.entity) open(found.entity, record);
    else if (time - run.arrivedAt >= FIND_TIMEOUT_MS) finish(found.reason, 'error');
  }

  function start(record) {
    if (run || !canVisit(record)) return;
    const refused = unavailable(), now = context();
    if (refused) return report(refused, 'error');
    if (!now.identity || !now.map || now.loading) return report('请进入游戏并等待地图加载完成', 'error');
    try {
      if (!atStall(now, record) && !teleport({ map: mapCode(record.map), x: record.x, y: record.y })) return report('传送接口未就绪', 'error');
    } catch (error) { return report(`传送失败：${error?.message || '游戏接口调用失败'}`, 'error'); }
    run = { record, identity: now.identity, startedAt: page.performance.now(), timer: null };
    run.timer = page.setInterval(check, 250);
    report(`正在前往「${title(record.shop)}」`, '');
    check();
  }

  return { canVisit, start, cancel() { if (run) finish('', ''); } };
}
