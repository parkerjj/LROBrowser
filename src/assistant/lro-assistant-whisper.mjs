import { setAssistantInnerHTML } from './lro-assistant-dom.mjs';

// 私信提示音：只读监听私信，不发送、不拦截任何封包。
const COOLDOWN_MS = 10 * 60 * 1000;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_SECONDS = 15;
const DEFAULT_NAME = '默认铃鼓声';

export function createWhisperSound({ page, assistant, soundKey, readJson, writeJson, createWindow, focusWindow }) {
  let enabled = false, opened = false, view = null;
  let context = null, buffer = null, generation = 0, importing = 0;
  let sound = readSound();
  const lastPlayed = new Map(), sources = new Set();

  function readSound() {
    const saved = readJson(soundKey, {});
    const data = typeof saved?.data === 'string' && /^data:audio\/[\w.+-]+;base64,[A-Za-z0-9+/=]+$/.test(saved.data) ? saved.data : '';
    return { data, name: data ? String(saved.name || '自定义音频') : DEFAULT_NAME,
      volume: Number.isFinite(saved?.volume) ? Math.max(0, Math.min(100, saved.volume)) : 70 };
  }
  function saveSound(next) {
    if (!writeJson(soundKey, next)) throw new Error('保存失败，请稍后再试');
    sound = next; buffer = null; renderSettings();
  }
  function notice(text) {
    const node = view?.body.querySelector('.status');
    if (node) node.textContent = text;
  }
  function audio() {
    if (!context) {
      const AudioContext = page.AudioContext || page.webkitAudioContext;
      if (!AudioContext) throw new Error('当前环境不支持播放声音');
      context = new AudioContext();
    }
    return context;
  }
  // Browsers only start audio after a click or key press.
  const unlock = () => { try { if (audio().state === 'suspended') context.resume().catch(() => {}); } catch { /* Unsupported audio is reported when previewing. */ } };
  function stop() {
    generation++;
    for (const source of sources) try { source.stop(); } catch { /* Already ended. */ }
    sources.clear();
  }

  // One short synthesized jingle strike; no external asset.
  function defaultBuffer() {
    const rate = context.sampleRate, count = Math.round(rate * .42);
    const result = context.createBuffer(1, count, rate), samples = result.getChannelData(0);
    let seed = 15729, previous = 0;
    for (let i = 0; i < count; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const noise = seed / 2147483648 - 1, t = i / rate;
      const jingle = [3100, 4273, 5639, 7397].reduce((sum, hz) => sum + Math.sin(2 * Math.PI * hz * t), 0) / 4;
      samples[i] = Math.min(1, t / .002) * Math.min(1, (.42 - t) / .02) * Math.exp(-t * 14) * (.32 * (noise - previous) + .26 * jingle);
      previous = noise;
    }
    return result;
  }
  async function decode(bytes) {
    const decoded = await audio().decodeAudioData(bytes);
    if (!(decoded.duration > 0 && decoded.duration <= MAX_SECONDS)) throw new Error('音频须在 15 秒以内');
    return decoded;
  }
  async function play() {
    const ticket = generation;
    if (context?.state !== 'running') throw new Error('声音还没启用，请先点一下游戏画面');
    if (!buffer) {
      const data = sound.data;
      const next = data ? await decode(Uint8Array.from(page.atob(data.slice(data.indexOf(',') + 1)), char => char.charCodeAt(0)).buffer) : defaultBuffer();
      if (ticket !== generation) return false;
      buffer = next;
    }
    const source = context.createBufferSource(), gain = context.createGain();
    source.buffer = buffer; gain.gain.value = sound.volume / 100;
    source.connect(gain); gain.connect(context.destination);
    source.onended = () => { sources.delete(source); source.disconnect(); gain.disconnect(); };
    sources.add(source); source.start();
    return true;
  }

  async function receive(packet) {
    const sender = typeof packet?.sender === 'string' ? packet.sender.replace(/\0+$/, '') : '';
    if (!enabled || !sender || !sound.volume) return;
    const session = assistant.getAmdModule('Engine/SessionStorage');
    if (sender === session?.Character?.name || sender === session?.Entity?.display?.name) return;
    const now = Date.now();
    for (const [name, at] of lastPlayed) if (now - at >= COOLDOWN_MS || at > now) lastPlayed.delete(name);
    if (lastPlayed.has(sender)) return;
    lastPlayed.set(sender, now);
    // A whisper that could not sound does not start the cooldown and is never replayed later.
    try { if (!await play()) lastPlayed.delete(sender); }
    catch (error) { lastPlayed.delete(sender); notice(error.message); }
  }

  async function importFile(file) {
    const ticket = ++importing;
    if (!file) return;
    if (!file.size || file.size > MAX_BYTES) { notice('请选择 2 MB 以内的音频文件'); return; }
    try {
      const data = await new Promise((resolve, reject) => {
        const reader = new page.FileReader();
        reader.onload = () => resolve(String(reader.result).replace(/^data:(?!audio\/)[^;]*;/, 'data:audio/wav;'));
        reader.onerror = () => reject(new Error('无法读取音频文件'));
        reader.readAsDataURL(file);
      });
      if (ticket !== importing) return;
      await decode(Uint8Array.from(page.atob(data.slice(data.indexOf(',') + 1)), char => char.charCodeAt(0)).buffer);
      if (ticket !== importing) return;
      stop(); saveSound({ ...sound, data, name: String(file.name || '自定义音频').slice(0, 160) }); notice('已保存');
    } catch { if (ticket === importing) notice('无法使用该音频，请选 15 秒以内的 MP3、WAV 或 OGG'); }
  }

  function renderSettings() {
    if (!view) return;
    const name = view.body.querySelector('.sound-name');
    name.textContent = name.title = sound.name;
    view.body.querySelector('.volume').value = String(sound.volume);
    view.body.querySelector('.volume-value').textContent = `${sound.volume}%`;
  }
  function ensureWindow() {
    if (view) return;
    view = createWindow({ title: '私信提示音', positionKey: 'whisperSoundSettings', width: 300,
      content: '.sound-name{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;margin-bottom:5px}.sound-volume{display:flex;align-items:center;gap:4px;margin:6px 0}.volume{width:140px;padding:0;background:none;box-shadow:none}.hint{color:#666;margin-top:3px}.status{min-height:15px;margin-top:4px;color:#405267}' });
    setAssistantInnerHTML(view.body, '<span class="sound-name"></span><div class="actions"><button class="choose" type="button">选择音频</button><button class="preview" type="button">试听</button><button class="reset" type="button">恢复默认</button></div><input class="sound-file" type="file" accept="audio/*,.mp3,.wav,.ogg" hidden><label class="sound-volume">音量 <input class="volume" aria-label="私信提示音音量" type="range" min="0" max="100"><span class="volume-value"></span></label><div class="hint">同一个人 10 分钟内只响一次。</div><div class="hint">自定义音频须在 15 秒、2 MB 以内，只保存在本机。</div><div class="status" role="status"></div>');
    const find = selector => view.body.querySelector(selector);
    const attempt = action => { try { action(); } catch (error) { notice(error.message); renderSettings(); } };
    find('.choose').addEventListener('click', () => find('.sound-file').click());
    find('.sound-file').addEventListener('change', event => { void importFile(event.target.files?.[0]); event.target.value = ''; });
    find('.preview').addEventListener('click', async () => {
      stop();
      try { if (audio().state === 'suspended') await context.resume(); if (await play()) notice('正在试听'); } catch (error) { notice(error.message); }
    });
    find('.reset').addEventListener('click', () => attempt(() => { importing++; stop(); saveSound({ ...sound, data: '', name: DEFAULT_NAME }); notice('已恢复默认'); }));
    find('.volume').addEventListener('input', event => { find('.volume-value').textContent = `${event.target.value}%`; });
    find('.volume').addEventListener('change', event => attempt(() => saveSound({ ...sound, volume: Number(event.target.value) })));
    view.onClose = () => { opened = false; stop(); };
  }
  function syncVisibility() { if (view) view.host.hidden = !enabled || !opened || !assistant.gameplayVisible; }

  return {
    get window() { return view; },
    receive,
    importFile,
    syncVisibility,
    setEnabled(value) {
      value = Boolean(value);
      if (value === enabled) return;
      enabled = value;
      for (const type of ['pointerdown', 'keydown']) page[value ? 'addEventListener' : 'removeEventListener'](type, unlock, true);
      if (value) { if (page.navigator.userActivation?.hasBeenActive) unlock(); return; }
      opened = false; importing++; stop(); syncVisibility(); lastPlayed.clear();
      context?.close().catch(() => {}); context = null; buffer = null;
    },
    openSettings() {
      if (!enabled) return;
      ensureWindow(); opened = true; renderSettings(); notice(''); syncVisibility();
      page.requestAnimationFrame?.(() => assistant.restoreWindowPosition(view.host, view.positionKey));
      focusWindow(view.host);
    },
    resetCooldowns() { lastPlayed.clear(); },
  };
}
