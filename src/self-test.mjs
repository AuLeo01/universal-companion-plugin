// Platform connection self-test: read-only probes that never post, reply,
// like, or create comments. They use the same allowlisted adapters as normal
// reads; no real credential is required for the tests (all mocked). Failures
// return only a plain-language category, a next-step message, and the fixed
// reminder; platform error bodies are never returned to the page.

import { redactSecrets } from './allowlist.mjs';
import {
  ERROR_REMINDER, classifySafeError, errorCategoryTitle, formatErrorText,
} from './safe-errors.mjs';

export const SELF_TEST_PLATFORMS = Object.freeze(['youtube', 'x', 'meta']);
export const SELF_TEST_X_COST_USD = 0.01;

export const SELF_TEST_COST_NOTES = Object.freeze({
  youtube: '只讀取，不發文、不建立留言或按讚；會用少量讀取配額（通常 1 個單位）。',
  x: `只讀取 users/me，不發文；本次費用上限 US$${SELF_TEST_X_COST_USD.toFixed(3)}，會占用 X 每日預算。`,
  meta: '只讀取粉專／帳號基本資料，不發文；Meta 讀取不列入本機配額帳本。',
});

function safeDetail(value, secrets = []) {
  return redactSecrets(value, secrets, { maxLength: 300 });
}

function collectSecretValues(credentialFlags) {
  if (!credentialFlags || typeof credentialFlags !== 'object') return [];
  const values = [];
  for (const value of Object.values(credentialFlags)) {
    if (typeof value === 'string' && value.trim().length >= 4) values.push(value);
  }
  return values;
}

export function classifySelfTestError(error) {
  return classifySafeError(error);
}

function makeResult(platform, { ok, category, message, prefix = null }, secrets = []) {
  const resolvedCategory = ok ? 'ok' : category;
  const safePrefix = ok || typeof prefix !== 'string' || prefix.trim() === ''
    ? null : safeDetail(prefix, secrets) ?? prefix;
  return Object.freeze({
    platform,
    ok,
    category: resolvedCategory,
    title: errorCategoryTitle(resolvedCategory),
    prefix: safePrefix,
    message: safeDetail(message, secrets) ?? (ok ? '連線成功。' : '自檢失敗。'),
    reminder: ok ? null : ERROR_REMINDER,
    costNote: SELF_TEST_COST_NOTES[platform] ?? '',
  });
}

function failResult(platform, category, prefix, _error = null, secrets = []) {
  return makeResult(platform, {
    ok: false,
    category,
    prefix,
    message: formatErrorText(category, { prefix }),
  }, secrets);
}

function hasXCredential(flags) {
  return Boolean(flags?.xBearerToken
    || (flags?.xClientId && flags?.xClientSecret && flags?.xRefreshToken));
}

async function selfTestYouTube({ companion }, secrets = []) {
  const adapter = companion?.youtube;
  if (!adapter) {
    return failResult('youtube', 'config',
      'YouTube 尚未設定可用憑據',
      null, secrets);
  }
  try {
    // API-key-only setups cannot call channels.list(mine=true). Probe one
    // public video instead, so the self-test actually checks that key.
    const publicOnly = adapter.hasOAuth === false;
    const response = publicOnly
      ? await adapter.checkPublicRead()
      : await adapter.getMyChannel();
    const item = Array.isArray(response?.items) ? response.items[0] : null;
    const title = safeDetail(item?.snippet?.title, secrets);
    let message;
    if (publicOnly) {
      message = title
        ? `YouTube 連線成功：已用 API key 讀取公開影片「${title}」（只讀，不發文）。`
        : 'YouTube 連線成功：已用 API key 讀取公開影片資料（只讀，不發文）。';
    } else {
      message = title
        ? `YouTube 連線成功：已讀取授權頻道「${title}」。`
        : 'YouTube 憑據有效，但授權帳號沒有可讀取的頻道；發文與留言可能無法使用。';
    }
    return makeResult('youtube', { ok: true, message }, secrets);
  } catch (error) {
    const category = classifySelfTestError(error);
    const prefixes = {
      credentials: 'YouTube 憑據錯誤或已失效',
      quota: 'YouTube 今日額度已用完',
      permission: 'YouTube 權限不足',
      network: 'YouTube 連不上',
      config: 'YouTube 設定不完整',
      other: 'YouTube 自檢失敗',
    };
    return failResult('youtube', category, prefixes[category], error, secrets);
  }
}

