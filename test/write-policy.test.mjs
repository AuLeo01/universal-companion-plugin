import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CONFIG, mergeConfig } from '../src/config.mjs';
import {
  WRITE_CONTROL_ACTIONS, WRITE_CONTROL_STATE_VERSION, WRITE_DISCLOSURE, WRITE_NOTICE_TIMINGS,
  WRITE_POLICY, applyWriteControlAction, checkWritePreconditions, defaultWriteControlState,
  getWriteDisclosure, resolveWritePolicy, validateWriteControlState, writeConfigOverrides,
  writeCredentialKey, writeCredentialKeys, writeNoticeRequirement,
} from '../src/write-policy.mjs';

test('default write policy is on with pending mode and matches the default config', () => {
  assert.equal(DEFAULT_CONFIG.readOnly, false);
  assert.equal(DEFAULT_CONFIG.allowWrite, true);
  assert.equal(DEFAULT_CONFIG.write.enabled, true);
  assert.equal(DEFAULT_CONFIG.write.mode, 'pending');
  assert.equal(WRITE_POLICY.defaultEnabled, true);
  assert.equal(WRITE_POLICY.defaultMode, 'pending');
  assert.equal(WRITE_POLICY.oneClickDisable, true);
  assert.equal(WRITE_POLICY.disablePersists, true);
  assert.equal(WRITE_POLICY.requiresCredential, true);
  const policy = resolveWritePolicy();
  assert.deepEqual(policy, {
    enabled: true, mode: 'pending', disabledByUser: false,
    enabledByConfig: true, reason: 'enabled-by-default',
  });
  assert.deepEqual(writeConfigOverrides(defaultWriteControlState()), {});
});

test('disclosure is shown at first-run, settings, and enable with required content', () => {
  assert.deepEqual(WRITE_NOTICE_TIMINGS, ['first-run', 'settings', 'enable']);
  assert.equal(getWriteDisclosure(), WRITE_DISCLOSURE);
  assert.equal(typeof WRITE_DISCLOSURE.title, 'string');
  assert.ok(WRITE_DISCLOSURE.title.length > 0);
  assert.ok(WRITE_DISCLOSURE.whatHappens.length >= 3);
  assert.ok(WRITE_DISCLOSURE.costRisks.length >= 3);
  assert.ok(WRITE_DISCLOSURE.howToTurnOff.length >= 3);
  assert.ok(WRITE_DISCLOSURE.settingsLocation.includes('平台寫入'));
  const joined = JSON.stringify(WRITE_DISCLOSURE);
  assert.match(joined, /預設開啟/);
  assert.match(joined, /一鍵關閉/);
  assert.match(joined, /沒有設定對應平台的憑據時不會寫入/);
  assert.match(joined, /永遠不會自動重發/);

  const firstRun = writeNoticeRequirement({ timing: 'first-run' });
  assert.equal(firstRun.required, true);
  assert.equal(firstRun.reason, 'first-run-not-yet-acknowledged');
  const acked = writeNoticeRequirement({ timing: 'first-run', noticeAcknowledged: true });
  assert.equal(acked.required, false);
  assert.equal(acked.reason, 'first-run-already-acknowledged');
  for (const timing of ['settings', 'enable']) {
    const requirement = writeNoticeRequirement({ timing, noticeAcknowledged: true });
    assert.equal(requirement.required, true);
  }
  assert.throws(() => writeNoticeRequirement({ timing: 'later' }), /timing/);
  assert.throws(() => writeNoticeRequirement({ timing: 'first-run', noticeAcknowledged: 'yes' }),
    /noticeAcknowledged/);
});

test('one-click disable persists across restarts and enable requires acknowledged disclosure', () => {
  const at = new Date('2026-12-27T02:00:00Z');
  const initial = defaultWriteControlState();
  assert.equal(initial.version, WRITE_CONTROL_STATE_VERSION);
  assert.deepEqual(WRITE_CONTROL_ACTIONS, ['one-click-disable', 'enable', 'acknowledge-notice']);

  const disabled = applyWriteControlAction(initial, 'one-click-disable', { now: at });
  assert.equal(disabled.writesDisabledByUser, true);
  assert.equal(disabled.disabledAt, at.toISOString());
  assert.equal(disabled.updatedAt, at.toISOString());
  assert.equal(disabled.noticeAcknowledged, false);
  assert.deepEqual(validateWriteControlState(disabled), disabled);

  // Persisted state survives a restart: same object shape, writes stay off.
  const restored = validateWriteControlState(JSON.parse(JSON.stringify(disabled)));
  const policy = resolveWritePolicy({ controlState: restored });
  assert.equal(policy.enabled, false);
  assert.equal(policy.disabledByUser, true);
  assert.equal(policy.reason, 'disabled-by-user');
  assert.deepEqual(writeConfigOverrides(restored), {
    write: { enabled: false, mode: 'pending' },
  });
  const blocked = checkWritePreconditions({
    platform: 'facebook', credentials: { metaAccessToken: 'meta-token' }, controlState: restored,
  });
  assert.equal(blocked.allowed, false);
  assert.deepEqual(blocked.blockers, ['disabled-by-user']);

  // Enabling needs the disclosure acknowledged first.
  assert.throws(() => applyWriteControlAction(restored, 'enable', { now: at }),
    /disclosure must be acknowledged/);
  const acknowledged = applyWriteControlAction(restored, 'acknowledge-notice', { now: at });
  assert.equal(acknowledged.noticeAcknowledged, true);
  assert.equal(acknowledged.writesDisabledByUser, true);
  const enabled = applyWriteControlAction(acknowledged, 'enable', { now: at });
  assert.equal(enabled.writesDisabledByUser, false);
  assert.equal(enabled.disabledAt, null);
  assert.equal(resolveWritePolicy({ controlState: enabled }).enabled, true);

  assert.throws(() => applyWriteControlAction(initial, 'turn-off', { now: at }), /action/);
  assert.throws(() => validateWriteControlState({ ...initial, version: 2 }), /version/);
  assert.throws(() => validateWriteControlState({ ...initial, writesDisabledByUser: true }),
    /disabledAt/);
  assert.throws(() => validateWriteControlState({ ...initial, disabledAt: at.toISOString() }),
    /disabledAt must be null/);
  assert.throws(() => validateWriteControlState({ ...initial, extra: true }), /unknown/);
});

