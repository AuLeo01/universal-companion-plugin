import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LocalCompanionHost, startLocalHost } from '../src/host-entry.mjs';

const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));

function stateLabel(snapshot) {
  const requests = snapshot.requests;
  const scene = (value) => (value?.enabled ? '開啟' : '關閉');
  return `睡眠撒嬌：${scene(requests?.sleep)}；日常討食：${scene(requests?.daily)}`;
}

/**
 * Human-readable startup summary. It only reports whether a key exists,
 * never a value, and never prints the local session token.
 */
export function localHostSummary(host) {
  const snapshot = host.snapshot();
  const persona = snapshot.persona
    ? `${snapshot.persona.name}${snapshot.warning ? `（注意：${snapshot.warning}）` : ''}`
    : `未載入${snapshot.warning ? `（${snapshot.warning}）` : ''}`;
  const model = snapshot.model.provider
    ? `${snapshot.model.provider} / ${snapshot.model.model}`
    : '未設定';
  const keyState = snapshot.model.provider === 'local'
    ? '本機模型不需要金鑰'
    : (snapshot.model.hasApiKey ? '已設定 API 金鑰（不顯示內容）' : '尚未設定 API 金鑰');
  const write = snapshot.write;
  const writeLine = write?.policy?.enabled
    ? `平台寫入：開啟（預設模式 ${write.mode === 'auto' ? 'auto 自動送出' : 'pending 草稿先等你確認'}；可在設定一鍵關閉）`
    : '平台寫入：關閉（由使用者關閉，重開仍保持關閉）';
  const credentials = snapshot.credentials ?? {};
  const platformLine = [
    `YouTube：${credentials.hasYoutube ? '已設定憑據' : '未設定憑據（不讀取）'}`,
    `X：${snapshot.settings?.platforms?.xDailyBudgetUsd > 0 ? `每日上限 ${snapshot.settings.platforms.xDailyBudgetUsd} 美元` : '關閉（每日費用上限 0）'}`,
    `Meta：粉專${credentials.hasFacebook ? '已設定' : '未設定'}／IG${credentials.hasInstagram ? '已設定' : '未設定'}／Threads${credentials.hasThreads ? '已設定' : '未設定'}`,
  ].join('；');
  const life = snapshot.life;
  return [
    'Universal Companion Plugin｜本地宿主（本機網頁）',
    '只綁 127.0.0.1（localhost）；只有這台電腦連得上，區網其他裝置連不到。',
    writeLine,
    `網路平台：${platformLine}（個人帳號不支援；憑據只存在本機 .env，不顯示內容）`,
    `生活閉環：主動頻率 ${life?.proactiveFrequency ?? 'restraint'}（永遠開啟）；推送只到本機網頁${life?.push?.browserNotification ? '與已允許的瀏覽器通知' : '（瀏覽器通知未開）'}；Email／Webhook 只留欄位未實作`,
    `窗台足跡：${snapshot.windowsill?.today ? '可依日期回看，已保存' : '尚未有紀錄'}`,
    `模型：${model}（${keyState}）`,
    `模型狀態：${snapshot.model.error ? `尚未可用：${snapshot.model.error}` : '設定完成（第一次聊天時才會連線）'}`,
    `人設：${persona}`,
    `撒嬌設定：${stateLabel(snapshot)}`,
    `狀態資料夾：${host.stateDir}（重開會接續）`,
  ];
}

function openBrowser(url, platform = process.platform) {
  let command;
  let args;
  if (platform === 'win32') {
    command = 'cmd.exe';
    args = ['/c', 'start', '', url];
  } else if (platform === 'darwin') {
    command = 'open';
    args = [url];
  } else {
    command = 'xdg-open';
    args = [url];
  }
  try {
    const child = spawn(command, args, {
      stdio: 'ignore',
      detached: platform !== 'win32',
      windowsHide: true,
    });
    child.on('error', () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}

async function main() {
  const args = new Set(process.argv.slice(2));
  if (args.has('--help') || args.has('-h')) {
    console.log('用法：node scripts/local-host.mjs [--check | --smoke]');
    console.log('  --check  只建立宿主、顯示摘要後結束（不開網頁、不啟動伺服器）');
    console.log('  --smoke  短暫啟動本機網頁伺服器後結束（測試用）');
    console.log('不加參數：啟動本機網頁並開啟瀏覽器，按 Ctrl+C 或關閉視窗結束。');
    return;
  }
  const checkOnly = args.has('--check');
  const smoke = args.has('--smoke') || process.env.UCP_LOCAL_HOST_SMOKE === '1';
  if (checkOnly) {
    const host = new LocalCompanionHost({ root: projectRoot });
    for (const line of localHostSummary(host)) console.log(line);
    console.log('本機網頁：檢查模式不啟動；請雙擊啟動檔或執行 node scripts/local-host.mjs。');
    host.close();
    return;
  }
  const started = await startLocalHost({
    root: projectRoot,
    proactiveIntervalMs: smoke ? 0 : undefined,
  });
  for (const line of localHostSummary(started.host)) console.log(line);
  console.log(`本機網頁：${started.url}`);
  if (smoke) {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 150));
    await started.close();
    console.log('本地宿主測試啟動成功（已關閉）。');
    return;
  }
  const opened = openBrowser(started.url);
  if (!opened) console.log('無法自動開啟瀏覽器；請把上方網址貼到瀏覽器。');
  console.log('請在開啟的本機網頁設定模型與聊天。按 Ctrl+C 或關閉此視窗即可結束。');
  await new Promise((resolvePromise) => {
    let closing = false;
    const shutdown = () => {
      if (closing) return;
      closing = true;
      started.close().then(resolvePromise, resolvePromise);
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
    started.server.once('close', resolvePromise);
  });
}

function samePath(left, right) {
  try {
    const a = realpathSync(left);
    const b = realpathSync(right);
    return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
  } catch {
    return resolve(left) === resolve(right);
  }
}

const invokedDirectly = process.argv[1]
  && samePath(process.argv[1], fileURLToPath(import.meta.url));
if (invokedDirectly) {
  main().catch((error) => {
    console.error(`本地宿主無法啟動：${error.message}`);
    process.exitCode = 1;
  });
}
