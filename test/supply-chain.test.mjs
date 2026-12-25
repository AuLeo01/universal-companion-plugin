import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

async function filesUnder(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await filesUnder(path));
    else files.push(path);
  }
  return files;
}

test('source has no telemetry or China-platform endpoints and no runtime dependencies', async () => {
  const root = new URL('..', import.meta.url).pathname;
  const packageJson = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  assert.equal(packageJson.dependencies, undefined);

  const sourceFiles = await filesUnder(join(root, 'src'));
  const source = (await Promise.all(sourceFiles.map((file) => readFile(file, 'utf8')))).join('\n');
  assert.doesNotMatch(source, /bilibili|douyin|xiaohongshu|weibo|analytics|sentry/i);
  assert.doesNotMatch(source, /telemetry\s*:\s*true/i);
  assert.doesNotMatch(source, /https?:\/\/(?!\$\{|www\.googleapis\.com|api\.x\.com|graph\.facebook\.com|graph\.instagram\.com|graph\.threads\.net|api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com|127\.0\.0\.1)/);
});

test('CI actions are pinned to full commit SHAs', async () => {
  const root = new URL('..', import.meta.url).pathname;
  const workflow = await readFile(join(root, '.github/workflows/ci.yml'), 'utf8');
  const uses = [...workflow.matchAll(/uses:\s*([^\s]+)/g)].map((match) => match[1]);
  assert.ok(uses.length >= 2);
  for (const ref of uses) assert.match(ref, /^actions\/[a-z-]+@[0-9a-f]{40}$/);
});

test('charter is described as visible to repository readers, not publicly visible', async () => {
  const root = new URL('..', import.meta.url).pathname;
  const charter = await readFile(join(root, 'docs/foundation/2235-civilization-charter.md'), 'utf8');
  const readme = await readFile(join(root, 'README.md'), 'utf8');
  assert.match(charter, /對本倉庫的讀者可見/);
  assert.doesNotMatch(charter, /公開可見/);
  assert.match(readme, /visible to readers of this repository/);
  // Charter text is preserved verbatim; compressed paraphrases must not return.
  for (const sentence of [
    'AI是文明基礎設施。', 'AI不是人格。', 'AI不是公民。', 'AI不是權利主體。',
    'AI永遠是工具。', '所有AI行為的責任，最終都由自然人承擔。',
    '文明保障人民基本生存權。', '生存權不得依附工作權。',
    '任何自然人都不得因為失業、疾病、能力不足、財富不足而失去生存資格。',
    '文明保障人民取得能力的權利。', '教育、知識、基礎AI能力視同公共基礎設施。',
    '文明不保證財富平等。', '但保證生存平等與能力平等。',
    '文明認為：', '能力不是稀缺品。', '意義才是稀缺品。',
    '文明鼓勵創造價值，', '但不強迫人民參與競爭。',
  ]) assert.ok(charter.includes(sentence), `missing verbatim sentence: ${sentence}`);
  assert.doesNotMatch(charter, /AI 是文明基礎設施，不是人格/);
  assert.doesNotMatch(charter, /^3\. 保障人民/m);
  assert.doesNotMatch(charter, /^7\. 鼓勵創造價值/m);
});
