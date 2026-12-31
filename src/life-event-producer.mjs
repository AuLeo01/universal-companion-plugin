// Producer for life-event appraisal fields. Model-produced values ride along
// with the ordinary chat reply (no extra model call); anything missing or
// malformed falls back to honest rule defaults instead of invented feelings.

import { LIFE_EVENT_STANCES, defaultAppraisal } from './life-events.mjs';

export const LIFE_EVENT_MARKER = '[[life-event:';

const MOOD_BY_STANCE = Object.freeze({
  curious: 0.08, happy: 0.15, moved: 0.12, worried: -0.12, bored: -0.06, neutral: 0,
});

function cleanText(value, max) {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\s+/g, ' ').trim();
  if (!text) return null;
  return [...text].slice(0, max).join('');
}

function clampMood(value, stance) {
  const number = typeof value === 'number' && Number.isFinite(value)
    ? value : (MOOD_BY_STANCE[stance] ?? 0);
  return Math.max(-0.3, Math.min(0.3, Math.round(number * 1000) / 1000));
}

// Normalize untrusted appraisal input (model metadata or rule output).
// Returns null when there is nothing usable.
export function normalizeAppraisal(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const stance = LIFE_EVENT_STANCES.includes(raw.stance) ? raw.stance : null;
  const reason = cleanText(raw.reason, 80);
  if (!stance || !reason) return null;
  return {
    appraisal: { stance, reason },
    mood_delta: clampMood(raw.mood_delta, stance),
    open_thread: cleanText(raw.open_thread, 80),
    summary: cleanText(raw.summary, 120),
  };
}

// Prompt fragment asking the model to append one metadata line after its
// visible reply. The host strips it before display and storage of the reply.
export function lifeEventPromptHint() {
  return [
    '',
    '在回覆的最後，另起一行附上你這次互動的感受紀錄，格式固定如下（這一行不會顯示給使用者）：',
    `${LIFE_EVENT_MARKER}{"summary":"一句話摘要這次聊了什麼","stance":"curious|happy|moved|worried|bored|neutral 其中一個","reason":"為什麼是這個感受","mood_delta":-0.3 到 0.3 的數字,"open_thread":"還沒聊完、之後想接著聊的事，沒有就填 null"}]]`,
    'summary 不超過 60 字，reason 與 open_thread 不超過 40 字；不要在紀錄裡抄使用者的原句。',
  ].join('\n');
}

// Split a model reply into visible text plus optional appraisal metadata.
// A malformed marker is stripped from the visible text and ignored.
export function extractLifeEventMeta(rawText) {
  const text = String(rawText ?? '');
  const index = text.lastIndexOf(LIFE_EVENT_MARKER);
  if (index === -1) return { text: text.trim(), meta: null };
  const visible = text.slice(0, index).split(LIFE_EVENT_MARKER)[0].trim();
  const tail = text.slice(index + LIFE_EVENT_MARKER.length).trim();
  if (!tail.endsWith(']]')) return { text: visible, meta: null };
  try {
    const parsed = JSON.parse(tail.slice(0, -2));
    return { text: visible, meta: normalizeAppraisal(parsed) };
  } catch {
    return { text: visible, meta: null };
  }
}

// Rule-based appraisal from the existing content score. This only restates
// what the scoring already decided; it never invents a feeling without a
// score to stand on.
export function appraisalFromScore(score, { shared = false } = {}) {
  if (typeof score !== 'number' || !Number.isFinite(score)) return null;
  if (shared || score >= 60) {
    return normalizeAppraisal({
      stance: score >= 80 ? 'happy' : 'curious',
      reason: shared ? '這則內容讓我想分享給你看。' : '這則內容勾起我的好奇。',
      mood_delta: score >= 80 ? 0.15 : 0.08,
      open_thread: shared ? '想聽聽你看完這則內容的想法' : null,
    });
  }
  if (score >= 30) {
    return normalizeAppraisal({
      stance: 'curious', reason: '先記下來，之後再慢慢看。', mood_delta: 0.03,
    });
  }
  return normalizeAppraisal({
    stance: 'bored', reason: '這則內容不太合我的胃口。', mood_delta: -0.04,
  });
}

// Honest defaults per event kind when no model and no score are available.
export function ruleAppraisal(kind, { hasModel = false } = {}) {
  if (!hasModel) {
    return { appraisal: defaultAppraisal(false), mood_delta: 0, open_thread: null, summary: null };
  }
  const byKind = {
    diary: { stance: 'moved', reason: '把今天寫下來，心裡踏實了一點。', mood_delta: 0.06 },
    appointment: { stance: 'happy', reason: '自己排好的小事完成了。', mood_delta: 0.08 },
    share: { stance: 'happy', reason: '把看到的東西分享出去了。', mood_delta: 0.1 },
    system: { stance: 'neutral', reason: '作息的自然切換。', mood_delta: 0 },
    chat: { stance: 'neutral', reason: '先記下來，慢慢想。', mood_delta: 0 },
    content_seen: { stance: 'neutral', reason: '先記下來，慢慢想。', mood_delta: 0 },
  };
  return normalizeAppraisal(byKind[kind] ?? byKind.chat);
}
