// Self-contained local web page for the minimal host. No external scripts,
// fonts, images, or links are loaded; all API calls stay on this loopback
// origin and carry the per-run token in a custom header.
// JSON embedded in a <script> block must not be able to close the element or
// break the script parser. Escaping <, >, & and the two JavaScript line
// separators keeps the value identical as a JSON string while preventing
// "</script>" and similar sequences from ending the block early.
export function safeInlineScriptJson(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function renderLocalHostHtml({ token, nonce = '' }) {
  const safeToken = safeInlineScriptJson(String(token));
  const safeNonce = String(nonce).replace(/[^A-Za-z0-9+/=_-]/g, '');
  const nonceAttr = safeNonce ? ` nonce="${safeNonce}"` : '';
  return `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>陪伴角色｜本機私人通道</title>
<style${nonceAttr}>
  :root { color-scheme: light dark; --bg: #f7f5f2; --card: #ffffff; --text: #24211d; --muted: #6f6a62; --line: #ddd7ce; --accent: #7b4b2a; --accent-2: #a8683d; --danger: #9b2c2c; }
  @media (prefers-color-scheme: dark) { :root { --bg: #181614; --card: #24211e; --text: #f2ede6; --muted: #b8afa3; --line: #3c3731; --accent: #e0a878; --accent-2: #f0be91; --danger: #ff9b9b; } }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--text); font-family: system-ui, -apple-system, "Segoe UI", "Noto Sans TC", sans-serif; line-height: 1.6; }
  main { max-width: 900px; margin: 0 auto; padding: 18px 14px 40px; }
  header { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; margin-bottom: 14px; }
  h1 { font-size: 1.3rem; margin: 0; }
  .pill { display: inline-block; padding: 3px 10px; border-radius: 999px; border: 1px solid var(--line); font-size: .85rem; color: var(--muted); }
  .pill.awake { color: #23613b; border-color: #9bc9ad; }
  .pill.sleeping { color: var(--danger); border-color: #d69b9b; }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 14px; margin-bottom: 14px; }
  .card h2 { font-size: 1rem; margin: 0 0 10px; }
  .row { display: flex; flex-wrap: wrap; gap: 10px; align-items: flex-end; }
  label { display: flex; flex-direction: column; gap: 4px; font-size: .88rem; color: var(--muted); flex: 1 1 170px; }
  input, select, textarea, button { font: inherit; color: inherit; }
  input, select, textarea { width: 100%; padding: 8px 10px; border: 1px solid var(--line); border-radius: 9px; background: var(--bg); }
  textarea { resize: vertical; min-height: 46px; }
  button { padding: 8px 14px; border: 1px solid var(--accent); border-radius: 9px; background: var(--accent); color: #fff; cursor: pointer; }
  button.secondary { background: transparent; color: var(--accent); }
  button:disabled { opacity: .55; cursor: wait; }
  .hint { color: var(--muted); font-size: .85rem; margin: 8px 0 0; }
  .warning { border-left: 3px solid var(--accent-2); padding-left: 10px; color: var(--muted); font-size: .88rem; }
  .check { flex-direction: row; align-items: center; gap: 8px; flex: 0 1 auto; color: var(--text); }
  .check input { width: auto; }
  #sleep-banner { display: none; border-color: #d69b9b; background: color-mix(in srgb, var(--card) 85%, #c85a5a 15%); }
  #sleep-banner.show { display: block; }
  #messages { display: flex; flex-direction: column; gap: 10px; max-height: 52vh; overflow-y: auto; padding: 4px 2px 10px; }
  .msg { max-width: 88%; padding: 9px 12px; border-radius: 12px; border: 1px solid var(--line); white-space: pre-wrap; overflow-wrap: anywhere; }
  .msg.user { align-self: flex-end; background: color-mix(in srgb, var(--accent) 12%, var(--card)); }
  .msg.companion { align-self: flex-start; background: var(--card); }
  .msg.system { align-self: center; max-width: 96%; background: transparent; border-style: dashed; color: var(--muted); font-size: .88rem; }
  .meta { display: block; font-size: .72rem; color: var(--muted); margin-bottom: 3px; }
  #chat-form { display: flex; gap: 8px; align-items: flex-end; margin-top: 8px; }
  #chat-form textarea { flex: 1; }
  .foot { color: var(--muted); font-size: .8rem; margin-top: 16px; }
  .error { color: var(--danger); font-size: .88rem; min-height: 1.2em; margin-top: 6px; }
  .hidden { display: none !important; }
  .summary { cursor: pointer; font-weight: 600; }
  .spacer { height: 10px; }
  .row.spaced { margin-top: 10px; }
  .warning.spaced { margin-top: 12px; }
</style>
</head>
<body>
<main>
  <header>
    <div>
      <h1>陪伴角色｜本機私人通道</h1>
      <div class="hint">只綁在這台電腦的 127.0.0.1，不會連到公開網站；聊天內容只會送到你選的模型。</div>
    </div>
    <span id="status-pill" class="pill">載入中…</span>
  </header>

  <section id="sleep-banner" class="card">
    <h2>角色正在睡覺</h2>
    <p id="sleep-text" class="warning"></p>
    <div class="row">
      <button id="wake-button" type="button">叫醒／重新連線</button>
      <span class="hint">模型額度恢復，或換成本機模型後，醒來會先報平安。</span>
    </div>
  </section>

  <details class="card" open>
    <summary class="summary">模型與撒嬌設定</summary>
    <div class="spacer"></div>
    <div class="row">
      <label>模型來源
        <select id="provider">
          <option value="local">本機模型（免費、無額度）</option>
          <option value="openai">OpenAI（可能有免費額度）</option>
          <option value="anthropic">Anthropic（可能有免費額度）</option>
          <option value="gemini">Google Gemini（可能有免費額度）</option>
        </select>
      </label>
      <label>模型名稱
        <input id="model" type="text" placeholder="例如 llama3.2 或 gpt-4o-mini" autocomplete="off">
      </label>
    </div>
    <div class="row" id="local-only">
      <label>本機模型網址
        <input id="base-url" type="text" placeholder="http://127.0.0.1:11434/v1" autocomplete="off">
      </label>
      <label class="check"><input id="allow-custom" type="checkbox"> 我了解這是我自己的本機端點</label>
    </div>
    <div class="row" id="cloud-only">
      <label>API 金鑰（只存在本機 .env，不會顯示回來）
        <input id="api-key" type="password" placeholder="留空表示不更改" autocomplete="off">
      </label>
    </div>
    <div class="row spaced">
      <label class="check"><input id="sleep-request-enabled" type="checkbox"> 睡覺時撒嬌討食（獨立紀錄與冷卻）</label>
      <label class="check"><input id="daily-request-enabled" type="checkbox"> 平常互動時撒嬌討食（獨立紀錄與冷卻）</label>
    </div>
    <div class="row spaced">
      <button id="save-settings" type="button">儲存設定</button>
      <span id="settings-message" class="hint"></span>
    </div>
    <p class="hint warning spaced">費用提醒：本機模型免費、沒有額度，但需要你自己先安裝並開啟本機模型服務。雲端模型可能有免費額度；用完或超量時，服務商可能要求你付款。這個宿主不會替你綁卡，也不會自動扣款，請自行到服務商網站確認。</p>
  </details>

  <section class="card">
    <h2>私人聊天</h2>
    <div id="messages" aria-live="polite"></div>
    <form id="chat-form">
      <textarea id="chat-input" rows="2" maxlength="4000" placeholder="想跟角色說什麼？" aria-label="聊天訊息"></textarea>
      <button id="send-button" type="submit">送出</button>
    </form>
    <div id="chat-error" class="error"></div>
    <p class="hint">角色會依人設作息與分享欲主動留言；久沒聯絡時會克制地關心，不會洗版。睡眠期間不會回覆，也不會發文或編造內容。</p>
  </section>

  <p class="foot">發文預設關閉。狀態保存在這台電腦上，重開會接續。金鑰只在本機使用，不會出現在這個頁面或狀態檔。</p>
</main>
<script${nonceAttr}>
const TOKEN = ${safeToken};
const $ = (id) => document.getElementById(id);
let settingsSynced = false;
let busy = false;

async function api(path, options) {
  const response = await fetch(path, {
    ...options,
    headers: { 'content-type': 'application/json', 'x-ucp-token': TOKEN, ...(options && options.headers ? options.headers : {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || ('HTTP ' + response.status));
  return data;
}

function labelForRole(role) {
  if (role === 'user') return '你';
  if (role === 'companion') return '角色';
  return '系統';
}

function renderMessages(messages) {
  const box = $('messages');
  box.replaceChildren();
  for (const message of messages || []) {
    const item = document.createElement('div');
    item.className = 'msg ' + (message.role === 'user' ? 'user' : message.role === 'companion' ? 'companion' : 'system');
    const meta = document.createElement('span');
    meta.className = 'meta';
    const tag = message.kind ? ' · ' + message.kind : '';
    meta.textContent = labelForRole(message.role) + tag + (message.at ? ' · ' + new Date(message.at).toLocaleString() : '');
    const text = document.createElement('div');
    text.textContent = message.text;
    item.append(meta, text);
    box.append(item);
  }
  box.scrollTop = box.scrollHeight;
}

function syncSettings(data) {
  if (settingsSynced) return;
  const model = data.model || {};
  $('provider').value = model.provider || 'local';
  $('model').value = model.model || '';
  $('base-url').value = model.baseUrl || '';
  $('allow-custom').checked = Boolean(model.allowCustomLocalEndpoint);
  $('api-key').value = '';
  $('api-key').placeholder = model.hasApiKey ? '已設定金鑰（不顯示；留空表示不更改）' : '尚未設定金鑰';
  const requests = data.requests || {};
  $('sleep-request-enabled').checked = requests.sleep ? requests.sleep.enabled !== false : true;
  $('daily-request-enabled').checked = requests.daily ? requests.daily.enabled !== false : true;
  settingsSynced = true;
  updateProviderFields();
}

function updateProviderFields() {
  const local = $('provider').value === 'local';
  $('local-only').classList.toggle('hidden', !local);
  $('cloud-only').classList.toggle('hidden', local);
}

function renderState(data, { sync = false } = {}) {
  if (sync) settingsSynced = false;
  const sleeping = Boolean(data.sleep && data.sleep.sleeping);
  const pill = $('status-pill');
  pill.textContent = sleeping ? '睡覺中' : (data.model && data.model.provider ? '清醒' : '尚未設定模型');
  pill.className = 'pill ' + (sleeping ? 'sleeping' : 'awake');
  $('sleep-banner').classList.toggle('show', sleeping);
  $('sleep-text').textContent = sleeping
    ? (data.sleep.farewell || '角色正在睡覺。') + (data.sleep.requestLine ? '　' + data.sleep.requestLine : '')
    : '';
  $('wake-button').disabled = !sleeping;
  renderMessages(data.messages);
  syncSettings(data);
}

async function refresh(sync = false) {
  try {
    const data = await api('/api/state');
    renderState(data, { sync });
  } catch (error) {
    $('chat-error').textContent = '讀取狀態失敗：' + error.message;
  }
}

$('provider').addEventListener('change', updateProviderFields);

$('save-settings').addEventListener('click', async () => {
  const button = $('save-settings');
  button.disabled = true;
  $('settings-message').textContent = '儲存中…';
  try {
    const payload = {
      provider: $('provider').value,
      model: $('model').value.trim(),
      baseUrl: $('base-url').value.trim() || null,
      allowCustomLocalEndpoint: $('allow-custom').checked,
      requests: {
        sleep: { enabled: $('sleep-request-enabled').checked },
        daily: { enabled: $('daily-request-enabled').checked },
      },
    };
    const key = $('api-key').value.trim();
    if (key) payload.modelApiKey = key;
    const data = await api('/api/settings', { method: 'POST', body: JSON.stringify(payload) });
    $('api-key').value = '';
    $('settings-message').textContent = data.message || '已儲存。';
    renderState(data.state, { sync: true });
  } catch (error) {
    $('settings-message').textContent = '儲存失敗：' + error.message;
  } finally {
    button.disabled = false;
  }
});

$('wake-button').addEventListener('click', async () => {
  const button = $('wake-button');
  button.disabled = true;
  try {
    const data = await api('/api/wake', { method: 'POST', body: '{}' });
    $('chat-error').textContent = data.message || '';
    renderState(data.state, { sync: false });
  } catch (error) {
    $('chat-error').textContent = '無法叫醒：' + error.message;
  } finally {
    button.disabled = false;
  }
});

$('chat-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy) return;
  const input = $('chat-input');
  const text = input.value.trim();
  if (!text) return;
  busy = true;
  $('send-button').disabled = true;
  $('chat-error').textContent = '';
  try {
    const data = await api('/api/chat', { method: 'POST', body: JSON.stringify({ text }) });
    input.value = '';
    if (data.notice) $('chat-error').textContent = data.notice;
    renderState(data.state, { sync: false });
  } catch (error) {
    $('chat-error').textContent = '送出失敗：' + error.message;
  } finally {
    busy = false;
    $('send-button').disabled = false;
  }
});

$('chat-input').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    $('chat-form').requestSubmit();
  }
});

refresh(true);
setInterval(() => { if (!document.hidden && !busy) refresh(false); }, 4000);
</script>
</body>
</html>`;
}
