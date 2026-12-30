// Pure expression helpers: nickname conventions, local sticker catalog
// naming, dream-summary text, and second-level reply review defaults. This
// module has no filesystem, network, or host dependencies so it stays in the
// core logic library and can be tested without a browser or HTTP server.

export const NICKNAME_POLICY = Object.freeze({
  maxLength: 20,
  reviewIntervalDays: 30,
  reviewIntervalMinDays: 1,
  reviewIntervalMaxDays: 365,
  patterns: Object.freeze([
    /^(?:請|以後|之後)?叫我[「『"']?([^「」『』"'，。！？!?\s]{1,20})[」』"']?$/u,
    /^你可以叫我[「『"']?([^「」『』"'，。！？!?\s]{1,20})[」』"']?$/u,
    /^我的稱呼是[「『"']?([^「」『』"'，。！？!?\s]{1,20})[」』"']?$/u,
    /^稱呼我為[「『"']?([^「」『』"'，。！？!?\s]{1,20})[」』"']?$/u,
  ]),
});

export const STICKER_POLICY = Object.freeze({
  defaultEmotion: 'neutral',
  maxStickers: 100,
  maxNameLength: 40,
  extensions: Object.freeze(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg']),
  emotions: Object.freeze({
    happy: Object.freeze({ label: '開心', tags: Object.freeze(['開心', '快樂', '高興', '笑']) }),
    sad: Object.freeze({ label: '難過', tags: Object.freeze(['難過', '傷心', '哭']) }),
    angry: Object.freeze({ label: '生氣', tags: Object.freeze(['生氣', '怒', '氣']) }),
    surprised: Object.freeze({ label: '驚訝', tags: Object.freeze(['驚訝', '吃驚', '嚇到']) }),
    love: Object.freeze({ label: '喜歡', tags: Object.freeze(['喜歡', '愛心', '撒嬌']) }),
    tired: Object.freeze({ label: '累了', tags: Object.freeze(['累了', '想睡', '疲倦']) }),
    neutral: Object.freeze({ label: '平常', tags: Object.freeze(['平常', '一般', '中性']) }),
  }),
});

export const DREAM_POLICY = Object.freeze({
  retentionDays: 90,
  maxSourceEntries: 8,
  maxSnippetChars: 120,
});

export const REPLY_REVIEW_POLICY = Object.freeze({
  defaultEnabled: true,
  defaultTimeoutMinutes: 1440,
  timeoutMinMinutes: 1,
  timeoutMaxMinutes: 43200,
  actions: Object.freeze(['preview', 'edit', 'approve', 'reject']),
});

function cleanNickname(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().replace(/^[「『"']+|[」』"']+$/gu, '');
  if (trimmed === '' || trimmed.length > NICKNAME_POLICY.maxLength) return null;
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  return trimmed;
}

/** Parse one of the fixed nickname-change sentences. */
export function parseNicknameCommand(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (trimmed === '' || trimmed.length > 80) return null;
  for (const pattern of NICKNAME_POLICY.patterns) {
    const match = pattern.exec(trimmed);
    if (!match) continue;
    const value = cleanNickname(match[1]);
    if (value !== null) return Object.freeze({ value });
  }
  return null;
}

export function normalizeNickname(value) {
  if (value === null || value === undefined || value === '') return null;
  return cleanNickname(value);
}

export function nicknameReviewMessage(nickname, intervalDays = NICKNAME_POLICY.reviewIntervalDays) {
  const name = normalizeNickname(nickname);
  if (name === null) return null;
  return `想跟你確認一下：這 ${intervalDays} 天我還是叫你「${name}」嗎？想改的話跟我說「叫我○○」就好；不想收到這個回顧提醒，可以在設定關閉。`;
}

export function normalizeEmotionTag(tag) {
  if (typeof tag !== 'string') return null;
  const value = tag.trim().toLowerCase();
  if (Object.hasOwn(STICKER_POLICY.emotions, value)) return value;
  for (const [key, emotion] of Object.entries(STICKER_POLICY.emotions)) {
    if (emotion.tags.some((label) => label.toLowerCase() === value)) return key;
  }
  return null;
}

export function emotionLabel(key) {
  return STICKER_POLICY.emotions[key]?.label ?? STICKER_POLICY.emotions[STICKER_POLICY.defaultEmotion].label;
}

export function stickerSafetyText(sticker) {
  if (!sticker || typeof sticker !== 'object') return '';
  const name = typeof sticker.name === 'string' ? sticker.name : '';
  const emotion = typeof sticker.emotion === 'string' ? sticker.emotion : STICKER_POLICY.defaultEmotion;
  return `${name} ${emotion} ${emotionLabel(emotion)}`.trim();
}

/**
 * Parse `<emotion>_<name>.<ext>`, `<emotion>-<name>.<ext>`, or a file inside
 * an emotion-named directory. Unknown prefixes fall back to neutral.
 */
export function parseStickerFileName(fileName, directory = '') {
  if (typeof fileName !== 'string' || fileName.trim() === '') return null;
  const base = fileName.trim().split(/[\\/]/u).pop();
  const dot = base.lastIndexOf('.');
  const extension = dot > 0 ? base.slice(dot).toLowerCase() : '';
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const parts = String(directory ?? '').split(/[\\/]/u).filter(Boolean);
  let emotion = null;
  for (const part of parts) {
    emotion = normalizeEmotionTag(part);
    if (emotion !== null) break;
  }
  let name = stem;
  if (emotion === null) {
    const split = /^([^_-]+)[_-](.+)$/u.exec(stem);
    if (split) {
      const tag = normalizeEmotionTag(split[1]);
      if (tag !== null) {
        emotion = tag;
        name = split[2];
      }
    }
  }
  if (emotion === null) emotion = STICKER_POLICY.defaultEmotion;
  name = name.trim().slice(0, STICKER_POLICY.maxNameLength) || stem.slice(0, STICKER_POLICY.maxNameLength);
  return Object.freeze({ emotion, name, extension });
}

export function isStickerExtension(extension) {
  return STICKER_POLICY.extensions.includes(String(extension ?? '').toLowerCase());
}

/**
 * Build the local dream summary from recent diary/note entries. The caller
 * supplies already-safe entries with a `date` key (local calendar day).
 * No model is called and the text says plainly that it is a local summary,
 * not an experienced dream.
 */
export function buildDreamSummary({
  entries = [],
  at = null,
  retentionDays = DREAM_POLICY.retentionDays,
  maxSourceEntries = DREAM_POLICY.maxSourceEntries,
  maxSnippetChars = DREAM_POLICY.maxSnippetChars,
} = {}) {
  const now = at instanceof Date ? at : new Date(at ?? Date.now());
  const cutoff = now.getTime() - retentionDays * 24 * 60 * 60 * 1000;
  const usable = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry || typeof entry !== 'object') continue;
    if (entry.errorCategory) continue;
    if (typeof entry.text !== 'string' || entry.text.trim() === '') continue;
    const when = new Date(entry.at ?? entry.createdAt ?? NaN);
    if (Number.isNaN(when.getTime())) continue;
    if (when.getTime() < cutoff || when.getTime() > now.getTime()) continue;
    const date = typeof entry.date === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(entry.date)
      ? entry.date : when.toISOString().slice(0, 10);
    usable.push({ date, text: entry.text.trim().replace(/\s+/gu, ' '), at: when.getTime() });
  }
  usable.sort((a, b) => b.at - a.at);
  const selected = usable.slice(0, Math.max(0, maxSourceEntries));
  const sourceDates = [...new Set(selected.map((entry) => entry.date))].sort();
  const snippets = selected.map((entry) => {
    const text = entry.text.length > maxSnippetChars
      ? `${entry.text.slice(0, Math.max(1, maxSnippetChars - 1))}…`
      : entry.text;
    return `（${entry.date}）${text}`;
  });
  const intro = '這是我睡前在本地整理的摘要，沒有呼叫模型，也不是我真的經歷過的夢。';
  const datesLine = sourceDates.length > 0 ? sourceDates.join('、') : '無';
  const body = snippets.length > 0
    ? snippets.join('；')
    : `最近 ${retentionDays} 天沒有可整理的日記或隨筆。`;
  return Object.freeze({
    text: `${intro}\n來源日期：${datesLine}\n摘要：${body}`,
    sourceDates: Object.freeze(sourceDates),
    sourceCount: selected.length,
    localOnly: true,
    modelCalls: 0,
  });
}
