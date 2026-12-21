// DELI CATZ — приём заказов из Telegram Mini App (Cloudflare Worker).
// Токен бота хранится здесь как секрет и в браузер не попадает.
//
// Переменные в Cloudflare (Settings → Variables and Secrets):
//   BOT_TOKEN       — токен бота из @BotFather (тип Secret)
//   CHAT_ID         — куда присылать заказы, например 1494090573
//   ALLOWED_ORIGIN  — (необязательно) адрес сайта, например https://abubakir1072011-cmd.github.io

const MAX_TEXT = 3500;          // лимит Telegram — 4096 символов
const MAX_AGE_SEC = 24 * 3600;  // initData старше суток не принимаем
const COOLDOWN_MS = 30000;      // не чаще одного заказа в 30 с от одного пользователя
const lastOrder = new Map();    // простая защита от спама (в пределах одного экземпляра воркера)

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowed = env.ALLOWED_ORIGIN ? (origin === env.ALLOWED_ORIGIN ? origin : '') : '*';
    const cors = {
      'Access-Control-Allow-Origin': allowed || 'null',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Vary': 'Origin'
    };
    const reply = (status, data) => new Response(JSON.stringify(data), {status, headers: {...cors, 'Content-Type': 'application/json'}});

    if (request.method === 'OPTIONS') return new Response(null, {status: 204, headers: cors});
    if (request.method !== 'POST') return reply(405, {ok: false, description: 'Метод не поддерживается'});
    if (env.ALLOWED_ORIGIN && !allowed) return reply(403, {ok: false, description: 'Запрещённый источник'});
    if (!env.BOT_TOKEN || !env.CHAT_ID) return reply(500, {ok: false, description: 'Сервер не настроен'});

    let body;
    try { body = await request.json(); } catch { return reply(400, {ok: false, description: 'Неверный запрос'}); }
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    const initData = typeof body?.initData === 'string' ? body.initData : '';
    if (!text || text.length > MAX_TEXT) return reply(400, {ok: false, description: 'Пустой или слишком длинный заказ'});

    // Проверяем, что заказ пришёл из Telegram: подпись initData делается токеном бота
    const user = await verifyInitData(initData, env.BOT_TOKEN);
    if (!user) return reply(401, {ok: false, description: 'Откройте приложение через Telegram'});

    const now = Date.now(), prev = lastOrder.get(user.id) || 0;
    if (now - prev < COOLDOWN_MS) return reply(429, {ok: false, description: 'Слишком часто. Попробуйте через минуту'});
    lastOrder.set(user.id, now);

    const who = user.username ? '@' + escapeHtml(user.username) : escapeHtml([user.first_name, user.last_name].filter(Boolean).join(' ') || 'без имени');
    const msg = `${text}\n\n✅ Проверено Telegram: ${who} (id ${user.id})`;

    const tg = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({chat_id: env.CHAT_ID, text: msg, parse_mode: 'HTML', disable_web_page_preview: true})
    });
    const data = await tg.json().catch(() => ({}));
    if (!tg.ok || !data.ok) {
      lastOrder.delete(user.id);
      return reply(502, {ok: false, description: data.description || 'Telegram не принял заказ'});
    }
    return reply(200, {ok: true});
  }
};

async function verifyInitData(initData, botToken) {
  if (!initData) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');
  const checkString = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n');
  const enc = new TextEncoder();
  const hmac = async (key, data) => new Uint8Array(await crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', key, {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']), enc.encode(data)));
  const secret = await hmac(enc.encode('WebAppData'), botToken);
  const sign = [...await hmac(secret, checkString)].map(b => b.toString(16).padStart(2, '0')).join('');
  if (sign.length !== hash.length) return null;
  let diff = 0;
  for (let i = 0; i < sign.length; i++) diff |= sign.charCodeAt(i) ^ hash.charCodeAt(i);
  if (diff) return null;
  const authDate = Number(params.get('auth_date'));
  if (!authDate || Date.now() / 1000 - authDate > MAX_AGE_SEC) return null;
  try { const u = JSON.parse(params.get('user') || 'null'); return u && u.id ? u : null; } catch { return null; }
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
