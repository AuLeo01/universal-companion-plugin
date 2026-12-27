// Pure timezone helpers shared by the core schedule/life logic and the local
// host. No Node.js imports and no network access: all calculations use the
// built-in Intl timezone database. A null timezone keeps the legacy process
// local-time behavior for callers that have not selected a timezone yet.

const formatterCache = new Map();
const MAX_CACHED_FORMATTERS = 32;
const FALLBACK_TIME_ZONES = Object.freeze([
  'UTC', 'Pacific/Honolulu', 'America/Los_Angeles', 'America/Denver', 'America/Chicago',
  'America/New_York', 'America/Toronto', 'America/Sao_Paulo', 'Europe/London', 'Europe/Paris',
  'Europe/Berlin', 'Europe/Madrid', 'Europe/Rome', 'Europe/Moscow', 'Africa/Cairo',
  'Africa/Johannesburg', 'Asia/Dubai', 'Asia/Kolkata', 'Asia/Bangkok', 'Asia/Singapore',
  'Asia/Hong_Kong', 'Asia/Taipei', 'Asia/Shanghai', 'Asia/Tokyo', 'Asia/Seoul',
  'Australia/Sydney', 'Pacific/Auckland',
]);
let cachedTimeZones = null;

function getFormatter(timeZone) {
  let formatter = formatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatterCache.set(timeZone, formatter);
    if (formatterCache.size > MAX_CACHED_FORMATTERS) {
      const oldest = formatterCache.keys().next().value;
      formatterCache.delete(oldest);
    }
  }
  return formatter;
}

export function isValidTimeZone(value) {
  if (typeof value !== 'string' || value.trim() === '') return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value.trim() });
    return true;
  } catch {
    return false;
  }
}

export function normalizeTimeZone(value) {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const trimmed = value.trim();
  if (!isValidTimeZone(trimmed)) return null;
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: trimmed }).resolvedOptions().timeZone || trimmed;
  } catch {
    return trimmed;
  }
}

