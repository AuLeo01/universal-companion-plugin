# Persona templates

A persona describes who the companion presents as. It is host-supplied
configuration, validated by `validatePersona()` / `loadPersonaJson()`
(`src/persona.mjs`) and passed to `createUniversalCompanion({ persona })`.
Persona interests feed discovery taste scoring; `boundaries.avoidTopics`
are hard-filtered by the discovery pipeline.

- [`template.json`](template.json) — blank template with every field.
- [`example.json`](example.json) — a filled example.

## Fields

| Field | Meaning |
| --- | --- |
| `name` | Display name (required). |
| `personality.traits[]` / `personality.description` | Character traits and a short description. |
| `schedule.timezone` | IANA timezone, e.g. `Asia/Taipei`. |
| `schedule.activeWindows[]` / `quietWindows[]` | `HH:MM` windows (overnight allowed). |
| `speakingStyle.tone` / `catchphrases[]` | Voice guidance for generated text. |
| `speakingStyle.emojiUse` | `never` / `sparingly` / `often`. |
| `speakingStyle.maxPostLength` | Optional self-imposed post length cap. |
| `interests[]` | `{ topic, weight (0,10], keywords[] }`, or a bare topic string (weight 1). |
| `boundaries.avoidTopics[]` / `boundaries.notes` | Topics the companion must not surface. |

## Validation rules

- Unknown keys are rejected at every level, so typos fail loudly.
- Every text field passes the SafetyGate: a persona file must never
  contain credentials, tokens, or local paths.
- The validated persona is deeply frozen; later mutation of the input
  object cannot change it.
- The persona is not persisted into companion state; the host supplies it
  on each start, like credentials.

---

## 繁體中文摘要

人設描述陪伴者呈現的形象，由宿主提供，經 `validatePersona()` /
`loadPersonaJson()` 驗證後傳入 `createUniversalCompanion({ persona })`。
興趣供發現流水線打分，`boundaries.avoidTopics` 會被硬性過濾。
`template.json` 是空白模板，`example.json` 是填好的範例。
未知欄位一律拒絕；所有文字都過 SafetyGate，人設檔不得含憑據或本機路徑；
驗證結果深層凍結；人設不落盤，每次啟動由宿主提供。
