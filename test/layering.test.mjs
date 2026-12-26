import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as coreApi from '../src/index.mjs';
import * as hostApi from '../src/host-entry.mjs';
import { validatePersona } from '../src/persona.mjs';
import { validateHostPersona, validatePersonaHost } from '../src/host/persona.mjs';
import { classifyModelFailure } from '../src/models.mjs';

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

test('core source does not import or re-export host-layer modules', () => {
  const indexSource = readFileSync(new URL('../src/index.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(
    indexSource,
    /(?:import|export)\s[^;]*?from\s+['"][^'"]*(?:host\.mjs|host-entry\.mjs|local-host\.mjs|local-host-ui\.mjs|host\/requests\.mjs|host\/persona\.mjs)['"]/,
  );
  const personaSource = readFileSync(new URL('../src/persona.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(personaSource, /from\s+['"][^'"]*requests\.mjs['"]/);
  const coreSource = readFileSync(new URL('../src/core.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(coreSource, /from\s+['"][^'"]*(?:requests\.mjs|local-host|host\.mjs)/);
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
    /must not include payment, subscription, or link content/);
  assert.throws(() => validatePersonaHost({ sleepRequestLines: ['訂閱我的頻道'] }),
    /must not include payment, subscription, or link content/);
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
