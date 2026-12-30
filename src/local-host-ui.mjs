// Self-contained local web page for the local host. No external scripts,
// fonts, images, or links are loaded; all API calls stay on this loopback
// origin and carry the per-run token in a custom header. The page shows the
// core write disclosure (first run and settings), one-click write disable,
// per-platform credential fields (password inputs, never echoed), life-loop
// settings, and the windowsill footprint view.
import { ERROR_CATEGORY_ADVICE, ERROR_CATEGORY_TITLES, ERROR_LABELS, ERROR_REMINDER } from './safe-errors.mjs';
import { BUDGET_DEFAULTS, BUDGET_LIMITS, BUDGET_THRESHOLDS } from './host/budget.mjs';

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
  const safeErrorReminder = safeInlineScriptJson(ERROR_REMINDER);
  const safeErrorTitles = safeInlineScriptJson(ERROR_CATEGORY_TITLES);
  const safeErrorAdvice = safeInlineScriptJson(ERROR_CATEGORY_ADVICE);
  const safeErrorLabels = safeInlineScriptJson(ERROR_LABELS);
  const safeBudgetDefaults = safeInlineScriptJson(BUDGET_DEFAULTS);
  const safeBudgetLimits = safeInlineScriptJson(BUDGET_LIMITS);
  const safeBudgetThresholds = safeInlineScriptJson(BUDGET_THRESHOLDS);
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
  h2 { font-size: 1rem; margin: 0 0 10px; }
  h3 { font-size: .95rem; margin: 14px 0 8px; }
  .pill { display: inline-block; padding: 3px 10px; border-radius: 999px; border: 1px solid var(--line); font-size: .85rem; color: var(--muted); }
  .pill.awake { color: #23613b; border-color: #9bc9ad; }
  .pill.sleeping { color: var(--danger); border-color: #d69b9b; }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 14px; margin-bottom: 14px; }
  .row { display: flex; flex-wrap: wrap; gap: 10px; align-items: flex-end; }
  label { display: flex; flex-direction: column; gap: 4px; font-size: .88rem; color: var(--muted); flex: 1 1 170px; }
  input, select, textarea, button { font: inherit; color: inherit; }
  input, select, textarea { width: 100%; padding: 8px 10px; border: 1px solid var(--line); border-radius: 9px; background: var(--bg); }
  input:disabled, textarea:disabled { opacity: .65; }
  textarea { resize: vertical; min-height: 46px; }
  button { padding: 8px 14px; border: 1px solid var(--accent); border-radius: 9px; background: var(--accent); color: #fff; cursor: pointer; }
  button.secondary { background: transparent; color: var(--accent); }
  button.danger { border-color: var(--danger); background: var(--danger); }
  button:disabled { opacity: .55; cursor: not-allowed; }
  .hint { color: var(--muted); font-size: .85rem; margin: 8px 0 0; }
  .warning { border-left: 3px solid var(--accent-2); padding-left: 10px; color: var(--muted); font-size: .88rem; }
  .disclosure { border: 1px solid var(--accent-2); border-radius: 10px; padding: 10px 12px; background: color-mix(in srgb, var(--card) 92%, var(--accent-2) 8%); }
  .disclosure ul { margin: 4px 0 8px 18px; padding: 0; }
  .disclosure p { margin: 4px 0; }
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
  .item { border-top: 1px solid var(--line); padding: 8px 0; }
  .item:first-child { border-top: 0; }
  .tag { display: inline-block; font-size: .75rem; border: 1px solid var(--line); border-radius: 999px; padding: 1px 8px; margin-right: 6px; color: var(--muted); }
  .small { font-size: .85rem; color: var(--muted); overflow-wrap: anywhere; }
  details.guide { margin-top: 6px; font-size: .85rem; color: var(--muted); }
  details.guide summary { cursor: pointer; color: var(--accent); }
  .draft { border: 1px solid var(--line); border-radius: 10px; padding: 8px 10px; margin-top: 8px; }
  .duoer { display: flex; gap: 14px; align-items: center; }
  .duoer video { width: 180px; max-width: 45vw; aspect-ratio: 1; object-fit: cover; border-radius: 14px; border: 1px solid var(--line); background: var(--bg); }
  @media (max-width: 560px) { .duoer { flex-direction: column; align-items: flex-start; } .duoer video { width: 220px; max-width: 80vw; } }
</style>
</head>
<body>
<main>
  <header>
    <div>
      <h1>陪伴角色｜本機私人通道</h1>
      <div class="hint">只綁在這台電腦的 127.0.0.1。平台讀取需要你自己填入憑據；平台寫入預設開啟（先待確認），可隨時一鍵關閉。</div>
    </div>
    <span id="status-pill" class="pill">載入中…</span>
  </header>
  <section class="card duoer" aria-label="朵兒">
    <video id="duoer-video" src="/assets/host-character-idle.mp4" poster="/assets/host-character-8bit.webp" muted loop playsinline preload="metadata" aria-label="朵兒坐在視窗邊微笑揮手、晃著小腳"></video>
    <div><h2>朵兒</h2><p class="hint">她坐在小視窗邊陪你。動畫只在本機載入；系統開啟減少動態效果時會自動停播，改顯示靜態形象圖。</p></div>
  </section>
  <section id="identity-banner" class="card hidden" role="status">
    <p id="identity-banner-text">提醒：目前對話對象為 AI 程式，並非真人。</p>
    <div class="row spaced">
      <button id="identity-dismiss" type="button" class="secondary">我知道了，先收起</button>
      <span class="hint">可在下方設定關閉這類提醒；關閉後就不會再主動顯示。</span>
    </div>
  </section>
  <section id="first-run-card" class="card hidden">
    <h2 id="first-run-title">平台寫入告知</h2>
    <div id="first-run-disclosure" class="disclosure"></div>
    <div class="row spaced">
      <button id="ack-first-run" type="button">我已看過並了解</button>
      <button id="disable-first-run" type="button" class="danger">一鍵關閉平台寫入</button>
    </div>
    <p class="hint">不看也可以先關閉：關閉後會保存，重新啟動仍保持關閉。</p>
  </section>

  <section id="sleep-banner" class="card">
    <h2>角色正在睡覺</h2>
    <p id="sleep-text" class="warning"></p>
    <div class="row">
      <button id="wake-button" type="button">叫醒／重新連線</button>
      <span class="hint">模型額度恢復，或換成本機模型後，醒來會先報平安。睡眠期間不醒來、不抓取、不發文、不主動留言。</span>
    </div>
  </section>

  <section class="card">
    <h2>私人聊天</h2>
    <div id="messages" aria-live="polite"></div>
    <form id="chat-form">
      <textarea id="chat-input" rows="2" maxlength="4000" placeholder="想跟角色說什麼？" aria-label="聊天訊息"></textarea>
      <button id="send-button" type="submit">送出</button>
    </form>
    <div id="chat-error" class="error"></div>
    <div id="pricing-actions" class="row spaced"></div>
    <p class="hint">角色會依人設作息與分享欲主動留言；久沒聯絡時會克制地關心，不會洗版。睡眠期間不會回覆，也不會發文或編造內容。</p>
    <p id="last-push" class="hint">尚未有通知。</p>
  </section>

  <section id="usage-card" class="card">
    <h2>模型用量與預算煞車</h2>
    <p id="usage-level" class="pill">載入中…</p>
    <p id="usage-summary" class="hint"></p>
    <div id="usage-limits"></div>
    <div id="usage-models"></div>
    <p id="usage-free" class="hint"></p>
    <p id="usage-note" class="hint"></p>
  </section>

  <details class="card" open>
    <summary class="summary">設定（模型、平台寫入、生活閉環、平台憑據）</summary>
    <div class="spacer"></div>

    <h3>模型與撒嬌</h3>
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

    <h3>模型預算煞車（預設開啟，可調）</h3>
    <div class="row">
      <label class="check"><input id="budget-enabled" type="checkbox" checked> 開啟預算煞車（預設開啟；80% 精簡、100% 睡眠）</label>
    </div>
    <div class="row">
      <label>每日 Token 上限（留空＝不設）
        <input id="budget-daily-tokens" type="number" min="${BUDGET_LIMITS.dailyTokens.min}" max="${BUDGET_LIMITS.dailyTokens.max}" step="1" placeholder="預設 ${BUDGET_DEFAULTS.dailyTokens}">
      </label>
      <label>每月 Token 上限（留空＝不設）
        <input id="budget-monthly-tokens" type="number" min="${BUDGET_LIMITS.monthlyTokens.min}" max="${BUDGET_LIMITS.monthlyTokens.max}" step="1" placeholder="預設 ${BUDGET_DEFAULTS.monthlyTokens}">
      </label>
    </div>
    <div class="row">
      <label>每日金額上限（預算貨幣，留空＝不設）
        <input id="budget-daily-usd" type="number" min="${BUDGET_LIMITS.dailyUsd.min}" max="${BUDGET_LIMITS.dailyUsd.max}" step="0.01" placeholder="留空＝不設">
      </label>
      <label>每月金額上限（預算貨幣，留空＝不設）
        <input id="budget-monthly-usd" type="number" min="${BUDGET_LIMITS.monthlyUsd.min}" max="${BUDGET_LIMITS.monthlyUsd.max}" step="0.01" placeholder="留空＝不設">
      </label>
    </div>
    <div class="row">
      <label>顯示／預算貨幣
        <select id="budget-display-currency">
          <option value="USD">USD 美元</option>
          <option value="TWD">TWD 新台幣</option>
          <option value="SGD">SGD 新加坡幣</option>
        </select>
      </label>
      <label>手動匯率（1 美元換多少預算貨幣，留空＝未填）
        <input id="budget-manual-fx" type="number" min="0" step="0.0001" placeholder="例如 32.5">
      </label>
    </div>
    <div class="row">
      <label>手動估價：輸入單價（美元／每百萬 Token，留空＝未填）
        <input id="budget-manual-price-input" type="number" min="0" step="0.0001" placeholder="未知模型才需要填">
      </label>
      <label>手動估價：輸出單價（美元／每百萬 Token）
        <input id="budget-manual-price-output" type="number" min="0" step="0.0001" placeholder="與輸入單價一起填">
      </label>
    </div>
    <p class="hint">貨幣只影響顯示與金額上限判斷；匯率第一階段只用手動填寫，不連外部匯率服務。未知模型沒有通用預設價：啟用金額上限但缺單價或匯率時，會先暫停並給一鍵退路。</p>
    <div class="row spaced">
      <label class="check"><input id="budget-disable-confirm" type="checkbox"> 我了解關閉預算煞車後，模型用量不再受限，額度可能失控並產生服務商費用</label>
    </div>
    <p class="hint">預設開啟：每日 ${BUDGET_DEFAULTS.dailyTokens} Token、每月 ${BUDGET_DEFAULTS.monthlyTokens} Token；四項上限都可在這裡調整，留空表示不設該項。用量達任一上限 ${BUDGET_THRESHOLDS.compactPercent}% 進入精簡模式（減少上下文、縮短回覆、暫停主動聯繫與平台抓取，聊天照常）；達 ${BUDGET_THRESHOLDS.sleepPercent}% 進入睡眠（停止模型呼叫，寫死台詞「我餓到無法動了，去睡覺囉」，不發文，恢復後醒來報平安）。本機模型免費，不計入煞車；關閉前需先勾選上面的風險確認。</p>

    <h3>平台寫入</h3>
    <div id="write-status" class="warning"></div>
    <div class="spacer"></div>
    <div id="settings-disclosure" class="disclosure"></div>
    <div class="row spaced">
      <button id="disable-writes" type="button" class="danger">一鍵關閉平台寫入</button>
      <label class="check"><input id="enable-confirm" type="checkbox"> 我已重新看過上面告知，了解費用與風險</label>
      <button id="enable-writes" type="button" disabled>重新啟用平台寫入</button>
    </div>
    <div class="row spaced">
      <label>寫入模式
        <select id="write-mode">
          <option value="pending">pending：先列草稿，等我確認才送出</option>
          <option value="auto">auto：自動送出（仍受每日上限與風控熔斷限制）</option>
        </select>
      </label>
    </div>
    <p class="hint">沒有憑據的平台不會寫入。寫入結果不明時永不自動重發，請人工核對。</p>
    <div id="draft-list"></div>

    <h3>生活閉環</h3>
    <div class="row">
      <label>主動聯繫頻率（永遠開啟，只能調節制程度）
        <select id="proactive-frequency">
          <option value="restraint">節制（每日最多 1 次、最短 12 小時）</option>
          <option value="standard">標準（每日最多 3 次、最短 4 小時）</option>
          <option value="active">積極（每日最多 6 次、最短 90 分鐘）</option>
        </select>
      </label>
    </div>
    <h3>主動聯繫、分享與作息（全部可調）</h3>
    <div class="row">
      <label>時區（預設自動抓取作業系統／瀏覽器時區；所有時間判斷依此時區）
        <select id="timezone"></select>
      </label>
    </div>
    <p id="timezone-status" class="hint">時區預設會自動抓取這台電腦或瀏覽器的時區；抓不到時請從下拉清單選擇，不會自行猜。</p>
    <div class="row">
      <label>安靜時段開始
        <input id="life-proactive-quiet-start" type="time" value="22:30">
      </label>
      <label>安靜時段結束
        <input id="life-proactive-quiet-end" type="time" value="07:30">
      </label>
      <label>主動聯繫每日上限（留空＝依頻率）
        <input id="life-proactive-daily-limit" type="number" min="1" max="50" step="1" placeholder="留空＝依頻率">
      </label>
    </div>
    <div class="row">
      <label>主動聯繫最短間隔（分鐘；留空＝依頻率）
        <input id="life-proactive-min-interval" type="number" min="0" max="10080" step="0.5" placeholder="留空＝依頻率">
      </label>
      <label>主動聯繫冷卻（分鐘；留空＝依頻率）
        <input id="life-proactive-cooldown" type="number" min="0" max="10080" step="0.5" placeholder="留空＝依頻率">
      </label>
      <label>久未互動幾小時後關心
        <input id="life-proactive-long-silence" type="number" min="1" max="720" step="1">
      </label>
      <label>未回覆幾小時後視為忽略
        <input id="life-proactive-ignore-after" type="number" min="1" max="720" step="1">
      </label>
    </div>
    <div class="row">
      <label>分享門檻（0–100）
        <input id="life-share-threshold" type="number" min="0" max="100" step="1">
      </label>
      <label>記錄門檻（0–100，不能高於分享門檻）
        <input id="life-share-record-threshold" type="number" min="0" max="100" step="1">
      </label>
      <label>同主題冷卻天數
        <input id="life-share-topic-cooldown" type="number" min="0" max="365" step="0.5">
      </label>
    </div>
    <div class="row">
      <label>清醒時間窗（每行一個，格式 09:00-11:30）
        <textarea id="life-wake-windows" rows="2" placeholder="09:00-11:30&#10;19:00-22:00"></textarea>
      </label>
      <label>每個時間窗最多醒來次數
        <input id="life-wake-max-per-window" type="number" min="1" max="20" step="1">
      </label>
      <label>每日最多醒來次數
        <input id="life-wake-max-per-day" type="number" min="1" max="50" step="1">
      </label>
      <label>避開整點分鐘數（0–25）
        <input id="life-wake-avoid-top" type="number" min="0" max="25" step="1">
      </label>
      <label>整窗跳過機率（0–1）
        <input id="life-wake-skip-chance" type="number" min="0" max="1" step="0.05">
      </label>
    </div>
    <div class="row">
      <label>每次醒來每平台最多處理則數
        <input id="life-fetch-per-platform" type="number" min="1" max="200" step="1">
      </label>
      <label>YouTube 搜尋關鍵字上限
        <input id="life-fetch-youtube-search-keywords" type="number" min="0" max="20" step="1">
      </label>
      <label>YouTube 每個關鍵字結果數
        <input id="life-fetch-youtube-results" type="number" min="1" max="50" step="1">
      </label>
      <label>YouTube 訂閱影片上限
        <input id="life-fetch-youtube-subscription-videos" type="number" min="0" max="50" step="1">
      </label>
    </div>
    <div class="row">
      <label>每支 YouTube 影片留言上限
        <input id="life-fetch-youtube-comments-per-video" type="number" min="0" max="20" step="1">
      </label>
      <label>每輪讀留言的影片上限
        <input id="life-fetch-youtube-max-videos-comments" type="number" min="0" max="20" step="1">
      </label>
      <label>YouTube 每日配額單位上限
        <input id="life-fetch-youtube-daily-units" type="number" min="1" max="10000" step="1">
      </label>
      <label>YouTube 每日搜尋上限
        <input id="life-fetch-youtube-daily-searches" type="number" min="1" max="100" step="1">
      </label>
    </div>
    <div class="row">
      <label>X 追蹤帳號上限
        <input id="life-fetch-x-tracked" type="number" min="0" max="100" step="1">
      </label>
      <label>X 關鍵字上限
        <input id="life-fetch-x-keywords" type="number" min="0" max="100" step="1">
      </label>
      <label>Meta 每平台上限
        <input id="life-fetch-meta-per-platform" type="number" min="0" max="100" step="1">
      </label>
    </div>
    <div class="row">
      <label>短期記憶保留天數
        <input id="life-memory-short-retention" type="number" min="1" max="3650" step="1">
      </label>
      <label>短期記憶召回上限
        <input id="life-memory-short-recall" type="number" min="1" max="50" step="1">
      </label>
      <label>長期記憶最多筆數
        <input id="life-memory-long-entries" type="number" min="1" max="10000" step="1">
      </label>
      <label>長期記憶召回上限
        <input id="life-memory-long-recall" type="number" min="1" max="50" step="1">
      </label>
      <label>日記保留天數
        <input id="life-memory-diary-retention" type="number" min="1" max="3650" step="1">
      </label>
      <label>日記召回上限
        <input id="life-memory-diary-recall" type="number" min="1" max="50" step="1">
      </label>
    </div>
    <div class="row">
      <label>記憶衰減半衰期（天，大於 0）
        <input id="life-memory-decay-half-life" type="number" min="0" max="3650" step="any">
      </label>
      <label>記憶最低權重（大於 0，最多 1）
        <input id="life-memory-decay-min-weight" type="number" min="0" max="1" step="any">
      </label>
      <label>釘選記憶權重（大於 0，最多 1）
        <input id="life-memory-pin-weight" type="number" min="0" max="1" step="any">
      </label>
    </div>
    <div class="row">
      <label>待完成預約上限
        <input id="life-appointments-max-pending" type="number" min="1" max="20" step="1">
      </label>
      <label>預約最短間隔（分鐘）
        <input id="life-appointments-min-interval" type="number" min="0" max="1440" step="1">
      </label>
      <label>每平台每日發文上限
        <input id="life-writes-platform-limit" type="number" min="0" max="50" step="1">
      </label>
      <label>每日總發文上限
        <input id="life-writes-total-limit" type="number" min="0" max="100" step="1">
      </label>
    </div>
    <details class="guide">
      <summary>口味權重（進階，通常不用改；數值說明見 docs/persona/README.md）</summary>
      <div class="row">
        <label>基本分（0–100）
          <input id="life-taste-base-score" type="number" min="0" max="100" step="1">
        </label>
        <label>喜歡關鍵字每次加分（0–100）
          <input id="life-taste-liked-keyword-bonus" type="number" min="0" max="100" step="1">
        </label>
        <label>喜歡關鍵字最多計次（1–20）
          <input id="life-taste-liked-keyword-max-matches" type="number" min="1" max="20" step="1">
        </label>
        <label>喜歡帳號加分（0–100）
          <input id="life-taste-liked-account-bonus" type="number" min="0" max="100" step="1">
        </label>
      </div>
      <div class="row">
        <label>主題分數倍率（0–100）
          <input id="life-taste-topic-score-step" type="number" min="0" max="100" step="1">
        </label>
        <label>主題分數下限（-100–0）
          <input id="life-taste-topic-score-min" type="number" min="-100" max="0" step="1">
        </label>
        <label>主題分數上限（0–100）
          <input id="life-taste-topic-score-max" type="number" min="0" max="100" step="1">
        </label>
      </div>
      <div class="row">
        <label>分享慾望最高加分（0–100）
          <input id="life-taste-share-desire-bonus-max" type="number" min="0" max="100" step="1">
        </label>
        <label>心情最高加分（0–100）
          <input id="life-taste-mood-bonus-max" type="number" min="0" max="100" step="1">
        </label>
        <label>新鮮度最高加分（0–100）
          <input id="life-taste-freshness-bonus-max" type="number" min="0" max="100" step="1">
        </label>
        <label>新鮮度半衰期（天，0.01–365）
          <input id="life-taste-freshness-half-life-days" type="number" min="0.01" max="365" step="0.5">
        </label>
      </div>
      <div class="row">
        <label>按「喜歡」時心情變化（-1–1）
          <input id="life-taste-response-mood-like" type="number" min="-1" max="1" step="0.05">
        </label>
        <label>按「不喜歡」時心情變化（-1–1）
          <input id="life-taste-response-mood-dislike" type="number" min="-1" max="1" step="0.05">
        </label>
        <label>忽略時心情變化（-1–1）
          <input id="life-taste-response-mood-ignore" type="number" min="-1" max="1" step="0.05">
        </label>
      </div>
      <div class="row">
        <label>按「喜歡」時主題分數變化（-10–10）
          <input id="life-taste-response-topic-like" type="number" min="-10" max="10" step="0.5">
        </label>
        <label>按「不喜歡」時主題分數變化（-10–10）
          <input id="life-taste-response-topic-dislike" type="number" min="-10" max="10" step="0.5">
        </label>
        <label>忽略時主題分數變化（-10–10）
          <input id="life-taste-response-topic-ignore" type="number" min="-10" max="10" step="0.5">
        </label>
      </div>
    </details>
    <div class="row spaced">
      <label class="check"><input id="life-recall-shortTerm" type="checkbox"> 聊天時召回短期記憶</label>
      <label class="check"><input id="life-recall-longTerm" type="checkbox"> 聊天時召回長期記憶</label>
      <label class="check"><input id="life-recall-diary" type="checkbox"> 聊天時召回日記</label>
    </div>
    <div class="row">
      <label>喜歡的關鍵字（逗號或換行分隔）
        <textarea id="taste-liked-keywords" rows="2"></textarea>
      </label>
      <label>不喜歡的關鍵字
        <textarea id="taste-disliked-keywords" rows="2"></textarea>
      </label>
    </div>
    <div class="row">
      <label>喜歡的帳號
        <textarea id="taste-liked-accounts" rows="2"></textarea>
      </label>
      <label>不喜歡的帳號
        <textarea id="taste-disliked-accounts" rows="2"></textarea>
      </label>
    </div>
    <div class="row spaced">
      <label class="check"><input id="push-browser" type="checkbox"> 允許瀏覽器系統通知（只送摘要；需瀏覽器同意）</label>
    </div>
    <div class="row">
      <label>Email 通知欄位（未實作，不會寄送）
        <input id="push-email" type="email" placeholder="只保留欄位，未實作" disabled>
      </label>
      <label>Webhook 通知欄位（未實作，不會外送）
        <input id="push-webhook" type="url" placeholder="只保留欄位，未實作" disabled>
      </label>
    </div>
    <p class="hint">推送預設只在本機網頁顯示；Email 與 Webhook 只保留欄位並標示未實作，不啟用外部服務。</p>

    <h3>求助資源與 AI 身分提醒</h3>
    <div class="row">
      <label>心理危機求助資源地區
        <select id="wellbeing-region">
          <option value="taiwan">台灣（安心專線 1925、生命線 1995、張老師 1980、立即危險 110／119）</option>
          <option value="hongkong">香港</option>
          <option value="japan">日本</option>
          <option value="us">美國</option>
          <option value="uk">英國</option>
          <option value="international">其他地區</option>
        </select>
      </label>
      <label class="check"><input id="identity-reminder-enabled" type="checkbox" checked> 顯示 AI 身分提醒橫幅（預設開啟）</label>
    </div>
    <p id="identity-reminder-consequence" class="hint warning">關閉後，首次啟動、連續對話滿 3 小時或 50 則、以及你問起身分或要求排他承諾時，畫面都不會再顯示 AI 身分提醒；請自行留意對話對象是 AI 程式，並非真人。</p>
    <p class="hint">偵測到心理危機語句時，只在本機用規則判斷，不呼叫模型，也不把該訊息送去第三方；會顯示非角色扮演的支持訊息與當地求助資源。</p>
    <h3>平台設定</h3>
    <div class="row">
      <label>X 每日費用上限（美元；大於 0 才啟用 X，預設 0 關閉）
        <input id="x-budget" type="number" min="0" step="0.01" value="0">
      </label>
    </div>
    <div class="row">
      <label>X 一般貼文成本（美元／次）
        <input id="x-cost-post" type="number" min="0.001" max="1000" step="0.001" value="0.015">
      </label>
      <label>X 一般回覆成本（美元／次）
        <input id="x-cost-reply" type="number" min="0.001" max="1000" step="0.001" value="0.015">
      </label>
      <label>X 按讚成本（美元／次）
        <input id="x-cost-like" type="number" min="0.001" max="1000" step="0.001" value="0.015">
      </label>
    </div>
    <div class="row">
      <label>X 含連結貼文成本（美元／次）
        <input id="x-cost-post-url" type="number" min="0.001" max="1000" step="0.001" value="0.2">
      </label>
      <label>X 含連結回覆成本（美元／次）
        <input id="x-cost-reply-url" type="number" min="0.001" max="1000" step="0.001" value="0.2">
      </label>
    </div>
    <p class="hint">五項 X 成本都必須大於等於 0.001 美元，避免設成 0 後失去費用上限。</p>
    <div class="row">
      <label>YouTube 搜尋關鍵字（每行一個，最多 2 個）
        <textarea id="youtube-keywords" rows="2"></textarea>
      </label>
      <label>X 關鍵字搜尋（每行一個，最多 10 個）
        <textarea id="x-keywords" rows="2"></textarea>
      </label>
    </div>
    <div class="row">
      <label>X 追蹤帳號的數字 ID（每行一個，最多 10 個）
        <textarea id="x-tracked" rows="2"></textarea>
      </label>
    </div>
    <div class="row">
      <label>Facebook 粉專 ID
        <input id="facebook-page-id" type="text" inputmode="numeric" placeholder="只填你管理的粉專數字 ID">
      </label>
      <label>Instagram 商業帳號 ID
        <input id="instagram-account-id" type="text" inputmode="numeric" placeholder="只支援商業或創作者帳號">
      </label>
      <label>Threads 帳號 ID
        <input id="threads-account-id" type="text" inputmode="numeric" placeholder="只填已授權的 Threads 帳號">
      </label>
    </div>
    <p class="hint">個人 Facebook／Instagram 帳號不支援，程式會明確拒絕；YouTube 字幕拿不到時只讀標題、簡介與留言並標示。</p>

    <h3>平台憑據（只存在本機 .env，權限 0600，不會回顯或寫進狀態檔）</h3>
    <div class="row">
      <label>YouTube API key
        <input id="cred-youtubeApiKey" type="password" autocomplete="off">
      </label>
      <label>YouTube 短期 access token（選填）
        <input id="cred-youtubeAccessToken" type="password" autocomplete="off">
      </label>
    </div>
    <div class="row">
      <label>YouTube OAuth Client ID
        <input id="cred-youtubeClientId" type="password" autocomplete="off">
      </label>
      <label>YouTube OAuth Client Secret
        <input id="cred-youtubeClientSecret" type="password" autocomplete="off">
      </label>
      <label>YouTube OAuth Refresh Token
        <input id="cred-youtubeRefreshToken" type="password" autocomplete="off">
      </label>
    </div>
    <details class="guide"><summary>YouTube 憑據怎麼拿？（白話說明）</summary>
      <p>到 Google Cloud Console 建立專案並啟用 YouTube Data API v3，建立 API key 後貼到上面。API key 是長期的，但只能讀公開資料。</p>
      <p>要讀自己的頻道、訂閱清單與訂閱新影片，需在 Google Cloud 設定 OAuth 同意畫面（外部，測試時把自己加進測試使用者），建立「網頁應用程式」OAuth 用戶端，redirect 設為本機的 localhost:8080（http），再把 Client ID、Client Secret 貼上，並用 Google OAuth Playground 取得 refresh token（scope 可用 youtube.readonly 或 youtube.force-ssl）。三者齊全時會用官方 oauth2.googleapis.com 端點自動換新存取權杖。</p>
      <p>費用與配額：免費，但每天搜尋上限 100 次、其他呼叫合計 10000 units（太平洋時間午夜重置）；搜尋 1 次成本 1 unit，讀影片／頻道／留言各 1 unit，新增或回覆留言 50 units。需要更多配額要向 YouTube 官方填表申請。</p>
      <p>權杖到期：API key 長期；access token 約 1 小時；外部未發布應用的 refresh token 約 7 天，發布驗證後較長。權杖被撤銷、6 個月未用或改密碼會失效。常見失敗：API 未啟用、配額用完、測試使用者未加入、401 權杖過期。只貼短期 access token 過期後會讀不到，需重新取得。</p>
      <p>官方連結：<a href="https://developers.google.com/youtube/v3/getting-started" target="_blank" rel="noopener noreferrer">YouTube Data API 入門</a>、<a href="https://developers.google.com/youtube/v3/registering_an_application" target="_blank" rel="noopener noreferrer">建立專案與 API key</a>、<a href="https://console.cloud.google.com/" target="_blank" rel="noopener noreferrer">Google Cloud Console</a>、<a href="https://developers.google.com/workspace/guides/configure-oauth-consent" target="_blank" rel="noopener noreferrer">設定 OAuth 同意畫面</a>、<a href="https://developers.google.com/youtube/v3/guides/auth/server-side-web-apps" target="_blank" rel="noopener noreferrer">伺服器端 OAuth</a>、<a href="https://developers.google.com/youtube/v3/determine_quota_cost" target="_blank" rel="noopener noreferrer">配額成本</a>、<a href="https://support.google.com/youtube/contact/yt_api_form" target="_blank" rel="noopener noreferrer">YouTube 配額申請表</a>。</p>
    </details>
    <div class="row">
      <label>X Bearer Token
        <input id="cred-xBearerToken" type="password" autocomplete="off">
      </label>
      <label>X OAuth Client ID
        <input id="cred-xClientId" type="password" autocomplete="off">
      </label>
    </div>
    <div class="row">
      <label>X OAuth Client Secret
        <input id="cred-xClientSecret" type="password" autocomplete="off">
      </label>
      <label>X OAuth Refresh Token
        <input id="cred-xRefreshToken" type="password" autocomplete="off">
      </label>
    </div>
    <details class="guide"><summary>X 憑據怎麼拿？（白話說明）</summary>
      <p>到 X 開發者 console 建立 App，把 Bearer Token 貼到上面可讀公開搜尋；若要讀追蹤帳號時間線或使用使用者權杖，需在 App 開啟 OAuth 2.0 Client ID/Secret、redirect 設為本機的 127.0.0.1（http）、scope 包含 tweet.read、users.read、follows.read、offline.access（要發文再加 tweet.write、like.write），用 OAuth 2.0 加 PKCE 取得 refresh token。這一步對一般使用者較難，可請熟悉的朋友協助，或只用 Bearer 讀公開內容。</p>
      <p>費用與方案：X 目前按用量計費、需在 console 買 credits，並在上面填「X 每日費用上限」大於 0 才會啟用（預設 0 完全關閉）。官方定價頁列讀取每貼文約 $0.005、使用者資料 $0.010、追蹤名單 $0.010、按讚／靜音／封鎖名單 $0.001；清單（List）讀取 $0.005。發文或回覆一般約 $0.015、文字含連結約 $0.200（預估，可在上方平台設定調整），按讚約 $0.015；讀自己的內容每項 $0.001。新用戶首次買 $20 credits 等優惠與到期規則以官方為準。舊的 developer.x.com 方案頁與新版按用量頁面說法不一致，以 console 為準。某些端點可能需要較高方案，權限不足時會回 403。</p>
      <p>權杖到期：Bearer 長期；OAuth2 使用者 access token 約 2 小時，refresh token 需要 offline.access 才會有。OAuth 1.0a 金鑰新 App 已停用，不要使用。常見失敗：401 憑據錯或被撤銷；403 權限不足或方案未開放；429 超速率或 credits 不足；沒填每日上限會維持關閉。</p>
      <p>官方連結：<a href="https://console.x.com" target="_blank" rel="noopener noreferrer">X 開發者 Console</a>、<a href="https://docs.x.com" target="_blank" rel="noopener noreferrer">X API 文件</a>、<a href="https://docs.x.com/x-api/getting-started/getting-access" target="_blank" rel="noopener noreferrer">取得存取權</a>、<a href="https://docs.x.com/resources/fundamentals/developer-apps" target="_blank" rel="noopener noreferrer">開發者 App</a>、<a href="https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code" target="_blank" rel="noopener noreferrer">OAuth 2.0 Authorization Code</a>、<a href="https://docs.x.com/x-api/getting-started/pricing" target="_blank" rel="noopener noreferrer">官方定價</a>、<a href="https://docs.x.com/x-api/fundamentals/rate-limits" target="_blank" rel="noopener noreferrer">速率限制</a>、<a href="https://docs.x.com/x-api/getting-started/free-credits" target="_blank" rel="noopener noreferrer">免費 credits</a>。</p>
    </details>
    <div class="row">
      <label>Meta 粉專 Page Token
        <input id="cred-metaFacebookPageToken" type="password" autocomplete="off">
      </label>
      <label>Meta Instagram 存取權杖
        <input id="cred-metaInstagramAccessToken" type="password" autocomplete="off">
      </label>
      <label>Meta Threads 存取權杖
        <input id="cred-metaThreadsAccessToken" type="password" autocomplete="off">
      </label>
    </div>
    <div class="row">
      <label>Meta 通用備援 Access Token（舊欄位）
        <input id="cred-metaAccessToken" type="password" autocomplete="off">
      </label>
    </div>
    <details class="guide"><summary>Meta 憑據怎麼拿？（白話說明）</summary>
      <p>到 Meta for Developers 建立 App，依官方文件完成粉專、Instagram 商業帳號或 Threads 的授權，取得長期權杖後分別貼到上面。粉專權限需要 pages_read_engagement（官方兩處文件寫法略不同，以 App 審查頁顯示為準）；Instagram 需要 instagram_business_basic；Threads 需要 threads_basic。個人 Facebook 動態與個人 Instagram 不支援，程式會直接明說拒絕。</p>
      <p>權限與審查：開發模式下只有 App 角色（最多 15 人）能讀；要給一般使用者用需通過 App Review，部分情況需要商業驗證。Instagram 只支援商業或創作者帳號且需連到粉專；Threads 需加入 Tester 或完成審查。</p>
      <p>費用與速率：Meta Graph API 沒有官方定價頁，只列速率限制：粉專 Page token 每 24 小時 4800 乘以有互動使用者數；IG／Threads 每 24 小時 4800 乘以曝光數（Threads 最低 10）。Instagram 每 24 小時最多 100 則 API 發文，Threads 每 24 小時最多 250 貼文、1000 回覆。本專案 Graph 版本用 v25.0（可用到 2028-07-29；官方最新已是 v27.0）。</p>
      <p>權杖到期：短期使用者權杖數小時；長期使用者權杖約 60 天；粉專長期 Page token 無到期，但改密碼或撤銷會失效；IG 長期權杖 60 天可更新；Threads 長期權杖 60 天、至少 24 小時後才能更新，60 天未更新就過期。常見失敗：401／190 權杖過期；403 權限不足或開發模式非角色；讀不到粉專通常是沒有管理權；IG 非商業／創作者或未連粉專；Threads 非 Tester 或未完成審查；錯誤碼 4／17／32 是速率限制。</p>
      <p>官方連結：<a href="https://developers.facebook.com/apps" target="_blank" rel="noopener noreferrer">Meta 開發者 App</a>、<a href="https://developers.facebook.com/documentation/development/register" target="_blank" rel="noopener noreferrer">註冊開發者</a>、<a href="https://developers.facebook.com/documentation/development/create-an-app" target="_blank" rel="noopener noreferrer">建立 App</a>、<a href="https://developers.facebook.com/docs/graph-api/overview" target="_blank" rel="noopener noreferrer">Graph API 總覽</a>、<a href="https://developers.facebook.com/docs/graph-api/overview/rate-limiting" target="_blank" rel="noopener noreferrer">速率限制</a>、<a href="https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived" target="_blank" rel="noopener noreferrer">長期權杖</a>、<a href="https://developers.facebook.com/docs/development/build-and-test/app-modes" target="_blank" rel="noopener noreferrer">App 模式</a>、<a href="https://developers.facebook.com/docs/graph-api/overview/access-levels" target="_blank" rel="noopener noreferrer">存取層級</a>、<a href="https://developers.facebook.com/documentation/resp-plat-initiatives/individual-processes/app-review" target="_blank" rel="noopener noreferrer">App Review</a>、<a href="https://developers.facebook.com/documentation/development/release/business-verification" target="_blank" rel="noopener noreferrer">商業驗證</a>、<a href="https://developers.facebook.com/documentation/instagram-platform/overview" target="_blank" rel="noopener noreferrer">Instagram 平台</a>、<a href="https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/business-login" target="_blank" rel="noopener noreferrer">IG 商業登入</a>、<a href="https://developers.facebook.com/documentation/instagram-platform/create-an-instagram-app" target="_blank" rel="noopener noreferrer">建立 IG App</a>、<a href="https://developers.facebook.com/docs/threads/get-started" target="_blank" rel="noopener noreferrer">Threads 入門</a>、<a href="https://developers.facebook.com/documentation/threads/overview" target="_blank" rel="noopener noreferrer">Threads 總覽</a>、<a href="https://developers.facebook.com/documentation/threads/get-started/long-lived-tokens" target="_blank" rel="noopener noreferrer">Threads 長期權杖</a>、<a href="https://developers.facebook.com/docs/graph-api/changelog" target="_blank" rel="noopener noreferrer">Graph API 更新紀錄</a>。</p>
    </details>

    <h3>表達豐富化（稱呼、隨筆、貼圖、二級審核、多實例）</h3>
    <div class="row">
      <label>稱呼（也可在聊天說「叫我○○」）
        <input id="nickname-value" type="text" maxlength="20" autocomplete="off" placeholder="尚未設定">
      </label>
      <label>稱呼回顧間隔（天）
        <input id="nickname-interval-days" type="number" min="1" max="365" step="1">
      </label>
      <label class="check"><input id="nickname-review-enabled" type="checkbox"> 開啟稱呼回顧提醒</label>
    </div>
    <div class="row">
      <label class="check"><input id="reply-review-enabled" type="checkbox"> 平台回覆／留言草稿送二級審核（預設開啟）</label>
      <label>二級審核逾時（分鐘）
        <input id="reply-review-timeout" type="number" min="1" max="43200" step="1">
      </label>
    </div>
    <div class="row">
      <label>新增隨筆（只存本機，保留 90 天）
        <textarea id="note-text" rows="2" placeholder="睡前想到的一句話"></textarea>
      </label>
      <button id="add-note" type="button" class="secondary">記下隨筆</button>
    </div>
    <div class="row">
      <label>新增貼圖檔案路徑（本機檔案，或填檔名與 base64）
        <input id="sticker-source" type="text" placeholder="/path/to/happy_smile.png" autocomplete="off">
      </label>
      <label>情緒標籤
        <select id="sticker-emotion">
          <option value="">依檔名判斷</option>
          <option value="happy">開心</option>
          <option value="sad">難過</option>
          <option value="angry">生氣</option>
          <option value="surprised">驚訝</option>
          <option value="love">喜歡</option>
          <option value="tired">累了</option>
          <option value="neutral">平常</option>
        </select>
      </label>
      <button id="add-sticker" type="button" class="secondary">加入貼圖</button>
    </div>
    <div id="sticker-list" class="hint"></div>
    <div class="row">
      <label>實例（各自獨立的記憶、日記、預算與設定）
        <select id="profile-select"></select>
      </label>
      <label>新實例 ID
        <input id="profile-new-id" type="text" placeholder="例如 daughter2" autocomplete="off">
      </label>
      <button id="create-profile" type="button" class="secondary">建立實例</button>
      <button id="switch-profile" type="button" class="secondary">切換實例</button>
    </div>
    <div class="row">
      <button id="export-memory-json" type="button" class="secondary">匯出記憶 JSON</button>
      <button id="export-memory-md" type="button" class="secondary">匯出記憶 Markdown</button>
      <label>匯入記憶（JSON 或 Markdown）
        <textarea id="memory-import-text" rows="2" placeholder="貼上先前匯出的內容"></textarea>
      </label>
      <button id="import-memory" type="button" class="secondary">匯入記憶</button>
    </div>
    <div id="expression-status" class="hint"></div>

    <div class="row spaced">
      <button id="save-settings" type="button">儲存設定</button>
      <span id="settings-message" class="hint"></span>
    </div>
    <h3>連線自檢（不發文）</h3>
    <p class="hint">先儲存上面的憑據，再按平台按鈕測試。自檢只讀取、不發文、不建立留言或按讚；X 自檢只讀取 users/me，費用上限 US$0.010，會占用 X 每日預算。結果會用白話分成憑據錯誤、額度用完、權限不足、網路問題等類別。</p>
    <div class="row spaced">
      <button id="self-test-youtube" type="button" class="secondary">測試 YouTube 連線</button>
      <button id="self-test-x" type="button" class="secondary">測試 X 連線</button>
      <button id="self-test-meta" type="button" class="secondary">測試 Meta 連線</button>
    </div>
    <div id="self-test-result" class="hint"></div>
    <p class="hint warning spaced">費用提醒：本機模型免費、沒有額度，但需要你自己先安裝並開啟本機模型服務。雲端模型與 X 等平台可能有免費額度或按用量計費；用完或超量時，服務商可能要求你付款。這個宿主不會替你綁卡，也不會自動扣款，請自行到服務商網站確認。</p>
  </details>

  <section class="card">
    <h2>窗台足跡</h2>
    <div class="row">
      <label>看哪一天
        <input id="windowsill-date" type="date">
      </label>
      <button id="windowsill-prev" type="button" class="secondary">前一天</button>
      <button id="windowsill-next" type="button" class="secondary">後一天</button>
      <button id="windowsill-load" type="button">重新讀取</button>
    </div>
    <p id="windowsill-days" class="hint"></p>
    <p id="windowsill-quiet-hours" class="hint"></p>
    <div id="windowsill-view"></div>
    <h3>排一個本機預約（不排平台發文）</h3>
    <form id="appointment-form">
      <div class="row">
        <label>時間
          <input id="appointment-at" type="datetime-local">
        </label>
        <label>事項
          <select id="appointment-activity">
            <option value="browse">瀏覽（browse）</option>
            <option value="organize">整理（organize）</option>
            <option value="diary">寫日記（diary）</option>
            <option value="chat">聊天（chat）</option>
          </select>
        </label>
        <label>備註
          <input id="appointment-note" type="text" placeholder="選填">
        </label>
        <button type="submit">排入預約</button>
      </div>
    </form>
    <div id="appointment-message" class="error"></div>
  </section>

  <p class="foot">平台寫入預設開啟（pending：草稿先等你確認），可在設定一鍵關閉並持久保存。狀態保存在這台電腦上，重開會接續。金鑰只在本機使用，不會出現在這個頁面或狀態檔。</p>
</main>
<script${nonceAttr}>
const TOKEN = ${safeToken};
const ERROR_REMINDER = ${safeErrorReminder};
const ERROR_LABELS = ${safeErrorLabels};
const ERROR_TITLES = ${safeErrorTitles};
const ERROR_ADVICE = ${safeErrorAdvice};
const BUDGET_DEFAULTS = ${safeBudgetDefaults};
const BUDGET_LIMITS = ${safeBudgetLimits};
const BUDGET_THRESHOLDS = ${safeBudgetThresholds};
const ERROR_ADVICE_BY_TITLE = {
  [ERROR_TITLES.credentials]: ERROR_ADVICE.credentials,
  [ERROR_TITLES.permission]: ERROR_ADVICE.permission,
  [ERROR_TITLES.quota]: ERROR_ADVICE.quota,
  [ERROR_TITLES.network]: ERROR_ADVICE.network,
  [ERROR_TITLES.other]: ERROR_ADVICE.other,
};
function errorTitleFor(value) {
  if (typeof value === 'string' && ERROR_TITLES[value]) return ERROR_TITLES[value];
  if (typeof value === 'string' && Object.values(ERROR_TITLES).includes(value)) return value;
  return ERROR_TITLES.other;
}
function errorAdviceFor(value) {
  if (typeof value === 'string' && ERROR_ADVICE[value]) return ERROR_ADVICE[value];
  return ERROR_ADVICE_BY_TITLE[errorTitleFor(value)] || ERROR_ADVICE.other;
}
function appendErrorReminder(text) {
  const base = String(text || '').trim();
  if (!base) return ERROR_REMINDER;
  return base.includes(ERROR_REMINDER) ? base : base + '\\n' + ERROR_REMINDER;
}
function errorDisplayText(value, prefix) {
  const title = errorTitleFor(value);
  const advice = errorAdviceFor(value);
  const lead = typeof prefix === 'string' && prefix.trim() !== '' ? prefix.trim() + '：' : '';
  return appendErrorReminder(lead + title + '：' + advice);
}
function safeErrorText(error, prefix) {
  const info = error && error.safe ? error.safe : null;
  const code = info ? (info.category || info.title) : 'other';
  return errorDisplayText(code, prefix);
}
function showNotice(element, data) {
  if (!element) return;
  if (!data) {
    element.textContent = '';
    return;
  }
  const kind = data.noticeKind
    || (data.noticeCategory || data.errorCategory ? 'error' : 'info');
  if (kind === 'error') {
    element.textContent = errorDisplayText(
      data.noticeCategory || data.errorCategory || data.noticeTitle || 'other',
      data.noticePrefix || null,
    );
  } else {
    element.textContent = data.notice || data.message || '';
  }
  renderPricingActions(data.pricingGate);
}
function renderPricingActions(gate) {
  const box = $('pricing-actions');
  if (!box) return;
  box.textContent = '';
  const actions = gate && Array.isArray(gate.actions) ? gate.actions : [];
  for (const action of actions) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = action.label || action.id;
    button.addEventListener('click', async () => {
      if (action.id === 'token_only') {
        button.disabled = true;
        try {
          const data = await api('/api/budget/token-only', { method: 'POST', body: '{}' });
          showNotice($('chat-error'), data);
          renderState(data.state, { sync: true });
        } catch (error) {
          $('chat-error').textContent = safeErrorText(error, '改只開 Token 上限失敗');
        } finally { button.disabled = false; }
      } else {
        const target = action.id === 'manual_fx' ? 'budget-manual-fx' : 'budget-manual-price-input';
        const field = $(target);
        if (field) { field.scrollIntoView({ behavior: 'smooth', block: 'center' }); field.focus(); }
      }
    });
    box.appendChild(button);
  }
}
const $ = (id) => document.getElementById(id);
{ const v = $('duoer-video'); if (v && v.play && !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) { const played = v.play(); if (played && played.catch) played.catch(() => {}); } }
let settingsSynced = false;
let savedBudgetEnabled = true;
let savedLegacyDailyUsd = null;
let savedLegacyMonthlyUsd = null;
const CURRENCY_EXPONENTS = { USD: 2, TWD: 0, SGD: 2 };
let busy = false;
let currentWindowsillDate = '';
const pageStartedAt = Date.now();
let lastNotifiedAt = null;
let syncedTimeZone = '';
let browserTimeZoneTried = false;
const QUIET_FIELD_IDS = ['life-proactive-quiet-start', 'life-proactive-quiet-end'];
const SETTINGS_FIELD_IDS = [
  'provider', 'model', 'base-url', 'allow-custom', 'api-key',
  'sleep-request-enabled', 'daily-request-enabled', 'enable-confirm', 'write-mode',
  'proactive-frequency', 'timezone',
  'life-proactive-quiet-start', 'life-proactive-quiet-end', 'life-proactive-daily-limit',
  'life-proactive-min-interval', 'life-proactive-cooldown', 'life-proactive-long-silence',
  'life-proactive-ignore-after',
  'life-share-threshold', 'life-share-record-threshold', 'life-share-topic-cooldown',
  'life-wake-windows', 'life-wake-max-per-window', 'life-wake-max-per-day',
  'life-wake-avoid-top', 'life-wake-skip-chance',
  'life-fetch-per-platform', 'life-fetch-youtube-search-keywords', 'life-fetch-youtube-results',
  'life-fetch-youtube-subscription-videos', 'life-fetch-youtube-comments-per-video',
  'life-fetch-youtube-max-videos-comments', 'life-fetch-youtube-daily-units',
  'life-fetch-youtube-daily-searches', 'life-fetch-x-tracked', 'life-fetch-x-keywords',
  'life-fetch-meta-per-platform',
  'life-memory-short-retention', 'life-memory-short-recall', 'life-memory-long-entries',
  'life-memory-long-recall', 'life-memory-diary-retention', 'life-memory-diary-recall',
  'life-memory-decay-half-life', 'life-memory-decay-min-weight', 'life-memory-pin-weight',
  'nickname-value', 'nickname-interval-days', 'nickname-review-enabled',
  'reply-review-enabled', 'reply-review-timeout',
  'life-appointments-max-pending', 'life-appointments-min-interval',
  'life-writes-platform-limit', 'life-writes-total-limit',
  'life-recall-shortTerm', 'life-recall-longTerm', 'life-recall-diary',
  'life-taste-base-score', 'life-taste-liked-keyword-bonus', 'life-taste-liked-keyword-max-matches',
  'life-taste-liked-account-bonus', 'life-taste-topic-score-step', 'life-taste-topic-score-min',
  'life-taste-topic-score-max', 'life-taste-share-desire-bonus-max', 'life-taste-mood-bonus-max',
  'life-taste-freshness-bonus-max', 'life-taste-freshness-half-life-days',
  'life-taste-response-mood-like', 'life-taste-response-mood-dislike', 'life-taste-response-mood-ignore',
  'life-taste-response-topic-like', 'life-taste-response-topic-dislike', 'life-taste-response-topic-ignore',
  'taste-liked-keywords', 'taste-disliked-keywords', 'taste-liked-accounts', 'taste-disliked-accounts',
  'push-browser', 'push-email', 'push-webhook',
  'wellbeing-region', 'identity-reminder-enabled',
  'budget-enabled', 'budget-daily-tokens', 'budget-monthly-tokens', 'budget-daily-usd',
  'budget-monthly-usd', 'budget-disable-confirm', 'budget-display-currency',
  'budget-manual-fx', 'budget-manual-price-input', 'budget-manual-price-output',
  'x-budget', 'x-cost-post', 'x-cost-reply', 'x-cost-like', 'x-cost-post-url', 'x-cost-reply-url',
  'youtube-keywords', 'x-keywords', 'x-tracked', 'facebook-page-id', 'instagram-account-id',
  'threads-account-id',
  'cred-youtubeApiKey', 'cred-youtubeAccessToken', 'cred-youtubeClientId', 'cred-youtubeClientSecret',
  'cred-youtubeRefreshToken', 'cred-xBearerToken', 'cred-xClientId', 'cred-xClientSecret',
  'cred-xRefreshToken', 'cred-metaFacebookPageToken', 'cred-metaInstagramAccessToken',
  'cred-metaThreadsAccessToken', 'cred-metaAccessToken',
];
const quietFieldDirty = new Set();
const settingsFieldDirty = new Set();
const lastSentSettings = new Map();
const STATE_RESPONSE_SEQUENCE = Symbol('stateResponseSequence');
let stateRequestSequence = 0;
let latestRenderedStateSequence = 0;
let stateResponseFloor = 0;
const confirmedQuietHours = new Map();
let selfTestBusy = false;
function clearSettingsFieldDirty(id) {
  settingsFieldDirty.delete(id);
  if (QUIET_FIELD_IDS.includes(id)) quietFieldDirty.delete(id);
}
function shouldPreserveSettingsField(id, input, saved) {
  const dirty = settingsFieldDirty.has(id) || (QUIET_FIELD_IDS.includes(id) && quietFieldDirty.has(id));
  if (!dirty) return !saved && document.activeElement === input;
  if (!saved) return true;
  if (!lastSentSettings.has(id)) return false;
  const sent = lastSentSettings.get(id);
  return input.value !== sent.value || Boolean(input.checked) !== Boolean(sent.checked);
}
for (const id of SETTINGS_FIELD_IDS) {
  const input = $(id);
  if (!input) continue;
  const markDirty = () => {
    settingsFieldDirty.add(id);
    if (QUIET_FIELD_IDS.includes(id)) quietFieldDirty.add(id);
  };
  input.addEventListener('input', markDirty);
  input.addEventListener('change', markDirty);
}

async function api(path, options) {
  const requestSequence = ++stateRequestSequence;
  const response = await fetch(path, {
    ...options,
    headers: { 'content-type': 'application/json', 'x-ucp-token': TOKEN, ...(options && options.headers ? options.headers : {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const info = data && typeof data === 'object' ? data : {};
    const code = info.errorCategory || info.errorTitle || 'other';
    const title = errorTitleFor(code);
    const advice = errorAdviceFor(code);
    const message = title + '：' + advice;
    const error = new Error(message);
    error.safe = { category: info.errorCategory || null, title, advice, message };
    throw error;
  }
  if (data && typeof data === 'object') {
    try {
      Object.defineProperty(data, STATE_RESPONSE_SEQUENCE, { value: requestSequence, enumerable: false });
      if (data.state && typeof data.state === 'object') {
        Object.defineProperty(data.state, STATE_RESPONSE_SEQUENCE, { value: requestSequence, enumerable: false });
      }
    } catch (error) { /* non-extensible payload: render without ordering */ }
  }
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
    let content = message.text;
    const storedCategory = typeof message.errorCategory === 'string' && message.errorCategory.trim() !== ''
      ? message.errorCategory
      : (typeof message.error === 'string' && message.error.trim() !== '' ? message.error : null);
    const setupNeedsConfig = message.role !== 'user' && message.kind === 'setup'
      && (!storedCategory || storedCategory === ERROR_TITLES.other
        || storedCategory === 'other' || storedCategory === 'config');
    if (setupNeedsConfig) {
      content = errorDisplayText('config');
    } else if (storedCategory) {
      content = errorDisplayText(storedCategory);
    } else if (message.role !== 'user' && message.kind === 'blocked') {
      const raw = String(message.text || '');
      let code = 'other';
      for (const key of ['credentials', 'permission', 'quota', 'network', 'other']) {
        if (raw.includes(ERROR_TITLES[key])) { code = key; break; }
      }
      if (code === 'other' && /模型還沒準備好|尚未設定可用的模型|尚未設定模型|憑據/.test(raw)) {
        code = 'config';
      }
      content = errorDisplayText(code);
    }
    text.textContent = content;
    item.append(meta, text);
    box.append(item);
  }
  box.scrollTop = box.scrollHeight;
}

function listToText(list) {
  return (list || []).join('\\n');
}

function textToList(value) {
  return String(value || '').split(/[\\n,，、]+/).map((entry) => entry.trim()).filter((entry) => entry !== '');
}

function requiredNumber(id) {
  const raw = $(id).value.trim();
  if (raw === '') throw new Error('請填寫 ' + id);
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new Error('數字格式不正確：' + id);
  return value;
}

function numberOrNull(id) {
  const raw = $(id).value.trim();
  if (raw === '') return null;
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new Error('數字格式不正確：' + id);
  return value;
}

function parseWakeWindows(text) {
  const lines = String(text || '').split(/\\r?\\n|[,，;；]+/).map((entry) => entry.trim()).filter((entry) => entry !== '');
  if (lines.length === 0) throw new Error('請至少填一個清醒時間窗，例如 09:00-11:30');
  return lines.map((line, index) => {
    const match = /^((?:[01]\\d|2[0-3]):[0-5]\\d)\\s*(?:-|~|–|—|至|\\s)\\s*((?:[01]\\d|2[0-3]):[0-5]\\d)$/.exec(line);
    if (!match) throw new Error('第 ' + (index + 1) + ' 個清醒時間窗格式不正確，請用 09:00-11:30');
    return { start: match[1], end: match[2] };
  });
}

function sourceLabel(entry) {
  const source = entry && entry.source;
  if (!source || typeof source !== 'object') return '本機';
  if (source.platform === 'local') {
    const id = String(source.id || '');
    if (id.startsWith('diary')) return '角色自訂（日記）';
    if (id.startsWith('thought')) return '角色自訂（想法）';
    if (id.startsWith('appointment')) return '角色自訂（預約）';
    if (id.startsWith('organize')) return '角色自訂（整理）';
    if (id.startsWith('chat')) return '本機（聊天）';
    return id ? '本機（' + id + '）' : '本機';
  }
  const parts = [String(source.platform)];
  if (source.account) parts.push(String(source.account));
  if (source.id) parts.push(String(source.id));
  return parts.join(' / ');
}

function appendList(parent, heading, entries) {
  if (!Array.isArray(entries) || entries.length === 0) return;
  const label = document.createElement('strong');
  label.textContent = heading;
  parent.append(label);
  const ul = document.createElement('ul');
  for (const entry of entries) {
    const li = document.createElement('li');
    li.textContent = entry;
    ul.append(li);
  }
  parent.append(ul);
}

function renderDisclosure(element, disclosure) {
  element.replaceChildren();
  if (!disclosure) return;
  const title = document.createElement('strong');
  title.textContent = disclosure.title || '平台寫入告知';
  element.append(title);
  appendList(element, '會發生什麼：', disclosure.whatHappens);
  appendList(element, '費用與風險：', disclosure.costRisks);
  appendList(element, '如何關閉：', disclosure.howToTurnOff);
  const location = document.createElement('p');
  location.textContent = '設定位置：' + (disclosure.settingsLocation || '');
  element.append(location);
}

function formatCostValue(kind, amount) {
  if (kind === 'x-usd') return 'US$' + Number(amount || 0).toFixed(3);
  if (kind === 'youtube-units') return String(Number(amount || 0)) + ' units';
  return '無本機費用';
}
function formatCostPair(estimate, actual) {
  const est = estimate
    ? '預估 ' + formatCostValue(estimate.kind, estimate.amount)
    : '預估 尚未記錄';
  let act = '實際 尚未記錄';
  if (actual) {
    const sourceLabel = actual.source === 'not-dispatched' ? '尚未送出，未計費'
      : actual.source === 'local-ledger' ? '本機帳本估算，平台未回報'
      : actual.source === 'platform-not-reported' ? '平台未回報'
      : actual.source === 'unknown' ? '結果不明，暫依本機帳本' : String(actual.source || '');
    act = '實際 ' + formatCostValue(actual.kind, actual.amount) + '（' + sourceLabel + '）';
  }
  return '費用：' + est + '｜' + act;
}
function renderDrafts(write) {
  const box = $('draft-list');
  box.replaceChildren();
  const pending = (write && write.pendingDrafts) || [];
  const unknown = (write && write.unknownDrafts) || [];
  if (pending.length === 0 && unknown.length === 0) return;
  const heading = document.createElement('h3');
  heading.textContent = '待確認草稿';
  box.append(heading);
  for (const draft of pending) {
    const item = document.createElement('div');
    item.className = 'draft';
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = (draft.platform || '') + ' · ' + (draft.action || 'post') + ' · ' + (draft.status || '');
    if (draft.reviewRequired) meta.textContent += ' · 二級審核';
    if (draft.expired) meta.textContent += ' · 已逾時（保留待審，不會自動送出）';
    const text = document.createElement('div');
    text.textContent = draft.text || '';
    const cost = document.createElement('div');
    cost.className = 'hint';
    cost.textContent = formatCostPair(draft.costEstimate, draft.actualUsage);
    const draftError = draft.errorCategory || draft.error;
    if (typeof draftError === 'string' && draftError.trim() !== '') {
      const errorBox = document.createElement('div');
      errorBox.className = 'warning';
      errorBox.textContent = errorDisplayText(draftError, '草稿尚未送出');
      item.append(meta, text, cost, errorBox);
    } else {
      item.append(meta, text, cost);
    }
    const row = document.createElement('div');
    row.className = 'row spaced';
    const makeButton = (label, action, secondary = false) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      if (secondary) button.className = 'secondary';
      button.dataset.action = action;
      button.dataset.id = draft.id;
      return button;
    };
    if (draft.reviewRequired) {
      row.append(
        makeButton('預覽', 'preview', true),
        makeButton('修改', 'edit', true),
        makeButton('核准送出', 'approve'),
        makeButton('駁回', 'reject', true),
      );
    } else {
      row.append(makeButton('確認送出', 'confirm'), makeButton('取消', 'discard', true));
    }
    item.append(row);
    box.append(item);
  }
  for (const draft of unknown) {
    const item = document.createElement('div');
    item.className = 'draft';
    const note = document.createElement('div');
    note.className = 'warning';
    note.textContent = '結果不明的草稿（' + (draft.platform || '') + '）：' + (draft.text || '') + '　— 永不自動重發，請先到平台人工核對。';
    const errorBox = document.createElement('div');
    errorBox.className = 'warning';
    errorBox.textContent = errorDisplayText(
      draft.errorCategory || draft.error || 'other', '結果不明');
    const cost = document.createElement('div');
    cost.className = 'hint';
    cost.textContent = formatCostPair(draft.costEstimate, draft.actualUsage);
    item.append(note, errorBox, cost);
    box.append(item);
  }
}

function renderWrite(data) {
  const write = data.write || {};
  const disclosure = write.disclosure || {};
  renderDisclosure($('first-run-disclosure'), disclosure);
  $('first-run-title').textContent = disclosure.title || '平台寫入告知';
  const firstRunRequired = Boolean(write.notice && write.notice.firstRun && write.notice.firstRun.required);
  $('first-run-card').classList.toggle('hidden', !firstRunRequired);
  renderDisclosure($('settings-disclosure'), disclosure);
  const policy = write.policy || {};
  const modeLabel = write.mode === 'auto' ? 'auto（自動送出）' : 'pending（先列草稿，等我確認）';
  $('write-status').textContent = policy.enabled
    ? '目前狀態：平台寫入開啟；模式 ' + modeLabel + '。'
    : '目前狀態：平台寫入已關閉（' + (policy.reason === 'disabled-by-user' ? '你已一鍵關閉' : '設定關閉') + '）。';
  $('enable-writes').disabled = !$('enable-confirm').checked;
  renderDrafts(write);
}

function syncSettings(data, { saved = false } = {}) {
  if (settingsSynced) return;
  const preservedSettings = new Map();
  for (const id of SETTINGS_FIELD_IDS) {
    const input = $(id);
    if (!input) continue;
    if (shouldPreserveSettingsField(id, input, saved)) {
      preservedSettings.set(id, { value: input.value, checked: Boolean(input.checked) });
    }
  }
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
  const settings = data.settings || {};
  $('write-mode').value = settings.writeMode || 'pending';
  $('proactive-frequency').value = settings.proactiveFrequency || 'restraint';
  const tzInfo = data.timezone || {};
  const tzSelect = $('timezone');
  const tzOptions = Array.isArray(tzInfo.options) ? tzInfo.options.slice() : [];
  const currentTimeZone = tzInfo.value || settings.timezone || '';
  if (currentTimeZone && !tzOptions.includes(currentTimeZone)) tzOptions.push(currentTimeZone);
  tzSelect.replaceChildren();
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = '請選擇時區';
  tzSelect.append(placeholder);
  for (const zone of tzOptions) {
    const option = document.createElement('option');
    option.value = zone;
    option.textContent = zone;
    tzSelect.append(option);
  }
  tzSelect.value = currentTimeZone;
  syncedTimeZone = currentTimeZone;
  const tzStatus = $('timezone-status');
  if (tzInfo.requiresSelection || !currentTimeZone) {
    tzStatus.textContent = ERROR_LABELS.timezoneUnavailable;
    tzStatus.className = 'warning';
    if (!browserTimeZoneTried) {
      browserTimeZoneTried = true;
      let browserZone = '';
      try { browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (error) { browserZone = ''; }
      if (browserZone) {
        api('/api/settings', {
          method: 'POST',
          body: JSON.stringify({ timezone: browserZone, timezoneSource: 'browser' }),
        }).then((result) => {
          if (result && result.state) renderState(result.state, { sync: true });
        }).catch(() => { /* keep the selection prompt when browser detection fails */ });
      }
    }
  } else {
    const sourceLabel = tzInfo.source === 'detected' ? '自動抓取'
      : tzInfo.source === 'browser' ? '瀏覽器時區'
        : tzInfo.source === 'installer' ? '安裝時設定'
          : '你設定的';
    tzStatus.textContent = '目前時區：' + currentTimeZone + '（' + sourceLabel + '）。深夜時段、作息窗與主動聯繫都依此時區計算；改後立即生效。';
    tzStatus.className = 'hint';
  }
  const taste = settings.taste || {};
  $('taste-liked-keywords').value = listToText(taste.likedKeywords);
  $('taste-disliked-keywords').value = listToText(taste.dislikedKeywords);
  $('taste-liked-accounts').value = listToText(taste.likedAccounts);
  $('taste-disliked-accounts').value = listToText(taste.dislikedAccounts);
  const push = settings.push || {};
  $('push-browser').checked = Boolean(push.browserNotification);
  const wellbeing = settings.wellbeing || {};
  $('wellbeing-region').value = wellbeing.region || 'taiwan';
  $('identity-reminder-enabled').checked = wellbeing.identityReminder !== false;
  const reminder = data.identityReminder || {};
  $('identity-reminder-consequence').textContent = reminder.consequence
    || '關閉後，首次啟動、連續對話滿 3 小時或 50 則、以及你問起身分或要求排他承諾時，畫面都不會再顯示 AI 身分提醒；請自行留意對話對象是 AI 程式，並非真人。';
  $('push-email').value = push.emailAddress || '';
  $('push-webhook').value = push.webhookUrl || '';
  const life = settings.life || {};
  const lp = life.proactive || {};
  const setField = (id, value) => { $(id).value = value === null || value === undefined ? '' : String(value); };
  const budget = settings.budget || {};
  $('budget-enabled').checked = budget.enabled !== false;
  savedBudgetEnabled = budget.enabled !== false;
  setField('budget-daily-tokens', budget.dailyTokens);
  setField('budget-monthly-tokens', budget.monthlyTokens);
  const budgetCurrency = budget.budgetCurrency || 'USD';
  const exp = CURRENCY_EXPONENTS[budgetCurrency] ?? 2;
  const major = (minor) => minor === null || minor === undefined ? null : Number(minor) / (10 ** exp);
  // Distinct legacy USD limits (budget currency is not USD) cannot be shown
  // in these fields; keep them aside and send them back unchanged on save.
  savedLegacyDailyUsd = (budgetCurrency !== 'USD' || budget.dailyMoneyMinor != null) ? (budget.dailyUsd ?? null) : null;
  savedLegacyMonthlyUsd = (budgetCurrency !== 'USD' || budget.monthlyMoneyMinor != null) ? (budget.monthlyUsd ?? null) : null;
  setField('budget-daily-usd', budget.dailyMoneyMinor != null ? major(budget.dailyMoneyMinor)
    : (budgetCurrency === 'USD' ? budget.dailyUsd : null));
  setField('budget-monthly-usd', budget.monthlyMoneyMinor != null ? major(budget.monthlyMoneyMinor)
    : (budgetCurrency === 'USD' ? budget.monthlyUsd : null));
  $('budget-display-currency').value = budgetCurrency;
  setField('budget-manual-fx', budget.manualFxRate);
  setField('budget-manual-price-input', budget.manualPriceInputUsdPer1m);
  setField('budget-manual-price-output', budget.manualPriceOutputUsdPer1m);
  $('budget-disable-confirm').checked = false;
  const setQuietField = (id, value) => {
    const input = $(id);
    if (!input || quietFieldDirty.has(id) || document.activeElement === input) return;
    setField(id, value);
  };
  setQuietField('life-proactive-quiet-start', lp.quietStart || '22:30');
  setQuietField('life-proactive-quiet-end', lp.quietEnd || '07:30');
  setField('life-proactive-daily-limit', lp.dailyLimit);
  setField('life-proactive-min-interval', lp.minIntervalMinutes);
  setField('life-proactive-cooldown', lp.cooldownMinutes);
  setField('life-proactive-long-silence', lp.longSilenceHours);
  setField('life-proactive-ignore-after', lp.ignoreAfterHours);
  const ls = life.share || {};
  setField('life-share-threshold', ls.threshold);
  setField('life-share-record-threshold', ls.recordThreshold);
  setField('life-share-topic-cooldown', ls.topicCooldownDays);
  const lw = life.wake || {};
  setField('life-wake-windows', (lw.windows || []).map((window) => window.start + '-' + window.end).join('\\n'));
  setField('life-wake-max-per-window', lw.maxWakesPerWindow);
  setField('life-wake-max-per-day', lw.maxWakesPerDay);
  setField('life-wake-avoid-top', lw.avoidTopOfHourMinutes);
  setField('life-wake-skip-chance', lw.skipChance);
  const lf = life.fetch || {};
  const ly = lf.youtube || {};
  const lx = lf.x || {};
  const lm = lf.meta || {};
  setField('life-fetch-per-platform', lf.perPlatformPerWakeMax);
  setField('life-fetch-youtube-search-keywords', ly.searchKeywordsMax);
  setField('life-fetch-youtube-results', ly.resultsPerKeyword);
  setField('life-fetch-youtube-subscription-videos', ly.subscriptionVideosMax);
  setField('life-fetch-youtube-comments-per-video', ly.commentsPerVideoMax);
  setField('life-fetch-youtube-max-videos-comments', ly.maxVideosWithComments);
  setField('life-fetch-youtube-daily-units', ly.dailyUnitLimit);
  setField('life-fetch-youtube-daily-searches', ly.dailySearchLimit);
  setField('life-fetch-x-tracked', lx.trackedAccountsMax);
  setField('life-fetch-x-keywords', lx.keywordItemsMax);
  setField('life-fetch-meta-per-platform', lm.perPlatformMax);
  const lmem = life.memory || {};
  setField('life-memory-short-retention', lmem.shortTermRetentionDays);
  setField('life-memory-short-recall', lmem.shortTermMaxRecall);
  setField('life-memory-long-entries', lmem.longTermMaxEntries);
  setField('life-memory-long-recall', lmem.longTermMaxRecall);
  setField('life-memory-diary-retention', lmem.diaryRetentionDays);
  setField('life-memory-diary-recall', lmem.diaryMaxRecall);
  setField('life-memory-decay-half-life', lmem.decayHalfLifeDays);
  setField('life-memory-decay-min-weight', lmem.decayMinWeight);
  setField('life-memory-pin-weight', lmem.pinWeight);
  const nickname = settings.nickname || {};
  setField('nickname-value', nickname.value);
  setField('nickname-interval-days', nickname.reviewIntervalDays);
  $('nickname-review-enabled').checked = nickname.reviewEnabled !== false;
  const replyReview = settings.replyReview || {};
  $('reply-review-enabled').checked = replyReview.enabled !== false;
  setField('reply-review-timeout', replyReview.timeoutMinutes);
  const la = life.appointments || {};
  setField('life-appointments-max-pending', la.maxPending);
  setField('life-appointments-min-interval', la.minIntervalMinutes);
  const lwr = life.writes || {};
  setField('life-writes-platform-limit', lwr.dailyPlatformPostLimit);
  setField('life-writes-total-limit', lwr.dailyTotalPostLimit);
  const lt = life.taste || {};
  setField('life-taste-base-score', lt.baseScore);
  setField('life-taste-liked-keyword-bonus', lt.likedKeywordBonus);
  setField('life-taste-liked-keyword-max-matches', lt.likedKeywordMaxMatches);
  setField('life-taste-liked-account-bonus', lt.likedAccountBonus);
  setField('life-taste-topic-score-step', lt.topicScoreStep);
  setField('life-taste-topic-score-min', lt.topicScoreMin);
  setField('life-taste-topic-score-max', lt.topicScoreMax);
  setField('life-taste-share-desire-bonus-max', lt.shareDesireBonusMax);
  setField('life-taste-mood-bonus-max', lt.moodBonusMax);
  setField('life-taste-freshness-bonus-max', lt.freshnessBonusMax);
  setField('life-taste-freshness-half-life-days', lt.freshnessHalfLifeDays);
  setField('life-taste-response-mood-like', lt.responseMoodLike);
  setField('life-taste-response-mood-dislike', lt.responseMoodDislike);
  setField('life-taste-response-mood-ignore', lt.responseMoodIgnore);
  setField('life-taste-response-topic-like', lt.responseTopicLike);
  setField('life-taste-response-topic-dislike', lt.responseTopicDislike);
  setField('life-taste-response-topic-ignore', lt.responseTopicIgnore);
  const recall = (data.life && data.life.recallEnabled) || life.recall || {};
  $('life-recall-shortTerm').checked = recall.shortTerm !== false;
  $('life-recall-longTerm').checked = recall.longTerm !== false;
  $('life-recall-diary').checked = recall.diary !== false;
  const platforms = settings.platforms || {};
  $('x-budget').value = platforms.xDailyBudgetUsd || 0;
  const xCosts = platforms.xWriteCostsUsd || {};
  const xCostDefaults = { post: 0.015, reply: 0.015, like: 0.015, postWithUrl: 0.2, replyWithUrl: 0.2 };
  setField('x-cost-post', xCosts.post ?? xCostDefaults.post);
  setField('x-cost-reply', xCosts.reply ?? xCostDefaults.reply);
  setField('x-cost-like', xCosts.like ?? xCostDefaults.like);
  setField('x-cost-post-url', xCosts.postWithUrl ?? xCostDefaults.postWithUrl);
  setField('x-cost-reply-url', xCosts.replyWithUrl ?? xCostDefaults.replyWithUrl);
  $('youtube-keywords').value = listToText(platforms.youtubeKeywords);
  $('x-keywords').value = listToText(platforms.xKeywords);
  $('x-tracked').value = listToText(platforms.xTrackedAccounts);
  $('facebook-page-id').value = platforms.facebookPageId || '';
  $('instagram-account-id').value = platforms.instagramAccountId || '';
  $('threads-account-id').value = platforms.threadsAccountId || '';
  const credentials = data.credentials || {};
  const credInputs = document.querySelectorAll('input[id^="cred-"]');
  for (const input of credInputs) {
    const key = input.id.slice(5);
    input.value = '';
    input.placeholder = credentials[key] ? '已設定（不回顯；留空不更改）' : '尚未設定';
  }
  for (const [id, savedValue] of preservedSettings) {
    const input = $(id);
    if (!input) continue;
    input.value = savedValue.value;
    input.checked = savedValue.checked;
  }
  if (saved) {
    for (const id of SETTINGS_FIELD_IDS) {
      if (!preservedSettings.has(id)) clearSettingsFieldDirty(id);
    }
  }
  settingsSynced = true;
  updateProviderFields();
}

function updateProviderFields() {
  const local = $('provider').value === 'local';
  $('local-only').classList.toggle('hidden', !local);
  $('cloud-only').classList.toggle('hidden', local);
}

function syncQuietHoursFields(data, { saved = false, poll = false, chat = false } = {}) {
  const life = data && data.settings && data.settings.life;
  const proactive = life && life.proactive;
  if (!proactive) return;
  const responseSequence = data && data[STATE_RESPONSE_SEQUENCE];
  const quietChangedInChat = chat && !saved && !poll
    && Array.isArray(data && data.messages)
    && data.messages.length > 0
    && data.messages[data.messages.length - 1].kind === 'quiet-hours-updated'
    && typeof responseSequence === 'number'
    && responseSequence > stateResponseFloor
    && responseSequence === latestRenderedStateSequence;
  const sequencedResponse = typeof responseSequence === 'number';
  for (const [id, value] of [
    ['life-proactive-quiet-start', proactive.quietStart],
    ['life-proactive-quiet-end', proactive.quietEnd],
  ]) {
    const input = $(id);
    if (!input) continue;
    if (value === null || value === undefined) continue;
    const next = String(value);
    if (shouldPreserveSettingsField(id, input, saved)) continue;
    if (saved) {
      input.value = next;
      clearSettingsFieldDirty(id);
      confirmedQuietHours.set(id, next);
      continue;
    }
    if (poll) {
      input.value = next;
      clearSettingsFieldDirty(id);
      confirmedQuietHours.set(id, next);
      continue;
    }
    const confirmed = confirmedQuietHours.get(id);
    if (sequencedResponse && confirmed !== undefined && input.value === confirmed
        && next !== confirmed && !quietChangedInChat) {
      // A chat/self-test response can carry a snapshot older than a save
      // that finished first. Keep the confirmed value and let the next poll
      // or an explicit quiet-hours chat update apply the newer server value.
      continue;
    }
    if (input.value === next) {
      clearSettingsFieldDirty(id);
      confirmedQuietHours.set(id, next);
      continue;
    }
    input.value = next;
    clearSettingsFieldDirty(id);
    confirmedQuietHours.set(id, next);
  }
}

function renderQuietHoursHint(quietHours) {
  const el = $('windowsill-quiet-hours');
  if (!el) return;
  const start = quietHours && quietHours.start;
  const end = quietHours && quietHours.end;
  if (!start || !end) {
    el.textContent = '目前安靜時段：尚未設定';
    return;
  }
  const timezone = quietHours && quietHours.timezone;
  const overnight = String(start) > String(end);
  el.textContent = '目前安靜時段：' + start + '–' + (overnight ? '隔天' : '') + end
    + (timezone ? '（時區：' + timezone + '）' : '（未設定時區，依本機時間）');
}

function formatUsageTokens(value) {
  return String(Number(value || 0));
}
function formatUsageUsd(microUsd) {
  return 'US$' + (Number(microUsd || 0) / 1000000).toFixed(4);
}
function usageHitLabel(hit, thresholds, { enabled = true, brakeApplies = true } = {}) {
  const limits = thresholds || BUDGET_THRESHOLDS;
  if (!enabled) return '煞車停用';
  if (!brakeApplies) return '本機免費，不計入煞車';
  if (hit === 'sleep') return '已達 ' + limits.sleepPercent + '%：睡眠';
  if (hit === 'compact') return '已達 ' + limits.compactPercent + '%：精簡模式';
  return '正常';
}
function usageCountedText(label, entry) {
  const actualTokens = Number(entry.actualTokens || 0);
  return label + '計入煞車用量：' + formatUsageTokens(entry.tokens) + ' Token（'
    + Number(entry.calls || 0) + ' 次雲端呼叫，實際回報優先、未回報以估計計入）'
    + '；估計 ' + formatUsageTokens(entry.estimateTokens) + ' Token／金額估算 '
    + formatUsageUsd(entry.estimateMicroUsd)
    + '；實際 ' + formatUsageTokens(actualTokens) + ' Token／依定價估算 '
    + formatUsageUsd(entry.actualMicroUsd)
    + (Number(entry.actualCalls || 0) > 0 ? '' : '（尚無實際回報）');
}
function renderUsage(budget) {
  const card = $('usage-card');
  if (!budget || typeof budget !== 'object') {
    if (card) card.classList.toggle('hidden', true);
    return;
  }
  if (card) card.classList.toggle('hidden', false);
  const enabled = budget.enabled !== false;
  const brakeApplies = budget.brakeApplies !== false;
  const level = budget.level || 'normal';
  const thresholds = budget.thresholds || BUDGET_THRESHOLDS;
  $('usage-level').textContent = !enabled ? '預算煞車：煞車停用（僅顯示用量）'
    : !brakeApplies ? '預算煞車：本機免費，不計入煞車'
      : level === 'sleep' ? '預算煞車：睡眠（已達 ' + thresholds.sleepPercent + '%）'
        : level === 'compact' ? '預算煞車：精簡模式（已達 ' + thresholds.compactPercent + '%）'
          : '預算煞車：正常';
  const today = budget.today || {};
  const month = budget.month || {};
  const percent = typeof budget.percent === 'number' ? budget.percent : 0;
  $('usage-summary').textContent = usageCountedText('今日', today)
    + '｜' + usageCountedText('本月', month)
    + '｜預算最高使用比例：' + percent + '%'
    + (enabled ? '' : '（煞車停用）')
    + (brakeApplies ? '' : '（本機免費，不計入煞車）')
    + (budget.money ? '｜金額估算（非服務商帳單）：今日計入煞車 '
      + (budget.money.daily.countedMinor === null ? '尚未估算（缺單價或匯率）'
        : budget.money.daily.currency + ' ' + budget.money.daily.countedMinor + ' 最小單位')
      + '（估算 ' + budget.money.daily.estimateMinor + '、依回報用量估算 '
      + budget.money.daily.reportedMinor + (budget.money.daily.incomplete ? '，尚有未估算用量' : '') + '）' : '');
  const limits = budget.limits || {};
  const ratios = budget.ratios || {};
  const limitLabels = [
    ['dailyTokens', '每日 Token 上限'],
    ['monthlyTokens', '每月 Token 上限'],
    ['dailyUsd', '每日金額上限'],
    ['monthlyUsd', '每月金額上限'],
  ];
  const limitsBox = $('usage-limits');
  if (limitsBox) {
    limitsBox.replaceChildren();
    for (const [key, label] of limitLabels) {
      const line = document.createElement('div');
      line.className = 'small item';
      const limit = limits[key];
      const ratio = ratios[key];
      if (limit === null || limit === undefined) {
        line.textContent = label + '：未設定';
      } else if (!ratio) {
        line.textContent = label + '：' + String(limit);
      } else {
        const usedText = key.endsWith('Usd')
          ? formatUsageUsd(ratio.used) : formatUsageTokens(ratio.used) + ' Token';
        const limitText = key.endsWith('Usd')
          ? 'US$' + Number(limit).toFixed(2) : formatUsageTokens(limit) + ' Token';
        line.textContent = label + '：' + usedText + ' / ' + limitText + '（' + ratio.percent + '%，'
          + usageHitLabel(ratio.hit, thresholds, { enabled, brakeApplies }) + '）';
      }
      limitsBox.append(line);
    }
  }
  const modelsBox = $('usage-models');
  if (modelsBox) {
    modelsBox.replaceChildren();
    const modelLine = (entry) => {
      const actual = entry.actual || {};
      const estimate = entry.estimate || {};
      const counted = entry.counted || {};
      const actualText = Number(actual.calls || 0) > 0
        ? formatUsageTokens(actual.totalTokens) + ' Token（依定價估算約 ' + formatUsageUsd(actual.microUsd) + '）'
        : '尚未回報，以估計計入';
      return (entry.key || (entry.provider + '/' + entry.model)) + '：' + Number(entry.calls || 0)
        + ' 次；估計 ' + formatUsageTokens(estimate.totalTokens) + ' Token（約 '
        + formatUsageUsd(estimate.microUsd) + '）｜實際 ' + actualText
        + '；計入煞車 ' + formatUsageTokens(counted.totalTokens) + ' Token（約 '
        + formatUsageUsd(counted.microUsd) + '）';
    };
    const addSection = (title, entries) => {
      const heading = document.createElement('h3');
      heading.textContent = title;
      modelsBox.append(heading);
      if (!Array.isArray(entries) || entries.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'small';
        empty.textContent = '尚無雲端模型用量。';
        modelsBox.append(empty);
        return;
      }
      for (const entry of entries) {
        const line = document.createElement('div');
        line.className = 'small item';
        line.textContent = modelLine(entry);
        modelsBox.append(line);
      }
    };
    addSection('今日模型別用量（估計與實際分開）', budget.models && budget.models.today);
    addSection('本月模型別用量（估計與實際分開）', budget.models && budget.models.month);
  }
  const free = budget.free || {};
  const freeToday = free.today || {};
  const freeMonth = free.month || {};
  const freeUsageText = (label, entry) => {
    const estimate = entry.estimate || {};
    const actual = entry.actual || {};
    return label + ' ' + Number(entry.calls || 0) + ' 次；估計 '
      + formatUsageTokens(estimate.totalTokens) + ' Token（輸入 '
      + formatUsageTokens(estimate.inputTokens) + '／輸出 '
      + formatUsageTokens(estimate.outputTokens) + '）；實際回報 '
      + Number(actual.calls || 0) + ' 次／' + formatUsageTokens(actual.totalTokens)
      + ' Token（輸入 ' + formatUsageTokens(actual.inputTokens) + '／輸出 '
      + formatUsageTokens(actual.outputTokens) + '）';
  };
  const freeModelText = (entries) => {
    if (!Array.isArray(entries) || entries.length === 0) return '';
    return ' 本機模型別：' + entries.map((entry) => {
      const estimate = entry.estimate || {};
      const actual = entry.actual || {};
      return (entry.model || '未命名模型') + '（' + Number(entry.calls || 0) + ' 次；估計 '
        + formatUsageTokens(estimate.totalTokens) + ' Token／實際 '
        + formatUsageTokens(actual.totalTokens) + ' Token）';
    }).join('；') + '。';
  };
  $('usage-free').textContent = (budget.freeNote || '本機模型免費，不計入預算煞車。')
    + ' ' + freeUsageText('今日', freeToday) + '；' + freeUsageText('本月', freeMonth) + '。'
    + freeModelText(freeToday.models) + freeModelText(freeMonth.models);
  const noteParts = [];
  if (!enabled) noteParts.push(budget.riskNotice || '關閉預算煞車後，模型用量不再受限，額度可能失控並產生服務商費用；請自行留意用量。');
  if (budget.retentionDays) noteParts.push('用量紀錄保留最近 ' + budget.retentionDays + ' 天；金額為依模型定價估算，實際費用以服務商帳單為準。');
  $('usage-note').textContent = noteParts.join(' ');
}

function renderState(data, { sync = false, saved = false, poll = false, chat = false } = {}) {
  const responseSequence = data && data[STATE_RESPONSE_SEQUENCE];
  if (typeof responseSequence === 'number') {
    if (poll && (responseSequence <= stateResponseFloor
        || responseSequence < latestRenderedStateSequence)) return;
    latestRenderedStateSequence = Math.max(latestRenderedStateSequence, responseSequence);
  }
  if (sync) settingsSynced = false;
  const sleeping = Boolean(data.sleep && data.sleep.sleeping);
  const pill = $('status-pill');
  pill.textContent = sleeping ? '睡覺中' : (data.model && data.model.provider ? '清醒' : '尚未設定模型');
  pill.className = 'pill ' + (sleeping ? 'sleeping' : 'awake');
  $('sleep-banner').classList.toggle('show', sleeping);
  const identityReminder = data.identityReminder || {};
  const identityBanner = $('identity-banner');
  if (identityBanner) {
    identityBanner.classList.toggle('hidden', !(identityReminder.enabled !== false && identityReminder.active === true));
    const bannerText = $('identity-banner-text');
    if (bannerText) {
      bannerText.textContent = identityReminder.text || '提醒：目前對話對象為 AI 程式，並非真人。';
    }
  }
  $('sleep-text').textContent = sleeping
    ? (data.sleep.farewell || '角色正在睡覺。') + (data.sleep.requestLine ? '　' + data.sleep.requestLine : '')
    : '';
  $('wake-button').disabled = !sleeping;
  renderMessages(data.messages);
  renderWrite(data);
  renderUsage(data.budget);
  const expressionBox = $('expression-status');
  if (expressionBox) {
    const parts = [];
    parts.push('隨筆 ' + ((data.notes || []).length) + ' 則');
    if (data.dream && data.dream.text) {
      parts.push('最近做夢摘要（' + (data.dream.sourceDates || []).join('、') + '）：' + data.dream.text);
    }
    expressionBox.textContent = parts.join('｜');
  }
  const stickerList = $('sticker-list');
  if (stickerList) {
    stickerList.replaceChildren();
    for (const sticker of (data.stickers || [])) {
      const span = document.createElement('span');
      span.textContent = '[' + sticker.emotionLabel + '] ' + sticker.name + ' ';
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'secondary';
      del.textContent = '刪除';
      del.dataset.stickerId = sticker.id;
      span.append(del);
      stickerList.append(span, document.createElement('br'));
    }
    if ((data.stickers || []).length === 0) stickerList.textContent = '尚無貼圖（把圖片放進本機貼圖目錄或從上方加入）。';
  }
  const profileSelect = $('profile-select');
  if (profileSelect) {
    const profiles = data.profiles || [];
    profileSelect.replaceChildren();
    for (const profile of profiles) {
      const option = document.createElement('option');
      option.value = profile.id;
      option.textContent = profile.name + '（' + profile.id + '）' + (profile.active ? ' · 使用中' : '');
      profileSelect.append(option);
    }
    const active = profiles.find((profile) => profile.active);
    if (active) profileSelect.value = active.id;
  }
  const lastPush = data.lastPush;
  $('last-push').textContent = lastPush
    ? '上次通知：' + (lastPush.summary || '') + '（' + (lastPush.channel === 'browser-notification' ? '瀏覽器通知' : '本機網頁') + '）'
    : '尚未有通知。';
  if (lastPush && lastPush.at && lastPush.at !== lastNotifiedAt) {
    lastNotifiedAt = lastPush.at;
    if (Date.parse(lastPush.at) >= pageStartedAt
        && lastPush.browserNotification
        && data.life && data.life.push && data.life.push.browserNotification
        && 'Notification' in window && Notification.permission === 'granted') {
      try { new Notification('陪伴角色', { body: lastPush.summary || '有一則新通知。' }); } catch (error) { /* ignore */ }
    }
  }
  syncSettings(data, { saved });
  syncQuietHoursFields(data, { saved, poll, chat });
  const hintLife = (data.settings && data.settings.life) || {};
  const hintQuiet = hintLife.proactive || {};
  const hintTimezone = (data.timezone && data.timezone.value)
    || (data.settings && data.settings.timezone) || null;
  renderQuietHoursHint({
    start: hintQuiet.quietStart,
    end: hintQuiet.quietEnd,
    timezone: hintTimezone,
  });
}

async function refresh(sync = false) {
  try {
    const data = await api('/api/state');
    renderState(data, { sync, poll: true });
  } catch (error) {
    $('chat-error').textContent = safeErrorText(error, '讀取狀態失敗');
  }
}

function renderWindowsill(payload) {
  const box = $('windowsill-view');
  box.replaceChildren();
  renderQuietHoursHint(payload && payload.quietHours);
  const day = payload && payload.day;
  if (!day) return;
  const heading = document.createElement('h3');
  heading.textContent = day.date + ' 的窗台';
  box.append(heading);
  const days = (payload.days || []).join('、');
  $('windowsill-days').textContent = days ? '有紀錄的日期：' + days : '目前還沒有窗台紀錄。';
  const sections = [
    ['看到的內容', day.seen, (entry) => {
      const parts = ['[' + entry.platform + '] ' + entry.title];
      if (entry.url) parts.push(entry.url);
      if (entry.whyShare) parts.push('為什麼值得分享：' + entry.whyShare);
      parts.push('來源：' + sourceLabel(entry));
      if (entry.limited) parts.push('只取得部分資訊：' + (entry.limitedReason || 'limited'));
      if (entry.errorCategory || entry.readError) {
        return parts.join('\\n') + '\\n'
          + errorDisplayText(entry.errorCategory || entry.readError, '讀取失敗');
      }
      return parts.join('\\n');
    }],
    ['預約的事', day.appointments, (entry) => {
      const statusLabel = entry.status === 'done' ? '完成' : entry.status === 'skipped' ? '跳過' : '待辦';
      return entry.at + ' · ' + entry.activity + ' · ' + statusLabel + (entry.note ? ' · ' + entry.note : '')
        + '\\n來源：' + sourceLabel(entry);
    }],
    ['想說的話（未到門檻）', day.thoughts, (entry) => (entry.text || '')
      + (entry.url ? '\\n' + entry.url : '') + '\\n來源：' + sourceLabel(entry)],
    ['日記摘要', day.diary, (entry) => (entry.text || '') + '\\n來源：' + sourceLabel(entry)],
    ['寫入足跡（預估與實際分開）', payload.writes || [], (entry) => {
      const text = entry.text ? '：' + entry.text.slice(0, 120) : '';
      let line = (entry.platform || '') + ' · ' + (entry.action || '') + ' · ' + (entry.status || '')
        + text + '\\n' + formatCostPair(entry.costEstimate, entry.actualUsage);
      const code = entry.errorCategory || entry.error;
      return code ? line + '\\n' + errorDisplayText(code, '錯誤') : line;
    }],
  ];
  for (const [title, entries, format] of sections) {
    const list = Array.isArray(entries) ? entries : (entries ? [entries] : []);
    const sub = document.createElement('div');
    sub.className = 'item';
    const strong = document.createElement('strong');
    const total = Number.isInteger(payload.writesTotal) ? payload.writesTotal : list.length;
    strong.textContent = title.startsWith('寫入足跡') && total > list.length
      ? title + '（顯示 ' + list.length + ' / 共 ' + total + ' 筆）'
      : title + '（' + list.length + '）';
    sub.append(strong);
    for (const entry of list) {
      const line = document.createElement('div');
      line.className = 'small';
      line.textContent = format(entry);
      sub.append(line);
    }
    box.append(sub);
  }
}

async function loadWindowsill(date) {
  try {
    const query = date ? ('?date=' + encodeURIComponent(date)) : '';
    const payload = await api('/api/windowsill' + query);
    if (payload.day && payload.day.date) {
      currentWindowsillDate = payload.day.date;
      $('windowsill-date').value = currentWindowsillDate;
    }
    renderWindowsill(payload);
  } catch (error) {
    $('windowsill-view').textContent = safeErrorText(error, '讀取窗台失敗');
  }
}

function shiftWindowsillDate(delta) {
  const value = $('windowsill-date').value || currentWindowsillDate;
  if (!value) return;
  const date = new Date(value + 'T12:00:00');
  date.setDate(date.getDate() + delta);
  const next = date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
  loadWindowsill(next);
}

async function writeControl(action, confirmNotice) {
  $('settings-message').textContent = '處理中…';
  try {
    const data = await api('/api/write-control', { method: 'POST', body: JSON.stringify({ action, confirmNotice: Boolean(confirmNotice) }) });
    $('settings-message').textContent = data.message || '已更新。';
    renderState(data.state, { sync: false });
    if (action === 'one-click-disable') {
      $('enable-confirm').checked = false;
      $('enable-writes').disabled = true;
    }
  } catch (error) {
    $('settings-message').textContent = safeErrorText(error, '操作失敗');
  }
}

$('provider').addEventListener('change', updateProviderFields);
$('enable-confirm').addEventListener('change', () => {
  $('enable-writes').disabled = !$('enable-confirm').checked;
});
$('ack-first-run').addEventListener('click', () => writeControl('acknowledge-notice', false));
$('disable-first-run').addEventListener('click', () => writeControl('one-click-disable', false));
$('disable-writes').addEventListener('click', () => writeControl('one-click-disable', false));
$('enable-writes').addEventListener('click', () => writeControl('enable', true));
$('draft-list').addEventListener('click', async (event) => {
  const target = event.target;
  if (!target || !target.dataset || !target.dataset.action) return;
  const id = target.dataset.id;
  try {
    const action = target.dataset.action;
    const routes = {
      confirm: '/api/drafts/confirm', discard: '/api/drafts/discard',
      preview: '/api/drafts/preview', edit: '/api/drafts/edit',
      approve: '/api/drafts/approve', reject: '/api/drafts/reject',
    };
    const body = { id };
    if (action === 'edit') {
      const nextText = window.prompt('修改草稿文字（只影響這則待審草稿）');
      if (nextText === null) return;
      body.text = nextText;
    }
    const data = await api(routes[action] || '/api/drafts/discard', { method: 'POST', body: JSON.stringify(body) });
    $('settings-message').textContent = data.message || '已處理。';
    if (action === 'preview') {
      $('expression-status').textContent = '草稿預覽：' + ((data.preview && data.preview.estimate) ? '格式與費用檢查完成' : '已讀取')
        + (data.draft && data.draft.expired ? '；已逾時，仍不會自動送出。' : '。');
    }
    renderState(data.state || data, { sync: false });
  } catch (error) {
    $('settings-message').textContent = safeErrorText(error, '草稿處理失敗');
  }
});

$('add-note').addEventListener('click', async () => {
  const text = $('note-text').value.trim();
  if (!text) return;
  try {
    const data = await api('/api/notes', { method: 'POST', body: JSON.stringify({ text }) });
    $('note-text').value = '';
    $('expression-status').textContent = data.message || '已記下。';
    renderState(data.state, { sync: false });
  } catch (error) {
    $('expression-status').textContent = safeErrorText(error, '隨筆未記下');
  }
});
$('add-sticker').addEventListener('click', async () => {
  const sourcePath = $('sticker-source').value.trim();
  if (!sourcePath) return;
  try {
    const data = await api('/api/stickers/add', {
      method: 'POST',
      body: JSON.stringify({ sourcePath, emotion: $('sticker-emotion').value || null }),
    });
    $('sticker-source').value = '';
    $('expression-status').textContent = data.message || '已加入。';
    renderState(data.state, { sync: false });
  } catch (error) {
    $('expression-status').textContent = safeErrorText(error, '貼圖未加入');
  }
});
$('sticker-list').addEventListener('click', async (event) => {
  const id = event.target && event.target.dataset ? event.target.dataset.stickerId : null;
  if (!id) return;
  try {
    const data = await api('/api/stickers/delete', { method: 'POST', body: JSON.stringify({ id }) });
    renderState(data.state, { sync: false });
  } catch (error) {
    $('expression-status').textContent = safeErrorText(error, '貼圖未刪除');
  }
});
$('create-profile').addEventListener('click', async () => {
  const id = $('profile-new-id').value.trim();
  if (!id) return;
  try {
    const data = await api('/api/profiles/create', { method: 'POST', body: JSON.stringify({ id }) });
    $('profile-new-id').value = '';
    $('expression-status').textContent = data.message || '已建立。';
    renderState(data.state, { sync: false });
  } catch (error) {
    $('expression-status').textContent = safeErrorText(error, '實例未建立');
  }
});
$('switch-profile').addEventListener('click', async () => {
  const id = $('profile-select').value;
  if (!id) return;
  try {
    const data = await api('/api/profiles/switch', { method: 'POST', body: JSON.stringify({ id }) });
    $('expression-status').textContent = data.message || '已切換。';
    renderState(data.state, { sync: true });
  } catch (error) {
    $('expression-status').textContent = safeErrorText(error, '實例未切換');
  }
});
const exportMemory = async (format) => {
  try {
    const data = await api('/api/memory/export?format=' + format);
    const blob = new Blob([data.content || ''], { type: format === 'json' ? 'application/json' : 'text/markdown' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'memory.' + (format === 'json' ? 'json' : 'md');
    link.click();
    URL.revokeObjectURL(link.href);
    $('expression-status').textContent = '已匯出記憶（' + format + '）。';
  } catch (error) {
    $('expression-status').textContent = safeErrorText(error, '匯出失敗');
  }
};
$('export-memory-json').addEventListener('click', () => exportMemory('json'));
$('export-memory-md').addEventListener('click', () => exportMemory('markdown'));
$('import-memory').addEventListener('click', async () => {
  const content = $('memory-import-text').value.trim();
  if (!content) return;
  try {
    const data = await api('/api/memory/import', { method: 'POST', body: JSON.stringify({ content }) });
    $('memory-import-text').value = '';
    $('expression-status').textContent = data.message || '已匯入。';
    renderState(data.state, { sync: false });
  } catch (error) {
    $('expression-status').textContent = safeErrorText(error, '匯入失敗');
  }
});

async function runSelfTest(platform) {
  if (selfTestBusy) return;
  selfTestBusy = true;
  const buttons = ['self-test-youtube', 'self-test-x', 'self-test-meta'].map((id) => $(id));
  for (const button of buttons) button.disabled = true;
  const box = $('self-test-result');
  box.textContent = '自檢中…（只讀取，不發文）';
  try {
    const data = await api('/api/self-test', {
      method: 'POST', body: JSON.stringify({ platform }),
    });
    const result = data.result || {};
    const resultCode = result.category || result.title;
    const failed = result.ok === false || (result.category && result.category !== 'ok');
    let text = failed
      ? errorDisplayText(resultCode, result.prefix)
      : (result.message || errorTitleFor(resultCode));
    if (result.costNote) text += '　' + result.costNote;
    box.textContent = text;
    if (data.state) renderState(data.state, { sync: false });
  } catch (error) {
    box.textContent = safeErrorText(error, '自檢失敗');
  } finally {
    selfTestBusy = false;
    for (const button of buttons) button.disabled = false;
  }
}
$('self-test-youtube').addEventListener('click', () => runSelfTest('youtube'));
$('self-test-x').addEventListener('click', () => runSelfTest('x'));
$('self-test-meta').addEventListener('click', () => runSelfTest('meta'));
$('save-settings').addEventListener('click', async () => {
  const button = $('save-settings');
  button.disabled = true;
  $('settings-message').textContent = '儲存中…';
  try {
    if ($('push-browser').checked && 'Notification' in window) {
      if (Notification.permission === 'default') {
        try { await Notification.requestPermission(); } catch (error) { /* ignore */ }
      }
      if (Notification.permission !== 'granted') {
        $('push-browser').checked = false;
        $('settings-message').textContent = ERROR_LABELS.browserNotificationBlocked;
      }
    }
    const budgetEnabled = $('budget-enabled').checked;
    const budgetConfirm = $('budget-disable-confirm').checked;
    if (savedBudgetEnabled && !budgetEnabled && !budgetConfirm) {
      $('settings-message').textContent = '關閉預算煞車前，請先勾選了解風險。';
      return;
    }
    const selectedCurrency = $('budget-display-currency').value;
    const selectedExp = CURRENCY_EXPONENTS[selectedCurrency] ?? 2;
    const toMinor = (id) => {
      const v = numberOrNull(id);
      return v === null ? null : String(Math.round(v * (10 ** selectedExp)));
    };
    const budgetPayload = {
      enabled: budgetEnabled,
      dailyTokens: numberOrNull('budget-daily-tokens'),
      monthlyTokens: numberOrNull('budget-monthly-tokens'),
      dailyUsd: savedLegacyDailyUsd,
      monthlyUsd: savedLegacyMonthlyUsd,
      dailyMoneyMinor: toMinor('budget-daily-usd'),
      monthlyMoneyMinor: toMinor('budget-monthly-usd'),
      displayCurrency: selectedCurrency,
      budgetCurrency: selectedCurrency,
      manualFxRate: numberOrNull('budget-manual-fx'),
      manualPriceInputUsdPer1m: numberOrNull('budget-manual-price-input'),
      manualPriceOutputUsdPer1m: numberOrNull('budget-manual-price-output'),
      confirmRisk: budgetConfirm,
    };
    const lifePayload = {
      proactive: {
        quietStart: $('life-proactive-quiet-start').value,
        quietEnd: $('life-proactive-quiet-end').value,
        dailyLimit: numberOrNull('life-proactive-daily-limit'),
        minIntervalMinutes: numberOrNull('life-proactive-min-interval'),
        cooldownMinutes: numberOrNull('life-proactive-cooldown'),
        longSilenceHours: requiredNumber('life-proactive-long-silence'),
        ignoreAfterHours: requiredNumber('life-proactive-ignore-after'),
      },
      share: {
        threshold: requiredNumber('life-share-threshold'),
        recordThreshold: requiredNumber('life-share-record-threshold'),
        topicCooldownDays: requiredNumber('life-share-topic-cooldown'),
      },
      wake: {
        windows: parseWakeWindows($('life-wake-windows').value),
        maxWakesPerWindow: requiredNumber('life-wake-max-per-window'),
        maxWakesPerDay: requiredNumber('life-wake-max-per-day'),
        avoidTopOfHourMinutes: requiredNumber('life-wake-avoid-top'),
        skipChance: requiredNumber('life-wake-skip-chance'),
      },
      fetch: {
        perPlatformPerWakeMax: requiredNumber('life-fetch-per-platform'),
        youtube: {
          searchKeywordsMax: requiredNumber('life-fetch-youtube-search-keywords'),
          resultsPerKeyword: requiredNumber('life-fetch-youtube-results'),
          subscriptionVideosMax: requiredNumber('life-fetch-youtube-subscription-videos'),
          commentsPerVideoMax: requiredNumber('life-fetch-youtube-comments-per-video'),
          maxVideosWithComments: requiredNumber('life-fetch-youtube-max-videos-comments'),
          dailyUnitLimit: requiredNumber('life-fetch-youtube-daily-units'),
          dailySearchLimit: requiredNumber('life-fetch-youtube-daily-searches'),
        },
        x: {
          trackedAccountsMax: requiredNumber('life-fetch-x-tracked'),
          keywordItemsMax: requiredNumber('life-fetch-x-keywords'),
        },
        meta: { perPlatformMax: requiredNumber('life-fetch-meta-per-platform') },
      },
      memory: {
        shortTermRetentionDays: requiredNumber('life-memory-short-retention'),
        shortTermMaxRecall: requiredNumber('life-memory-short-recall'),
        longTermMaxEntries: requiredNumber('life-memory-long-entries'),
        longTermMaxRecall: requiredNumber('life-memory-long-recall'),
        diaryRetentionDays: requiredNumber('life-memory-diary-retention'),
        diaryMaxRecall: requiredNumber('life-memory-diary-recall'),
        decayHalfLifeDays: requiredNumber('life-memory-decay-half-life'),
        decayMinWeight: requiredNumber('life-memory-decay-min-weight'),
        pinWeight: requiredNumber('life-memory-pin-weight'),
      },
      appointments: {
        maxPending: requiredNumber('life-appointments-max-pending'),
        minIntervalMinutes: requiredNumber('life-appointments-min-interval'),
      },
      writes: {
        dailyPlatformPostLimit: requiredNumber('life-writes-platform-limit'),
        dailyTotalPostLimit: requiredNumber('life-writes-total-limit'),
      },
      taste: {
        baseScore: requiredNumber('life-taste-base-score'),
        likedKeywordBonus: requiredNumber('life-taste-liked-keyword-bonus'),
        likedKeywordMaxMatches: requiredNumber('life-taste-liked-keyword-max-matches'),
        likedAccountBonus: requiredNumber('life-taste-liked-account-bonus'),
        topicScoreStep: requiredNumber('life-taste-topic-score-step'),
        topicScoreMin: requiredNumber('life-taste-topic-score-min'),
        topicScoreMax: requiredNumber('life-taste-topic-score-max'),
        shareDesireBonusMax: requiredNumber('life-taste-share-desire-bonus-max'),
        moodBonusMax: requiredNumber('life-taste-mood-bonus-max'),
        freshnessBonusMax: requiredNumber('life-taste-freshness-bonus-max'),
        freshnessHalfLifeDays: requiredNumber('life-taste-freshness-half-life-days'),
        responseMoodLike: requiredNumber('life-taste-response-mood-like'),
        responseMoodDislike: requiredNumber('life-taste-response-mood-dislike'),
        responseMoodIgnore: requiredNumber('life-taste-response-mood-ignore'),
        responseTopicLike: requiredNumber('life-taste-response-topic-like'),
        responseTopicDislike: requiredNumber('life-taste-response-topic-dislike'),
        responseTopicIgnore: requiredNumber('life-taste-response-topic-ignore'),
      },
      recall: {
        shortTerm: $('life-recall-shortTerm').checked,
        longTerm: $('life-recall-longTerm').checked,
        diary: $('life-recall-diary').checked,
      },
    };
    const payload = {
      provider: $('provider').value,
      model: $('model').value.trim(),
      baseUrl: $('base-url').value.trim() || null,
      allowCustomLocalEndpoint: $('allow-custom').checked,
      requests: {
        sleep: { enabled: $('sleep-request-enabled').checked },
        daily: { enabled: $('daily-request-enabled').checked },
      },
      writeMode: $('write-mode').value,
      proactiveFrequency: $('proactive-frequency').value,
      life: lifePayload,
      taste: {
        likedKeywords: textToList($('taste-liked-keywords').value),
        dislikedKeywords: textToList($('taste-disliked-keywords').value),
        likedAccounts: textToList($('taste-liked-accounts').value),
        dislikedAccounts: textToList($('taste-disliked-accounts').value),
      },
      push: {
        browserNotification: $('push-browser').checked,
        userConfirmed: $('push-browser').checked,
        emailAddress: $('push-email').value.trim() || null,
        webhookUrl: $('push-webhook').value.trim() || null,
      },
      wellbeing: {
        region: $('wellbeing-region').value,
        identityReminder: $('identity-reminder-enabled').checked,
      },
      nickname: {
        value: $('nickname-value').value.trim() || null,
        reviewEnabled: $('nickname-review-enabled').checked,
        reviewIntervalDays: requiredNumber('nickname-interval-days'),
      },
      replyReview: {
        enabled: $('reply-review-enabled').checked,
        timeoutMinutes: requiredNumber('reply-review-timeout'),
      },
      budget: budgetPayload,
      platforms: {
        xDailyBudgetUsd: Number($('x-budget').value || 0),
        xWriteCostsUsd: {
          post: requiredNumber('x-cost-post'),
          reply: requiredNumber('x-cost-reply'),
          like: requiredNumber('x-cost-like'),
          postWithUrl: requiredNumber('x-cost-post-url'),
          replyWithUrl: requiredNumber('x-cost-reply-url'),
        },
        youtubeKeywords: textToList($('youtube-keywords').value),
        xKeywords: textToList($('x-keywords').value),
        xTrackedAccounts: textToList($('x-tracked').value),
        facebookPageId: $('facebook-page-id').value.trim() || null,
        instagramAccountId: $('instagram-account-id').value.trim() || null,
        threadsAccountId: $('threads-account-id').value.trim() || null,
      },
      credentials: {},
    };
    const selectedTimeZone = $('timezone').value || '';
    if (selectedTimeZone !== syncedTimeZone) {
      payload.timezone = selectedTimeZone || null;
      if (selectedTimeZone) payload.timezoneSource = 'user';
    }
    for (const input of document.querySelectorAll('input[id^="cred-"]')) {
      const value = input.value.trim();
      if (value) payload.credentials[input.id.slice(5)] = value;
    }
    const key = $('api-key').value.trim();
    if (key) payload.modelApiKey = key;
    lastSentSettings.clear();
    for (const id of SETTINGS_FIELD_IDS) {
      const input = $(id);
      if (input) lastSentSettings.set(id, { value: input.value, checked: Boolean(input.checked) });
    }
    const data = await api('/api/settings', { method: 'POST', body: JSON.stringify(payload) });
    $('api-key').value = '';
    $('settings-message').textContent = data.message || '已儲存。';
    renderPricingActions(null);
    renderState(data.state, { sync: true, saved: true });
    // Block any poll that was already in flight when the save finished,
    // including polls started while the save request was pending.
    stateResponseFloor = Math.max(stateResponseFloor, stateRequestSequence);
  } catch (error) {
    $('settings-message').textContent = safeErrorText(error, '儲存失敗');
  } finally {
    button.disabled = false;
  }
});

$('identity-dismiss').addEventListener('click', async () => {
  const button = $('identity-dismiss');
  button.disabled = true;
  try {
    const data = await api('/api/identity-reminder/dismiss', { method: 'POST', body: '{}' });
    renderState(data.state, { sync: false });
  } catch (error) {
    $('chat-error').textContent = safeErrorText(error, '收起提醒失敗');
  } finally {
    button.disabled = false;
  }
});
$('wake-button').addEventListener('click', async () => {
  const button = $('wake-button');
  button.disabled = true;
  try {
    const data = await api('/api/wake', { method: 'POST', body: '{}' });
    showNotice($('chat-error'), data);
    renderState(data.state, { sync: false });
  } catch (error) {
    $('chat-error').textContent = safeErrorText(error, '無法叫醒');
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
  renderPricingActions(null);
  try {
    const data = await api('/api/chat', { method: 'POST', body: JSON.stringify({ text }) });
    input.value = '';
    showNotice($('chat-error'), data);
    renderState(data.state, { sync: false, chat: true });
  } catch (error) {
    $('chat-error').textContent = safeErrorText(error, '送出失敗');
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

$('windowsill-load').addEventListener('click', () => loadWindowsill($('windowsill-date').value || null));
$('windowsill-prev').addEventListener('click', () => shiftWindowsillDate(-1));
$('windowsill-next').addEventListener('click', () => shiftWindowsillDate(1));
$('windowsill-date').addEventListener('change', () => loadWindowsill($('windowsill-date').value || null));
$('appointment-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const value = $('appointment-at').value;
  if (!value) {
    $('appointment-message').textContent = '請先選時間。';
    return;
  }
  try {
    const data = await api('/api/appointments', {
      method: 'POST',
      body: JSON.stringify({
        at: new Date(value).toISOString(),
        activity: $('appointment-activity').value,
        note: $('appointment-note').value.trim() || null,
      }),
    });
    $('appointment-message').textContent = data.message || '已排入。';
    $('appointment-at').value = '';
    $('appointment-note').value = '';
    renderState(data.state, { sync: false });
  } catch (error) {
    $('appointment-message').textContent = safeErrorText(error, '預約失敗');
  }
});

refresh(true);
loadWindowsill(null);
setInterval(() => { if (!document.hidden && !busy) refresh(false); }, 4000);
</script>
</body>
</html>`;
}