test('write preconditions refuse missing credentials, disabled config, and unpaid X', () => {
  const meta = checkWritePreconditions({
    platform: 'facebook', credentials: { metaAccessToken: 'meta-token' },
  });
  assert.equal(meta.allowed, true);
  assert.deepEqual(meta.blockers, []);
  assert.equal(meta.credentialKey, 'metaAccessToken');

  const missing = checkWritePreconditions({ platform: 'instagram', credentials: {} });
  assert.equal(missing.allowed, false);
  assert.deepEqual(missing.blockers, ['missing-credential']);

  const off = checkWritePreconditions({
    platform: 'threads',
    credentials: { metaAccessToken: 'meta-token' },
    config: mergeConfig({ allowWrite: false }),
  });
  assert.equal(off.allowed, false);
  assert.deepEqual(off.blockers, ['writes-disabled']);

  const xDefault = checkWritePreconditions({
    platform: 'x', credentials: { xBearerToken: 'x-token' },
  });
  assert.equal(xDefault.allowed, false);
  assert.deepEqual(xDefault.blockers, ['x-disabled', 'x-budget-missing']);
  const xNoBudget = checkWritePreconditions({
    platform: 'x',
    credentials: { xBearerToken: 'x-token' },
    config: { ...DEFAULT_CONFIG, x: { ...DEFAULT_CONFIG.x, enabled: true, dailyBudgetUsd: 0 } },
  });
  assert.deepEqual(xNoBudget.blockers, ['x-budget-missing']);
  const xReady = checkWritePreconditions({
    platform: 'x',
    credentials: { xBearerToken: 'x-token' },
    config: mergeConfig({ x: { enabled: true, dailyBudgetUsd: 0.5 } }),
  });
  assert.equal(xReady.allowed, true);

  const youtube = checkWritePreconditions({
    platform: 'youtube', credentials: { youtubeAccessToken: 'yt-oauth' },
  });
  assert.equal(youtube.allowed, true);
  assert.equal(youtube.credentialKey, 'youtubeAccessToken');

  const unknown = checkWritePreconditions({ platform: 'tiktok', credentials: {} });
  assert.equal(unknown.allowed, false);
  assert.deepEqual(unknown.blockers, ['unsupported-platform']);
  assert.equal(writeCredentialKey('tiktok'), null);
});
test('stage-2 credential candidates satisfy write preconditions while X still needs its budget', () => {
  assert.deepEqual(writeCredentialKeys('youtube'), ['youtubeAccessToken', 'youtubeRefreshToken']);
  assert.deepEqual(writeCredentialKeys('x'), ['xBearerToken', 'xRefreshToken']);
  assert.deepEqual(writeCredentialKeys('facebook'), ['metaFacebookPageToken', 'metaAccessToken']);
  assert.deepEqual(writeCredentialKeys('instagram'), ['metaInstagramAccessToken', 'metaAccessToken']);
  assert.deepEqual(writeCredentialKeys('threads'), ['metaThreadsAccessToken', 'metaAccessToken']);
  assert.equal(writeCredentialKeys('unknown'), null);
  assert.equal(writeCredentialKey('facebook'), 'metaAccessToken');
  const yt = checkWritePreconditions({
    platform: 'youtube', config: DEFAULT_CONFIG, credentials: { youtubeRefreshToken: 'unit-refresh' },
  });
  assert.equal(yt.allowed, true);
  assert.equal(yt.credentialKey, 'youtubeAccessToken');
  const xDefault = checkWritePreconditions({
    platform: 'x', config: DEFAULT_CONFIG, credentials: { xRefreshToken: 'unit-refresh' },
  });
  assert.equal(xDefault.allowed, false);
  assert.ok(xDefault.blockers.includes('x-disabled'));
  assert.ok(xDefault.blockers.includes('x-budget-missing'));
  const xConfig = mergeConfig({ x: { enabled: true, dailyBudgetUsd: 1 } });
  const xReady = checkWritePreconditions({
    platform: 'x', config: xConfig, credentials: { xRefreshToken: 'unit-refresh' },
  });
  assert.equal(xReady.allowed, true);
  for (const [platform, key] of [
    ['facebook', 'metaFacebookPageToken'],
    ['instagram', 'metaInstagramAccessToken'],
    ['threads', 'metaThreadsAccessToken'],
  ]) {
    const result = checkWritePreconditions({
      platform, config: DEFAULT_CONFIG, credentials: { [key]: 'unit-surface' },
    });
    assert.equal(result.allowed, true, platform);
    const missing = checkWritePreconditions({ platform, config: DEFAULT_CONFIG, credentials: {} });
    assert.ok(missing.blockers.includes('missing-credential'), platform);
  }
  const disabled = applyWriteControlAction(defaultWriteControlState(), 'one-click-disable');
  const blocked = checkWritePreconditions({
    platform: 'youtube', config: DEFAULT_CONFIG, credentials: { youtubeAccessToken: 'unit-access-one' },
    controlState: disabled,
  });
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.blockers.includes('disabled-by-user'));
});
