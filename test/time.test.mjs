import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addLocalDays, detectSystemTimeZone, getZonedParts, isMinuteInRange, isValidTimeZone,
  listTimeZones, localDateKey, minuteOfDay, normalizeTimeZone, requireTimeZone, timeToMinutes,
  zonedTimeToDate,
} from '../src/time.mjs';

test('timezone helpers validate, normalize, and list IANA zones', () => {
  assert.equal(isValidTimeZone('Asia/Taipei'), true);
  assert.equal(isValidTimeZone('Mars/Olympus'), false);
  assert.equal(normalizeTimeZone(' Asia/Taipei '), 'Asia/Taipei');
  assert.equal(normalizeTimeZone('not-a-zone'), null);
  assert.equal(requireTimeZone('UTC'), 'UTC');
  assert.throws(() => requireTimeZone('not-a-zone'), /IANA timezone/);
  const zones = listTimeZones();
  assert.equal(zones[0], 'UTC');
  assert.ok(zones.includes('Asia/Taipei'));
  assert.ok(zones.includes('America/New_York'));
  assert.ok(zones.includes('Pacific/Auckland'));
  const detected = detectSystemTimeZone();
  assert.ok(detected === null || isValidTimeZone(detected));
});

test('zoned parts and date keys follow the selected timezone across midnight', () => {
  const instant = new Date('2026-01-01T15:30:00.000Z');
  assert.equal(localDateKey(instant, 'UTC'), '2026-01-01');
  assert.equal(localDateKey(instant, 'Asia/Taipei'), '2026-01-01');
  assert.equal(minuteOfDay(instant, 'UTC'), 15 * 60 + 30);
  assert.equal(minuteOfDay(instant, 'Asia/Taipei'), 23 * 60 + 30);
  const parts = getZonedParts(instant, 'Asia/Taipei');
  assert.deepEqual(
    { year: parts.year, month: parts.month, day: parts.day, hour: parts.hour, minute: parts.minute },
    { year: 2026, month: 1, day: 1, hour: 23, minute: 30 },
  );
  const afterMidnight = new Date('2026-01-01T16:30:00.000Z');
  assert.equal(localDateKey(afterMidnight, 'Asia/Taipei'), '2026-01-02');
  assert.equal(localDateKey(afterMidnight, 'UTC'), '2026-01-01');
});

test('overnight quiet ranges include the start, exclude the end, and wrap midnight', () => {
  const start = timeToMinutes('22:30');
  const end = timeToMinutes('07:30');
  assert.equal(isMinuteInRange(timeToMinutes('22:29'), start, end), false);
  assert.equal(isMinuteInRange(timeToMinutes('22:30'), start, end), true);
  assert.equal(isMinuteInRange(timeToMinutes('23:59'), start, end), true);
  assert.equal(isMinuteInRange(timeToMinutes('00:00'), start, end), true);
  assert.equal(isMinuteInRange(timeToMinutes('07:29'), start, end), true);
  assert.equal(isMinuteInRange(timeToMinutes('07:30'), start, end), false);
  assert.equal(isMinuteInRange(timeToMinutes('12:00'), start, end), false);
  assert.equal(isMinuteInRange(timeToMinutes('22:30'), start, start), false);
  assert.equal(isMinuteInRange(timeToMinutes('13:00'), timeToMinutes('12:00'), timeToMinutes('14:00')), true);
  assert.throws(() => timeToMinutes('25:00'), /HH:MM/);
});

test('zoned wall-clock conversion and local day addition respect offsets', () => {
  const instant = zonedTimeToDate({ year: 2026, month: 1, day: 2, hour: 0, minute: 0 }, 'Asia/Taipei');
  assert.equal(instant.toISOString(), '2026-01-01T16:00:00.000Z');
  const next = addLocalDays(instant, 1, 'Asia/Taipei');
  assert.equal(next.toISOString(), '2026-01-02T16:00:00.000Z');
  assert.equal(localDateKey(next, 'Asia/Taipei'), '2026-01-03');
  const spring = zonedTimeToDate({ year: 2026, month: 3, day: 8, hour: 12, minute: 0 }, 'America/New_York');
  assert.equal(spring.toISOString(), '2026-03-08T16:00:00.000Z');
  const fall = zonedTimeToDate({ year: 2026, month: 11, day: 1, hour: 12, minute: 0 }, 'America/New_York');
  assert.equal(fall.toISOString(), '2026-11-01T17:00:00.000Z');
});

test('zonedTimeToDate advances a nonexistent spring-forward wall time to the transition instant', () => {
  const gap = zonedTimeToDate({ year: 2026, month: 3, day: 8, hour: 2, minute: 30 }, 'America/New_York');
  assert.equal(gap.toISOString(), '2026-03-08T07:00:00.000Z');
  assert.deepEqual(getZonedParts(gap, 'America/New_York'),
    { year: 2026, month: 3, day: 8, hour: 3, minute: 0, second: 0 });
  const gapStart = zonedTimeToDate({ year: 2026, month: 3, day: 8, hour: 2, minute: 0 }, 'America/New_York');
  assert.equal(gapStart.toISOString(), '2026-03-08T07:00:00.000Z');
  const valid = zonedTimeToDate({ year: 2026, month: 3, day: 8, hour: 3, minute: 30 }, 'America/New_York');
  assert.equal(valid.toISOString(), '2026-03-08T07:30:00.000Z');
});

test('zonedTimeToDate finds the transition instant for spring-forward gaps in other zones', () => {
  const berlin = zonedTimeToDate({ year: 2026, month: 3, day: 29, hour: 2, minute: 30 }, 'Europe/Berlin');
  assert.equal(berlin.toISOString(), '2026-03-29T01:00:00.000Z');
  assert.deepEqual(getZonedParts(berlin, 'Europe/Berlin'),
    { year: 2026, month: 3, day: 29, hour: 3, minute: 0, second: 0 });
  const lordHowe = zonedTimeToDate({ year: 2026, month: 10, day: 4, hour: 2, minute: 15 }, 'Australia/Lord_Howe');
  assert.equal(lordHowe.toISOString(), '2026-10-03T15:30:00.000Z');
  assert.deepEqual(getZonedParts(lordHowe, 'Australia/Lord_Howe'),
    { year: 2026, month: 10, day: 4, hour: 2, minute: 30, second: 0 });
});
