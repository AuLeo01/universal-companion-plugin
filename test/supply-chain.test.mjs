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
});
