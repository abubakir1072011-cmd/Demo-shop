// DELI CATZ — адрес доставки, GPS, карта с пином, поиск адреса, зона доставки.
// Код взят из index.html как есть. Зависимости из остального файла:
// $, esc, norm, tg, haptic, toast, syncBack, addrs — они уже есть в index.html.

// ===================== 1. CONFIG (верх скрипта) =====================
// Токен бота здесь заменён заглушкой — в коде его хранить нельзя.
const CONFIG = {
  BOT_TOKEN: 'ВАШ_ТОКЕН_НЕ_ХРАНИТЕ_ЕГО_ЗДЕСЬ',
  CHAT_ID: 'ВАШ_CHAT_ID',
  // Гео-API на вашем бэкенде (ключи геокодера хранятся там, не здесь)
  API_BASE: '',      // '' = тот же домен: /api/geocode, /api/reverse-geocode, /api/check-zone
  GEO_MOCK: true     // true — если API недоступно, работают тестовые моки. Перед запуском с бэкендом поставьте false
};

// ===================== 2. Модуль адреса и карты (перед «// Снегопад») =====================
// ===== Адрес доставки: GPS, карта с пином, поиск адреса =====
// Тестовые данные только для моков (GEO_MOCK). Реальную зону и адреса отдаёт ваш бэкенд.
const SHOP = {lat:41.3111, lng:69.2797};   // кухня: центр карты по умолчанию и центр зоны в моках — замените на свои координаты
const MOCK_ZONE_KM = 7;
const MOCK_PLACES = [
  {address:'Тест: сквер Амира Темура', lat:41.3111, lng:69.2797},
  {address:'Тест: базар Чорсу', lat:41.3264, lng:69.2367},
  {address:'Тест: Ташкентская телебашня', lat:41.3455, lng:69.2853},
  {address:'Тест: Tashkent City Park', lat:41.3160, lng:69.2480},
  {address:'Тест: Magic City', lat:41.3027, lng:69.2470},
  {address:'Тест: Юнусабад, 4-й квартал', lat:41.3640, lng:69.2870},
  {address:'Тест: Сергели (вне зоны)', lat:41.2240, lng:69.2200}
];
const ZONE_TXT = {in:'в зоне доставки', out:'вне зоны доставки', unknown:'не проверена', checking:'проверяется'};
const SRC_TXT = {gps:'по GPS', pin:'точка на карте', search:'из поиска', manual:'введён вручную'};
const EMPTY_ADDR = () => ({address:'', lat:null, lng:null, zoneStatus:'unknown', source:'manual'});
const okNum = (x, lim) => typeof x === 'number' && isFinite(x) && Math.abs(x) <= lim;
const kmTo = (a, b) => { const R = 6371, r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r; const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
const coordsTxt = (lat, lng) => `Точка на карте (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
function normAddrs(list){   // поддерживает и старый формат (строки)
  const num = (x, lim) => typeof x === 'number' && isFinite(x) && Math.abs(x) <= lim;
  return (Array.isArray(list) ? list : []).map(a => typeof a === 'string' ? {address:a} : a)
    .filter(a => a && typeof a.address === 'string' && a.address.trim())
    .map(a => { const ok = num(a.lat, 90) && num(a.lng, 180);
      return {address:a.address.slice(0, 200), lat: ok ? a.lat : null, lng: ok ? a.lng : null, source: ['gps','pin','search','manual'].includes(a.source) ? a.source : 'manual'}; });
}

const mock = {
  geocode: q => { const n = norm(q); return MOCK_PLACES.filter(p => norm(p.address).includes(n)).slice(0, 5); },
  reverse: (lat, lng) => { const p = MOCK_PLACES.find(x => kmTo(x, {lat, lng}) < .35); return {address: p ? p.address : coordsTxt(lat, lng)}; },
  zone: (lat, lng) => ({status: kmTo(SHOP, {lat, lng}) <= MOCK_ZONE_KM ? 'in' : 'out'})
};
// Безопасный слой API: только наш бэкенд, initData для проверки подписи на сервере, мок — лишь если разрешён
async function geoApi(path, params, mockFn, signal){
  try {
    const r = await fetch(`${CONFIG.API_BASE}${path}?${new URLSearchParams(params)}`, {signal, headers:{'X-Telegram-Init-Data': tg?.initData || ''}});
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } catch (e) {
    if (e?.name === 'AbortError' || !CONFIG.GEO_MOCK) throw e;
    await new Promise(res => setTimeout(res, 200));
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
    return mockFn();
  }
}
const cleanText = x => typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
const cleanPlaces = list => (Array.isArray(list) ? list : []).map(p => ({address: cleanText(p?.address), lat: +p?.lat, lng: +p?.lng}))
  .filter(p => p.address && okNum(p.lat, 90) && okNum(p.lng, 180)).slice(0, 6);
const cleanZone = z => ['in', 'out'].includes(z?.status) ? z.status : 'unknown';

// --- состояние адреса в заказе ---
let addr = EMPTY_ADDR(), zoneSeq = 0;
function renderAddr(){
  if (document.activeElement !== $('addrIn')) $('addrIn').value = addr.address;
  $('addrX').hidden = !addr.address;
  const z = $('zst');
  z.className = 'zst' + (addr.zoneStatus === 'in' ? ' in' : addr.zoneStatus === 'out' ? ' out' : '');
  z.textContent = !addr.address ? '' : addr.zoneStatus === 'checking' ? 'Проверяем зону доставки…'
    : `${addr.zoneStatus === 'in' ? '✅ В зоне доставки' : addr.zoneStatus === 'out' ? '⛔ Вне зоны доставки' : '⚠️ Зона не проверена'} · ${SRC_TXT[addr.source]}`;
}
function setAddr(a){
  zoneSeq++;   // отменяем незавершённую проверку зоны для прежнего адреса
  addr = a ? {...EMPTY_ADDR(), ...a} : EMPTY_ADDR();
  renderAddr();
}
async function recheckZone(){
  if (addr.lat == null) return;
  const my = ++zoneSeq, {lat, lng} = addr;
  addr.zoneStatus = 'checking'; renderAddr();
  let st = 'unknown';
  try { st = cleanZone(await geoApi('/api/check-zone', {lat, lng}, () => mock.zone(lat, lng))); } catch {}
  if (my !== zoneSeq) return;
  addr.zoneStatus = st; renderAddr();
}
function useSavedAddr(n){
  const a = addrs[n]; if (!a) return;
  setAddr({address:a.address, lat:a.lat, lng:a.lng, source:a.source, zoneStatus:'unknown'});
  recheckZone(); haptic();
}
$('addrIn').oninput = () => {
  const t = $('addrIn').value;
  if (!t.trim()) { setAddr(null); $('addrIn').value = t; return; }
  // ручная правка: координаты точки сохраняем (например, дописали квартиру), источник — manual
  addr = {...addr, address:t.slice(0, 200), source:'manual'};
  renderAddr();
};
$('addrX').onclick = () => { setAddr(null); $('addrIn').value = ''; $('addrIn').focus(); haptic(); };
$('mapBtn').onclick = () => mpOpen(false);
$('geoBtn').onclick = () => mpOpen(true);

// --- экран карты ---
let map = null, leafletP = null, prog = false, userMoved = false, revT, geoCtrl, geoSeq = 0, sugT, sugCtrl, sugSeq = 0, sugs = [], gpsTok = 0, gpsBusy = false;
let pick = {...EMPTY_ADDR(), loading:false};
// Leaflet 1.9.4: основной CDN + запасной, с проверкой целостности (SRI)
const LEAFLET_SRC = [
  {css:'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css', js:'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js'},
  {css:'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.css', js:'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.js'}
];
const LEAFLET_SRI = {css:'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=', js:'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo='};
const leafletCssOk = () => { const p = document.createElement('div'); p.className = 'leaflet-pane'; p.style.visibility = 'hidden'; document.body.append(p); const ok = getComputedStyle(p).position === 'absolute'; p.remove(); return ok; };
function loadTag(kind, url){
  return new Promise((res, rej) => {
    const el = kind === 'css' ? Object.assign(document.createElement('link'), {rel:'stylesheet', href:url}) : Object.assign(document.createElement('script'), {src:url});
    el.integrity = LEAFLET_SRI[kind]; el.crossOrigin = 'anonymous';
    const t = setTimeout(() => fail(), 10000);
    function fail(){ clearTimeout(t); el.onload = el.onerror = null; el.remove(); rej(new Error(kind)); }
    el.onload = () => { clearTimeout(t); res(); };
    el.onerror = fail;
    document.head.append(el);
  });
}
async function loadFirst(kind, ok){
  for (const src of LEAFLET_SRC) { try { await loadTag(kind, src[kind]); if (ok()) return; } catch {} }
  throw new Error('leaflet ' + kind);
}
function loadLeaflet(){
  if (window.L && leafletCssOk()) return Promise.resolve();
  return leafletP ||= Promise.all([
    leafletCssOk() ? null : loadFirst('css', leafletCssOk),   // без CSS тайлы «рассыпаются» — грузим и проверяем стили
    window.L ? null : loadFirst('js', () => !!window.L)
  ]).catch(e => { leafletP = null; throw e; });
}

// Тайлы: основной сервер и бесплатные запасные; переключение по ошибкам или таймауту
const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';
const TILES = [
  {url:'https://tile.openstreetmap.org/{z}/{x}/{y}.png', o:{maxZoom:19, attribution:OSM_ATTR}},
  {url:'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', o:{maxZoom:20, subdomains:'abcd', attribution:OSM_ATTR + ' &copy; <a href="https://carto.com/attributions" target="_blank" rel="noopener">CARTO</a>'}},
  {url:'https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png', o:{maxZoom:19, subdomains:'abc', attribution:OSM_ATTR + ', тайлы OSM France'}}
];
let tileLayer = null, tileT, tileOk = false, tileErr = 0;
function mapStatus(text, retry){
  $('mpSt').hidden = !text; $('mpStT').textContent = text || ''; $('mpStR').hidden = !retry;
}
function useTiles(i){
  clearTimeout(tileT);
  if (tileLayer) { map.removeLayer(tileLayer); tileLayer.off(); tileLayer = null; }   // сначала remove — Leaflet убирает подпись слоя
  tileOk = false; tileErr = 0;
  if (i >= TILES.length) { mapStatus(navigator.onLine === false ? 'Нет интернета — карта не загрузилась' : 'Карта не загрузилась. Найдите адрес через поиск или геолокацию', true); return; }
  mapStatus(i ? 'Пробуем другой сервер карты…' : 'Загружаем карту…');
  const t = TILES[i], layer = tileLayer = L.tileLayer(t.url, {...t.o, keepBuffer:2});
  layer.on('tileload', () => {
    if (layer !== tileLayer) return;
    tileErr = 0;
    if (!tileOk) { tileOk = true; clearTimeout(tileT); mapStatus(''); }
  });
  layer.on('tileerror', () => {
    if (layer !== tileLayer) return;
    tileErr++;
    if (!tileOk && tileErr >= 3) { clearTimeout(tileT); setTimeout(() => layer === tileLayer && useTiles(i + 1), 0); }   // сервер не отдаёт тайлы — следующий
    else if (tileOk && tileErr >= 6) mapStatus(navigator.onLine === false ? 'Нет интернета — часть карты не загрузилась' : 'Часть карты не загрузилась', true);
  });
  layer.addTo(map);
  tileT = setTimeout(() => { if (layer === tileLayer && !tileOk) useTiles(i + 1); }, 8000);   // таймаут сервера
}
$('mpStR').onclick = () => { haptic(); useTiles(0); };

// Размер карты: пересчитываем после открытия, анимации и любых изменений вьюпорта.
// prog защищает от ложного «пользователь сдвинул пин» (invalidateSize шлёт moveend).
function fixSize(){ if (!map) return; prog = true; try { map.invalidateSize({animate:false}); } finally { prog = false; } }
$('mp').addEventListener('transitionend', e => { if (e.target === $('mp') && e.propertyName === 'transform' && $('mp').classList.contains('on')) fixSize(); });
if ('ResizeObserver' in window) new ResizeObserver(() => { if ($('mp').classList.contains('on')) fixSize(); }).observe($('lmap'));
addEventListener('resize', () => { if ($('mp').classList.contains('on')) fixSize(); });
try { tg?.onEvent?.('viewportChanged', () => { if ($('mp').classList.contains('on')) fixSize(); }); } catch {}
function mapTo(lat, lng, z = 17){ if (!map) return; prog = true; try { map.setView([lat, lng], Math.max(z, map.getZoom() || 0), {animate:false}); } finally { prog = false; } }
function initMap(c){
  map = L.map('lmap', {zoomControl:false, attributionControl:true, tap:true});
  map.attributionControl.setPrefix(false);
  prog = true; map.setView([c.lat, c.lng], 16, {animate:false}); prog = false;
  useTiles(0);
  requestAnimationFrame(fixSize);
  map.on('movestart', () => $('mpPin').classList.add('up'));
  map.on('dragstart', () => { userMoved = true; sugHide(); });
  map.on('moveend', () => {
    $('mpPin').classList.remove('up');
    if (prog) return;
    const p = map.getCenter();
    schedulePoint(p.lat, p.lng, 'pin');
  });
}
function renderPick(){
  const busy = pick.loading || pick.zoneStatus === 'checking';
  $('mpAddr').textContent = pick.loading ? 'Определяем адрес…' : pick.address || 'Передвиньте карту — пин укажет точку доставки';
  const z = $('mpZone');
  z.className = 'zst' + (pick.zoneStatus === 'in' ? ' in' : pick.zoneStatus === 'out' ? ' out' : '');
  z.textContent = !pick.address && !busy ? '' : busy ? 'Проверяем зону доставки…'
    : pick.zoneStatus === 'in' ? '✅ В зоне доставки' : pick.zoneStatus === 'out' ? '⛔ Вне зоны доставки — выберите другую точку или «С собой»' : '⚠️ Зону проверить не удалось — уточним по телефону';
  $('mpOk').disabled = busy || !pick.address || pick.zoneStatus === 'out';
  $('mpOk').textContent = pick.zoneStatus === 'out' && !busy ? 'Вне зоны доставки' : 'Продолжить';
}
function schedulePoint(lat, lng, source){
  clearTimeout(revT); geoCtrl?.abort(); geoSeq++;
  pick = {...EMPTY_ADDR(), lat, lng, source, zoneStatus:'checking', loading:true};
  renderPick();
  revT = setTimeout(() => resolvePoint(lat, lng, source), 450);   // debounce: не спамим reverse-geocode при движении карты
}
async function resolvePoint(lat, lng, source, knownAddress){
  clearTimeout(revT); geoCtrl?.abort();
  const my = ++geoSeq, ctrl = geoCtrl = new AbortController(), sig = ctrl.signal;
  pick = {...EMPTY_ADDR(), address: knownAddress || '', lat, lng, source, zoneStatus:'checking', loading:!knownAddress};
  renderPick();
  const [rev, zone] = await Promise.allSettled([
    knownAddress ? Promise.resolve({address:knownAddress}) : geoApi('/api/reverse-geocode', {lat, lng}, () => mock.reverse(lat, lng), sig),
    geoApi('/api/check-zone', {lat, lng}, () => mock.zone(lat, lng), sig)
  ]);
  if (my !== geoSeq) return;   // пришёл устаревший ответ
  pick = {address: (rev.status === 'fulfilled' && cleanText(rev.value?.address)) || coordsTxt(lat, lng), lat, lng, source,
          zoneStatus: zone.status === 'fulfilled' ? cleanZone(zone.value) : 'unknown', loading:false};
  renderPick();
}
async function mpOpen(withGps){
  haptic();
  pick = addr.address ? {...addr, loading:false} : {...EMPTY_ADDR(), loading:false};
  $('mpQ').value = ''; $('mpQc').hidden = true; sugHide();
  $('mp').classList.add('on'); document.body.classList.add('mp-open'); syncBack();
  renderPick();
  if (withGps) gpsLocate();
  ensureMap(true);
}
async function ensureMap(recenter){
  try {
    await loadLeaflet();
    $('mpOff').hidden = true;
    if (!$('mp').classList.contains('on')) return;
    const c = pick.lat != null ? {lat:pick.lat, lng:pick.lng} : SHOP;   // текущая точка (в т.ч. уже найденная по GPS) или кухня
    if (!map) initMap(c);
    else { fixSize(); if (recenter && !gpsBusy) mapTo(c.lat, c.lng, 16); if (!tileOk) useTiles(0); }
    setTimeout(fixSize, 450);   // запасной вызов после анимации открытия
  } catch {
    $('mpOff').hidden = false;
  }
}
$('mpOffR').onclick = () => { haptic(); $('mpOff').hidden = true; ensureMap(true); };
function mpClose(){
  clearTimeout(tileT);
  clearTimeout(revT); clearTimeout(sugT); geoCtrl?.abort(); sugCtrl?.abort(); geoSeq++; sugSeq++; gpsTok++; gpsDone();
  sugHide(); $('mpQ').blur();
  $('mp').classList.remove('on'); document.body.classList.remove('mp-open'); syncBack();
}
$('mpClose').onclick = mpClose;
$('mpOk').onclick = () => {
  if ($('mpOk').disabled) return;
  setAddr({address:pick.address, lat:pick.lat, lng:pick.lng, zoneStatus:pick.zoneStatus, source:pick.source});
  mpClose(); haptic();
};

// --- GPS ---
function gpsDone(){ gpsBusy = false; $('mpGps').disabled = false; $('mpGps').textContent = '📍 Определить местоположение'; }
function gpsLocate(){
  if (gpsBusy) return;
  if (!navigator.geolocation) { toast('Геолокация недоступна — выберите точку на карте', 3500); return; }
  const tok = ++gpsTok;
  gpsBusy = true; userMoved = false;
  $('mpGps').disabled = true; $('mpGps').innerHTML = '<i class="spin"></i>Определяем…';
  const fail = m => { if (tok !== gpsTok) return; gpsTok++; gpsDone(); toast(m, 4000); };
  const guard = setTimeout(() => fail('Не удалось определить местоположение — выберите точку на карте'), 11000);   // некоторые WebView не вызывают колбэк
  navigator.geolocation.getCurrentPosition(p => {
    clearTimeout(guard);
    if (tok !== gpsTok) return;
    gpsTok++; gpsDone();
    const {latitude:lat, longitude:lng, accuracy} = p.coords;
    if (userMoved) { toast('Вы уже выбрали точку вручную — оставили её', 2500); return; }
    mapTo(lat, lng, 17);
    resolvePoint(lat, lng, 'gps');
    if (accuracy > 150) toast(`Точность ~${Math.round(accuracy)} м — проверьте пин`, 3000);
  }, err => {
    clearTimeout(guard);
    fail(err?.code === 1 ? 'Доступ к геолокации запрещён — разрешите его или выберите точку на карте'
       : err?.code === 3 ? 'Местоположение определяется слишком долго — выберите точку на карте'
       : 'Не удалось определить местоположение — выберите точку на карте');
  }, {enableHighAccuracy:true, timeout:9000, maximumAge:30000});
}
$('mpGps').onclick = () => { haptic(); gpsLocate(); };

// --- поиск адреса с подсказками ---
function sugHide(){ $('mpSug').hidden = true; $('mpSug').innerHTML = ''; }
function sugShow(html){ $('mpSug').innerHTML = html; $('mpSug').hidden = false; }
$('mpQ').oninput = () => {
  const q = $('mpQ').value.trim();
  $('mpQc').hidden = !$('mpQ').value;
  clearTimeout(sugT); sugCtrl?.abort(); sugSeq++;
  if (q.length < 2) { sugHide(); return; }
  sugT = setTimeout(async () => {
    const my = ++sugSeq, ctrl = sugCtrl = new AbortController();
    sugShow('<p>Ищем…</p>');
    let list = null;
    try { list = cleanPlaces(await geoApi('/api/geocode', {q}, () => mock.geocode(q), ctrl.signal)); } catch (e) { if (e?.name === 'AbortError') return; }
    if (my !== sugSeq) return;
    sugs = list || [];
    sugShow(list === null ? '<p>Поиск адресов сейчас недоступен — выберите точку на карте</p>'
      : sugs.length ? sugs.map((p, n) => `<button type="button" data-sg="${n}">${esc(p.address)}</button>`).join('') : '<p>Ничего не найдено</p>');
  }, 350);
};
$('mpQ').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('mpSug').querySelector('[data-sg]')?.click(); } };
$('mpQc').onclick = () => { $('mpQ').value = ''; $('mpQc').hidden = true; clearTimeout(sugT); sugCtrl?.abort(); sugSeq++; sugHide(); $('mpQ').focus(); };
$('mpSug').onclick = e => {
  const b = e.target.closest('[data-sg]'); if (!b) return;
  const p = sugs[+b.dataset.sg]; if (!p) return;
  sugHide(); $('mpQ').value = p.address; $('mpQc').hidden = false; $('mpQ').blur();
  gpsTok++; gpsDone(); userMoved = true;   // выбранная подсказка важнее запоздавшего GPS
  mapTo(p.lat, p.lng, 17);
  resolvePoint(p.lat, p.lng, 'search', p.address);
  haptic();
};


// ===================== 3. Изменённые места основного кода =====================
// Кнопка «Назад» Telegram / блокировка прокрутки; сохранение заказа и адресов; открытие корзины.
function syncBack(){
  document.body.style.overflow = document.querySelector('.ov.on,.pd.on,.mp.on') ? 'hidden' : '';
  if (v('6.1')) { try { tg.BackButton[document.querySelector('.ov.on,.pd.on,.mp.on') || tab === 'search' ? 'show' : 'hide'](); } catch {} }
}
function back(){
  if ($('mp').classList.contains('on')) { if (!$('mpSug').hidden) return sugHide(); return mpClose(); }
  if ($('pd').classList.contains('on')) return pdClose();
  const o = document.querySelector('.ov.on'); if (o) return sheet(o, false);
  if (tab === 'search') searchClose();
}

function saveOrder(its, tot, md, a){
  const n = (orders[0]?.n || 1000) + 1;
  // адрес в заказе: { address, lat, lng, zoneStatus, source }
  orders = [{n, t:Date.now(), mode:md, items:its, total:tot, status:'active', ...(a ? {addr:a} : {})}, ...orders].slice(0, 50);
  put('gb_orders', orders);
  if (md === 'delivery' && a?.address) {
    addrs = [{address:a.address, lat:a.lat, lng:a.lng, source:a.source}, ...addrs.filter(x => x.address !== a.address)].slice(0, 5);
    put('gb_addr', addrs);
  }
}
function addrChips(){ $('achips').innerHTML = addrs.map((a, n) => `<button type="button" class="chip" data-ai="${n}">📍 ${esc(a.address)}</button>`).join(''); }

const openCart = () => { haptic(); $('msg').textContent = ''; addrChips(); renderAddr(); sheet($('ov'), true); };

// Отправка заказа: проверка адреса и зоны, адрес/карта/зона в сообщении боту
$('f').onsubmit = async e => {
  e.preventDefault();
  if (sending || !count()) return;
  const wait = Math.ceil((store('gb_last_sent', 0) + COOLDOWN - Date.now()) / 1000);
  if (wait > 0) { $('msg').textContent = `Заказ уже отправлен. Повторно можно через ${wait} с.`; return; }
  const form = e.target;
  const f = Object.fromEntries([...new FormData(form)].map(([k,val]) => [k, String(val).trim()]));
  const needAddr = mode === 'delivery' && !addr.address.trim();
  if (!f.name || f.phone.replace(/\D/g,'').length < 7 || needAddr) {
    $('msg').textContent = needAddr ? 'Укажите адрес, выберите точку на карте или определите местоположение.' : 'Заполните имя и телефон (не меньше 7 цифр).';
    return;
  }
  if (mode === 'delivery' && addr.zoneStatus === 'out') { $('msg').textContent = 'Адрес вне зоны доставки. Выберите другой адрес или «С собой».'; return; }
  if (mode === 'delivery' && addr.zoneStatus === 'checking') { $('msg').textContent = 'Проверяем зону доставки, секунду…'; return; }
  const u = tg?.initDataUnsafe?.user;
  const lines = [
    `🍔 <b>Новый заказ — ${esc('Гриль & Булка')}</b>`,
    `🔖 Номер: <code>${'{OID}'}</code>`,
    ...(u ? [`🆔 Telegram: ${u.username ? '@' + esc(u.username) : esc([u.first_name, u.last_name].filter(Boolean).join(' '))} (id ${Number(u.id) || '—'})`] : []),
    '',
    mode === 'delivery' ? '🚚 <b>Доставка</b>' : '🛍 <b>С собой</b>',
    `👤 Имя: ${esc(f.name)}`,
    `📞 Телефон: ${esc(f.phone)}`
  ];
  if (mode === 'delivery') {
    lines.push(`📍 Адрес: ${esc(addr.address.trim())}`);
    if (f.comment) lines.push(`💬 Комментарий: ${esc(f.comment)}`);
    if (addr.lat != null) lines.push(`🗺 Карта: https://maps.google.com/?q=${addr.lat.toFixed(6)},${addr.lng.toFixed(6)}`);
    lines.push(`🧭 Зона: ${ZONE_TXT[addr.zoneStatus]} · ${SRC_TXT[addr.source]}`);
  }
  lines.push(`💳 Оплата: ${esc(pay)}`, '', '🧾 <b>Блюда:</b>',
    ...lineItems().flatMap(l => [`• ${esc(l.name)} × ${l.qty} = ${money(l.sum)}`, ...(l.adds.length ? [`   + ${esc(l.adds.join(', '))}`] : [])]),
    '', `💰 <b>Итого: ${money(total())}</b>`);
  // при повторе того же заказа после сбоя номер не меняется — дубль сразу виден в чате
  const body = lines.join('\n');
  const oid = retry && retry.body === body ? retry.oid : Math.random().toString(36).slice(2, 8).toUpperCase();
  retry = {body, oid};
  const text = body.replace('{OID}', oid);

  sending = true;
  $('send').disabled = true;
  $('send').innerHTML = '<i class="spin"></i>Отправляем…';
  $('msg').textContent = '';
  try {
    const ctrl = new AbortController(), to = setTimeout(() => ctrl.abort(), 15000);
    let res, data;
    try {
      res = await fetch(`https://api.telegram.org/bot${CONFIG.BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({chat_id: CONFIG.CHAT_ID, text, parse_mode: 'HTML'}),
        signal: ctrl.signal
      });
      data = await res.json().catch(() => ({}));
    } finally { clearTimeout(to); }
    if (!res.ok || !data.ok) throw new Error(data.description || 'ошибка ' + res.status);
    put('gb_last_sent', Date.now()); retry = null;
    saveOrder(lineItems(), total(), mode, mode === 'delivery' ? {...addr, address: addr.address.trim()} : null);
    for (const id in cart) delete cart[id];
    xcart = [];
    form.reset(); setAddr(null);
    refresh();
    sheet($('ov'), false);
    $('done').classList.add('on');
    try { tg?.HapticFeedback?.notificationOccurred('success'); } catch {}
  } catch (err) {
    $('msg').textContent = err?.name === 'AbortError'
      ? 'Telegram долго не отвечает. Заказ мог дойти — при повторе он придёт с тем же номером.'
      : err instanceof TypeError
      ? 'Нет ответа от Telegram. Проверьте интернет и попробуйте ещё раз.'
      : 'Заказ не отправлен: ' + err.message;
  } finally {
    sending = false;
    $('send').disabled = false;
    $('send').textContent = 'Подтвердить заказ';
  }
};

