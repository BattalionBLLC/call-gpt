// When to place a requested call: reads the Todoist due date and time, or a
// time written in the task ("at 10am tomorrow"). Pure functions, no I/O.
const TZ = process.env.OUTBOUND_TZ || 'America/New_York';
// A call that is this late (2 hours late) is not placed without a new time.
const STALE_MS = 2 * 60 * 60 * 1000;
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

// Wall-clock parts of a moment in a time zone.
function partsIn(date, tz = TZ) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', hourCycle: 'h23', weekday: 'long',
  });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute, weekday: DAYS.indexOf(String(p.weekday).toLowerCase()) };
}

// The moment a wall-clock time in a time zone happens.
function wallToDate(y, m, d, h = 0, min = 0, tz = TZ) {
  const want = Date.UTC(y, m - 1, d, h, min);
  let guess = want;
  for (let i = 0; i < 2; i++) {
    const p = partsIn(new Date(guess), tz);
    guess += want - Date.UTC(p.y, p.m - 1, p.d, p.h, p.min);
  }
  return new Date(guess);
}

function addDays({ y, m, d }, n) {
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

// Todoist due: { date: "2026-12-25" | "2026-12-25T09:00:00" | "...Z", datetime?, timezone? }
function readDue(due) {
  if (!due) return null;
  const raw = String(due.datetime || due.date || '');
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/);
  if (!m) return null;
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  const recurring = !!due.is_recurring;
  if (m[4] === undefined) return { day: { y, m: mo, d }, at: null, recurring };
  const at = /(?:Z|[+-]\d{2}:?\d{2})$/.test(raw) ? new Date(raw) : wallToDate(y, mo, d, +m[4], +m[5], due.timezone || TZ);
  return { day: { y, m: mo, d }, at, recurring };
}

// A clock time written in words: "10am", "at 3:30 p.m.", "noon", with an
// optional day: "today", "tomorrow", "Friday". Bare numbers ("at 9") are
// ignored because they are too easy to misread.
function timeFromText(text) {
  const s = String(text || '');
  let hour; let minute = 0; let phrase;
  const t = s.match(/\b(\d{1,2})(?::(\d{2}))?\s*(a\.?\s?m\.?|p\.?\s?m\.?)(?![a-z])/i);
  if (t) {
    hour = +t[1] % 12 + (/^p/i.test(t[3]) ? 12 : 0);
    minute = t[2] ? +t[2] : 0;
    phrase = t[0];
    if (+t[1] > 12 || minute > 59) return null;
  } else if (/\bnoon\b/i.test(s)) {
    hour = 12; phrase = 'noon';
  } else {
    return null;
  }
  const dayMatch = s.match(/\b(today|tonight|tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i);
  const day = dayMatch ? dayMatch[1].toLowerCase().replace('tonight', 'today') : null;
  return { hour, minute, day, phrase: dayMatch ? `${phrase} ${dayMatch[1]}`.trim() : phrase };
}

// When a written time happens. Without a day it means the next time the clock
// shows it. Returns null when it names a moment that has already passed.
function resolveTextTime(tt, now = new Date(), onDay = null) {
  const today = partsIn(now);
  let day;
  if (onDay) day = onDay;
  else if (tt.day === 'today') day = today;
  else if (tt.day === 'tomorrow') day = addDays(today, 1);
  else if (tt.day) day = addDays(today, ((DAYS.indexOf(tt.day) - today.weekday + 7) % 7) || 7);
  else day = today;
  let at = wallToDate(day.y, day.m, day.d, tt.hour, tt.minute);
  if (at <= now) {
    if (tt.day || onDay) return null;
    const next = addDays(today, 1);
    at = wallToDate(next.y, next.m, next.d, tt.hour, tt.minute);
  }
  return at;
}

function sameOrBefore(a, b) {
  return a.y < b.y || (a.y === b.y && (a.m < b.m || (a.m === b.m && a.d <= b.d)));
}

function formatTime(date) {
  return date.toLocaleString('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET';
}

// Decide what to do with a task now:
//   { action: 'call' }                       due (or no time given): dial
//   { action: 'wait' }                       due later: do nothing yet
//   { action: 'schedule', at, phrase }       a written time: set it as the due time
//   { action: 'skip', reason }               a written time that has passed
function whenToCall(task, now = new Date()) {
  const due = readDue(task.due);
  const tt = timeFromText(`${task.content || ''}\n${task.description || ''}`);
  if (due && due.at) {
    if (due.at > now) return { action: 'wait', at: due.at };
    if (now - due.at > STALE_MS) return { action: 'skip', reason: `It was due ${formatTime(due.at)}, more than 2 hours ago` };
    return { action: 'call', recurring: due.recurring };
  }
  if (due) {
    const today = partsIn(now);
    if (!sameOrBefore(due.day, today)) return { action: 'wait' };
    if (!sameOrBefore(today, due.day)) return { action: 'skip', reason: `It was due ${due.day.m}/${due.day.d}, which has passed` };
    if (tt) {
      const at = resolveTextTime(tt, now, due.day);
      if (!at) return { action: 'skip', reason: `The task says ${tt.phrase}, and that time has passed` };
      return { action: 'schedule', at, phrase: tt.phrase };
    }
    return { action: 'call', recurring: due.recurring };
  }
  if (tt) {
    const at = resolveTextTime(tt, now);
    if (!at) return { action: 'skip', reason: `The task says ${tt.phrase}, and that time has passed` };
    return { action: 'schedule', at, phrase: tt.phrase };
  }
  return { action: 'call' };
}

module.exports = { readDue, timeFromText, resolveTextTime, whenToCall, wallToDate, partsIn, formatTime };