export function requireTimeZone(value, name = 'timezone') {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${name} must be a non-empty IANA timezone`);
  }
  const normalized = normalizeTimeZone(value);
  if (normalized === null) throw new TypeError(`${name} is not a valid IANA timezone: ${value}`);
  return normalized;
}

export function detectSystemTimeZone() {
  try {
    const value = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return normalizeTimeZone(value);
  } catch {
    return null;
  }
}

export function listTimeZones() {
  if (cachedTimeZones !== null) return cachedTimeZones;
  let values = [];
  try {
    if (typeof Intl.supportedValuesOf === 'function') {
      values = Intl.supportedValuesOf('timeZone');
    }
  } catch {
    values = [];
  }
  const unique = new Set(['UTC']);
  for (const value of values) {
    const normalized = normalizeTimeZone(value);
    if (normalized) unique.add(normalized);
  }
  if (unique.size <= 1) {
    for (const value of FALLBACK_TIME_ZONES) unique.add(value);
  }
  cachedTimeZones = Object.freeze([...unique].sort((left, right) => {
    if (left === 'UTC') return -1;
    if (right === 'UTC') return 1;
    return left.localeCompare(right, 'en');
  }));
  return cachedTimeZones;
}

function requireDate(value, name = 'date') {
  const date = value instanceof Date ? value : new Date(value);
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new TypeError(`${name} must be a valid date`);
  }
  return date;
}

export function getZonedParts(dateValue, timeZone = null) {
  const date = requireDate(dateValue);
  if (timeZone === null || timeZone === undefined) {
    return {
      year: date.getFullYear(),
      month: date.getMonth() + 1,
      day: date.getDate(),
      hour: date.getHours(),
      minute: date.getMinutes(),
      second: date.getSeconds(),
    };
  }
  const zone = requireTimeZone(timeZone);
  const parts = getFormatter(zone).formatToParts(date);
  const pick = (type) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return {
    year: pick('year'),
    month: pick('month'),
    day: pick('day'),
    hour: pick('hour') % 24,
    minute: pick('minute'),
    second: pick('second'),
  };
}

export function localDateKey(dateValue, timeZone = null) {
  const parts = getZonedParts(dateValue, timeZone);
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

export function minuteOfDay(dateValue, timeZone = null) {
  const parts = getZonedParts(dateValue, timeZone);
  return parts.hour * 60 + parts.minute;
}

export function timeToMinutes(value, name = 'time') {
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    throw new TypeError(`${name} must use HH:MM`);
  }
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

export function isMinuteInRange(minute, startMinute, endMinute) {
  if (startMinute === endMinute) return false;
  return startMinute < endMinute
    ? minute >= startMinute && minute < endMinute
    : minute >= startMinute || minute < endMinute;
}

function offsetAt(ms, timeZone) {
  const parts = getZonedParts(new Date(ms), timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day,
    parts.hour, parts.minute, parts.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

function compareWallParts(left, right) {
  for (const key of ['year', 'month', 'day', 'hour', 'minute', 'second']) {
    if (left[key] !== right[key]) return left[key] < right[key] ? -1 : 1;
  }
  return 0;
}

// Convert a wall-clock time in the selected timezone to a real UTC instant.
// The two offset probes handle ordinary DST offsets. If the requested wall
// time does not exist because of a spring-forward gap, advance to the first
// valid instant after the gap (the transition instant) instead of returning a
// time on either side of it.
export function zonedTimeToDate({
  year, month, day, hour = 0, minute = 0, second = 0,
}, timeZone = null) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)
      || month < 1 || month > 12 || day < 1 || day > 31
      || !Number.isInteger(hour) || hour < 0 || hour > 23
      || !Number.isInteger(minute) || minute < 0 || minute > 59
      || !Number.isInteger(second) || second < 0 || second > 59) {
    throw new TypeError('invalid local date/time parts');
  }
  if (timeZone === null || timeZone === undefined) {
    return new Date(year, month - 1, day, hour, minute, second, 0);
  }
  const zone = requireTimeZone(timeZone);
  const target = Date.UTC(year, month - 1, day, hour, minute, second);
  let offset = offsetAt(target, zone);
  let instant = target - offset;
  const secondOffset = offsetAt(instant, zone);
  if (secondOffset !== offset) instant = target - secondOffset;
  const requested = { year, month, day, hour, minute, second };
  const actual = getZonedParts(new Date(instant), zone);
  const actualCompare = compareWallParts(actual, requested);
  if (actualCompare !== 0) {
    let low = actualCompare > 0 ? instant - 12 * 60 * 60 * 1000 : instant;
    let high = actualCompare > 0 ? instant : instant + 12 * 60 * 60 * 1000;
    let lowCompare = compareWallParts(getZonedParts(new Date(low), zone), requested);
    let highCompare = compareWallParts(getZonedParts(new Date(high), zone), requested);
    if (lowCompare >= 0 || highCompare < 0) {
      low = instant - 24 * 60 * 60 * 1000;
      high = instant + 24 * 60 * 60 * 1000;
      lowCompare = compareWallParts(getZonedParts(new Date(low), zone), requested);
      highCompare = compareWallParts(getZonedParts(new Date(high), zone), requested);
    }
    if (lowCompare < 0 && highCompare >= 0) {
      while (high - low > 1) {
        const middle = Math.floor((low + high) / 2);
        if (compareWallParts(getZonedParts(new Date(middle), zone), requested) >= 0) {
          high = middle;
        } else {
          low = middle;
        }
      }
      instant = high;
    }
  }
  return new Date(instant);
}

export function addLocalDays(dateValue, days, timeZone = null) {
  const date = requireDate(dateValue);
  if (!Number.isInteger(days)) throw new TypeError('days must be an integer');
  const parts = getZonedParts(date, timeZone);
  const calendar = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return zonedTimeToDate({
    year: calendar.getUTCFullYear(),
    month: calendar.getUTCMonth() + 1,
    day: calendar.getUTCDate(),
    hour: parts.hour,
    minute: parts.minute,
    second: parts.second,
  }, timeZone);
}