async function selfTestX({ companion, settings, credentialFlags }, secrets = []) {
  const adapter = companion?.x;
  const budget = Number(settings?.platforms?.xDailyBudgetUsd) || 0;
  if (!adapter) {
    if (!hasXCredential(credentialFlags)) {
      return failResult('x', 'config',
        'X 尚未設定憑據', null, secrets);
    }
    if (budget <= 0) {
      return failResult('x', 'config',
        `X 每日預算需大於 0 才能自檢（只讀取 users/me，費用上限 US$${SELF_TEST_X_COST_USD.toFixed(3)}）`, null, secrets);
    }
    return failResult('x', 'config', 'X 尚未啟用', null, secrets);
  }
  try {
    const id = await adapter.verifyOwnIdentity();
    return makeResult('x', {
      ok: true,
      message: `X 連線成功：已確認授權帳號（ID ${safeDetail(id, secrets) ?? '未知'}）；本次只讀取 users/me，費用上限 US$${SELF_TEST_X_COST_USD.toFixed(3)}，不發文。`,
    }, secrets);
  } catch (error) {
    const category = classifySelfTestError(error);
    const prefixes = {
      credentials: 'X 憑據錯誤或已失效',
      quota: 'X 額度用完或每日預算不足',
      permission: 'X 權限不足',
      network: 'X 連不上',
      config: 'X 設定不完整',
      other: 'X 自檢失敗',
    };
    return failResult('x', category, prefixes[category], error, secrets);
  }
}

async function selfTestMeta({ companion, settings }, secrets = []) {
  const adapter = companion?.meta;
  if (!adapter) {
    return failResult('meta', 'config',
      'Meta 尚未設定可用憑據', null, secrets);
  }
  const platforms = settings?.platforms ?? {};
  const surfaces = [
    { key: 'facebookPage', label: 'Facebook 粉專', id: platforms.facebookPageId,
      call: (id) => adapter.getFacebookPage(id) },
    { key: 'instagramProfessional', label: 'Instagram 專業帳號', id: platforms.instagramAccountId,
      call: (id) => adapter.getInstagramProfessionalAccount(id) },
    { key: 'threads', label: 'Threads 帳號', id: platforms.threadsAccountId,
      call: (id) => adapter.getThreadsProfile(id) },
  ];
  const configured = surfaces.filter((surface) => surface.id);
  if (configured.length === 0) {
    return failResult('meta', 'config',
      'Meta 尚未填帳號 ID', null, secrets);
  }
  const succeeded = [];
  let firstError = null;
  let firstSurface = null;
  for (const surface of configured) {
    try {
      await surface.call(surface.id);
      succeeded.push(surface.label);
    } catch (error) {
      if (!firstError) {
        firstError = error;
        firstSurface = surface;
      }
    }
  }
  if (firstError) {
    const category = classifySelfTestError(firstError);
    const prefixes = {
      credentials: `${firstSurface.label} 憑據錯誤或已失效`,
      quota: `${firstSurface.label} 額度用完或受到速率限制`,
      permission: `${firstSurface.label} 權限不足`,
      network: 'Meta 連不上',
      config: `${firstSurface.label} 設定不完整`,
      other: `${firstSurface.label} 自檢失敗`,
    };
    return failResult('meta', category, prefixes[category], firstError, secrets);
  }
  return makeResult('meta', {
    ok: true,
    message: `Meta 連線成功：已讀取 ${succeeded.join('、')}。`,
  }, secrets);
}

export async function selfTestPlatform(platform, context = {}) {
  if (!SELF_TEST_PLATFORMS.includes(platform)) {
    throw new TypeError(`unsupported self-test platform: ${platform}`);
  }
  const secrets = collectSecretValues(context.credentialFlags);
  if (platform === 'youtube') return selfTestYouTube(context, secrets);
  if (platform === 'x') return selfTestX(context, secrets);
  return selfTestMeta(context, secrets);
}
