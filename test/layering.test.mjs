import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as coreApi from '../src/index.mjs';
import * as hostApi from '../src/host-entry.mjs';
import { validatePersona } from '../src/persona.mjs';
import { validateHostPersona, validatePersonaHost } from '../src/host/persona.mjs';
import { classifyModelFailure } from '../src/models.mjs';

const srcDir = dirname(fileURLToPath(new URL('../src/index.mjs', import.meta.url)));
const indexFile = resolve(srcDir, 'index.mjs');

function stripComments(source) {
  return source.replace(
    /(['"`])(?:\\.|(?!\1)[^\\])*\1|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    (match, quote) => (quote ? match : ''),
  );
}

function collectImportSpecifiers(source) {
  const text = stripComments(source);
  const specifiers = new Set();
  const staticPattern = /\b(?:import|export)\s+(?:[\s\S]*?\bfrom\s*)?['"]([^'"]+)['"]/g;
  const dynamicPattern = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const pattern of [staticPattern, dynamicPattern]) {
    let match;
    while ((match = pattern.exec(text)) !== null) {
      specifiers.add(match[1]);
    }
  }
  return specifiers;
}

function collectImportGraph(entryFile) {
  const files = new Set();
  const builtins = new Set();
  const bare = new Set();
  const pending = [resolve(entryFile)];
  while (pending.length > 0) {
    const file = pending.pop();
    if (files.has(file)) continue;
    files.add(file);
    const source = readFileSync(file, 'utf8');
    for (const specifier of collectImportSpecifiers(source)) {
      if (specifier.startsWith('node:')) {
        builtins.add(specifier);
      } else if (specifier.startsWith('.') || specifier.startsWith('/')) {
        pending.push(resolve(dirname(file), specifier));
      } else {
        bare.add(specifier);
      }
    }
  }
  return { files, builtins, bare };
}

test('core entry exports core logic only; host APIs load from the host entry', () => {
  for (const name of [
    'RequestTracker', 'REQUEST_CHANCE', 'REQUEST_COOLDOWN_MS', 'REQUEST_IGNORE_AFTER_MS',
    'SLEEP_REQUEST_LINES', 'DAILY_REQUEST_LINES', 'DEFAULT_SLEEP_FAREWELL',
    'assertRequestLineAllowed', 'isRefusalText',
    'LocalCompanionHost', 'startLocalHost', 'renderLocalHostHtml',
    'StateStore', 'FileQuotaStore', 'SchedulerHost',
    'validatePersonaHost', 'validateHostPersona',
  ]) {
    assert.equal(coreApi[name], undefined, `core entry must not export ${name}`);
  }
  assert.equal(typeof coreApi.createUniversalCompanion, 'function');
  assert.equal(typeof coreApi.validatePersona, 'function');
  assert.equal(typeof coreApi.classifyModelFailure, 'function');
  for (const name of [
    'RequestTracker', 'REQUEST_CHANCE', 'SLEEP_REQUEST_LINES', 'DAILY_REQUEST_LINES',
    'LocalCompanionHost', 'startLocalHost', 'StateStore', 'FileQuotaStore',
    'validatePersonaHost', 'validateHostPersona', 'renderLocalHostHtml',
  ]) {
    assert.notEqual(hostApi[name], undefined, `host entry must export ${name}`);
  }
});

test('core entry recursive import graph excludes host-layer modules and node:http', () => {
  const graph = collectImportGraph(indexFile);
  const relativeFiles = [...graph.files]
    .map((file) => relative(srcDir, file).split(sep).join('/'))
    .sort();
  for (const forbidden of [
    'host.mjs',
    'host-entry.mjs',
    'local-host.mjs',
    'local-host-ui.mjs',
    'host/requests.mjs',
    'host/persona.mjs',
  ]) {
    assert.equal(
      relativeFiles.includes(forbidden),
      false,
      `core entry import graph must not include src/${forbidden}: ${relativeFiles.join(', ')}`,
    );
  }
  for (const builtin of ['node:http', 'node:https', 'node:http2']) {
    assert.equal(graph.builtins.has(builtin), false, `core entry import graph must not include ${builtin}`);
  }
  assert.equal(graph.bare.size, 0, `core entry import graph has bare imports: ${[...graph.bare].join(', ')}`);
  assert.ok(relativeFiles.includes('state.mjs'), 'core entry should reach the core-dependable state module');
  assert.ok(relativeFiles.includes('factory.mjs'), 'core entry should reach the factory');
});

test('compatibility host module re-exports state helpers from the core-dependable module', () => {
  const hostSource = readFileSync(new URL('../src/host.mjs', import.meta.url), 'utf8');
  assert.match(hostSource, /export\s+\*\s+from\s+['"]\.\/state\.mjs['"]/);
  const graph = collectImportGraph(fileURLToPath(new URL('../src/host-entry.mjs', import.meta.url)));
  const relativeFiles = [...graph.files].map((file) => relative(srcDir, file).split(sep).join('/'));
  assert.ok(relativeFiles.includes('host.mjs'));
  assert.ok(relativeFiles.includes('state.mjs'));
  assert.ok(relativeFiles.includes('local-host.mjs'));
});

test('core persona validation ignores the host block while the host layer validates it', () => {
  const corePersona = validatePersona({
    name: 'x',
    host: {
      sleepFarewell: 'token: abcdefghijklmnop',
      sleepRequestLines: ['https://example.com'],
    },
  });
  assert.equal(corePersona.host, undefined);
  assert.equal(Object.isFrozen(corePersona), true);
  const hostPersona = validateHostPersona({
    name: 'x',
    host: {
      sleepFarewell: '晚安。',
      sleepRequestLines: ['睡前再讓我吃一口嘛'],
      dailyRequestLines: ['今天也想吃點甜的'],
    },
  });
  assert.equal(hostPersona.host.sleepFarewell, '晚安。');
  assert.deepEqual(hostPersona.host.sleepRequestLines, ['睡前再讓我吃一口嘛']);
  assert.deepEqual(hostPersona.host.dailyRequestLines, ['今天也想吃點甜的']);
  assert.throws(() => validatePersonaHost({ sleepFarewell: 'token: abcdefghijklmnop' }), /possible secret/);
  assert.throws(() => validatePersonaHost({ dailyRequestLines: ['https://example.com'] }),
    /must not include payment, subscription, link, exclusive-attachment, or "if you leave me I will die" content/);
  assert.throws(() => validatePersonaHost({ sleepRequestLines: ['訂閱我的頻道'] }),
    /must not include payment, subscription, link, exclusive-attachment, or "if you leave me I will die" content/);
  assert.throws(() => validatePersonaHost({ sleepFarewell: '訂閱我的頻道' }),
    /must not include payment, subscription, link, exclusive-attachment, or "if you leave me I will die" content/);
  assert.throws(() => validatePersonaHost({ sleepFarewell: '訂·閱我的頻道' }),
    /must not include payment, subscription, link, exclusive-attachment, or "if you leave me I will die" content/);
  assert.throws(() => validateHostPersona({ name: 'x', host: { surprise: true } }),
    /unknown persona\.host key/);
});

test('core provides model failure facts without deciding host request behavior', () => {
  assert.equal(classifyModelFailure({ status: 429 }), 'quota');
  assert.equal(classifyModelFailure({ message: 'insufficient quota' }), 'quota');
  assert.equal(classifyModelFailure({ message: 'fetch failed' }), 'unreachable');
  assert.equal(classifyModelFailure({ status: 400 }), 'unavailable');
});

test('host ask-for-a-treat module is pure logic without Node HTTP/fs/os imports', () => {
  const requestsSource = readFileSync(new URL('../src/host/requests.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(requestsSource, /node:(?:http|fs|os)/);
  assert.doesNotMatch(
    requestsSource,
    /(?:import\s[^;]*?from\s*|require\s*\(\s*)['"](?:node:)?(?:http|https|fs|os)['"]/,
  );
  assert.doesNotMatch(requestsSource, /^\s*import\s/m);
});

test('life-loop and write-policy modules are pure core logic exported from the core entry', () => {
  for (const name of ['life.mjs', 'write-policy.mjs']) {
    const source = readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');
    const code = stripComments(source);
    assert.doesNotMatch(code, /node:(?:http|https|http2|net|tls|dgram|fs|os|child_process)/,
      `${name} must not import network, filesystem, or OS modules`);
    assert.doesNotMatch(code, /\bfetch\s*\(/, `${name} must not perform network requests`);
    assert.doesNotMatch(code, /https?:\/\//, `${name} must not embed remote URLs`);
    const graph = collectImportGraph(resolve(srcDir, name));
    for (const builtin of ['node:http', 'node:https', 'node:http2', 'node:net', 'node:tls',
      'node:dgram', 'node:fs', 'node:os', 'node:child_process']) {
      assert.equal(graph.builtins.has(builtin), false, `${name} import graph must not include ${builtin}`);
    }
    assert.equal(graph.bare.size, 0, `${name} import graph has bare imports: ${[...graph.bare].join(', ')}`);
  }
  assert.equal(typeof coreApi.LifeLoop, 'function');
  assert.equal(typeof coreApi.LifeMemory, 'function');
  assert.equal(typeof coreApi.WindowsillBook, 'function');
  assert.equal(typeof coreApi.ProactivePolicy, 'function');
  assert.equal(typeof coreApi.LifeSchedule, 'function');
  assert.equal(typeof coreApi.TasteProfile, 'function');
  assert.equal(typeof coreApi.buildFetchPlan, 'function');
  assert.equal(typeof coreApi.defaultPushSettings, 'function');
  assert.equal(coreApi.SHARE_POLICY.threshold, 60);
  assert.equal(coreApi.PROACTIVE_DEFAULTS.hasOffSwitch, false);
  assert.equal(coreApi.WRITE_POLICY.defaultEnabled, true);
  assert.equal(coreApi.WRITE_POLICY.defaultMode, 'pending');
  assert.equal(typeof coreApi.resolveWritePolicy, 'function');
  assert.equal(typeof coreApi.checkWritePreconditions, 'function');
  assert.equal(typeof coreApi.applyWriteControlAction, 'function');
});
