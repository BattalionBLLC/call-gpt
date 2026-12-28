const { whenToCall, timeFromText, readDue } = require('../services/call-schedule');
const { parseCallRequest } = require('../services/outbound');

// Thursday Dec 24 2026, 5:35 PM Eastern
const NOW = new Date('2026-12-24T22:35:00Z');

test('follows the due date and time (Eastern when Todoist gives no zone)', () => {
  expect(readDue({ date: '2026-12-25T09:00:00' }).at.toISOString()).toBe('2026-12-25T14:00:00.000Z');
  expect(whenToCall({ due: { date: '2026-12-25T09:00:00' } }, NOW).action).toBe('wait');
  expect(whenToCall({ due: { date: '2026-12-25T09:00:00' } }, new Date('2026-12-25T14:00:30Z')).action).toBe('call');
  expect(whenToCall({ due: { date: '2026-12-25T14:00:00Z', timezone: 'America/New_York' } }, new Date('2026-12-25T13:59:00Z')).action).toBe('wait');
});

test('a date with no time calls that day, not before', () => {
  expect(whenToCall({ due: { date: '2026-12-24' } }, NOW).action).toBe('call');
  expect(whenToCall({ due: { date: '2026-12-26' } }, NOW).action).toBe('wait');
});

test('never places a call long after it was due', () => {
  expect(whenToCall({ due: { date: '2026-12-24T10:00:00' } }, NOW)).toMatchObject({ action: 'skip' });
  expect(whenToCall({ due: { date: '2026-12-22' } }, NOW)).toMatchObject({ action: 'skip' });
  expect(whenToCall({ due: { date: '2026-12-24T16:00:00' } }, NOW).action).toBe('call'); // 1.5 h late is fine
});

test('reads a time written in the task', () => {
  expect(timeFromText('Morgan, at 10am tomorrow Call Martie at 754-281-1459')).toMatchObject({ hour: 10, minute: 0, day: 'tomorrow' });
  expect(timeFromText('call around 3:30 p.m. Friday')).toMatchObject({ hour: 15, minute: 30, day: 'friday' });
  expect(timeFromText('call at noon')).toMatchObject({ hour: 12 });
  expect(timeFromText('Call Jane at 305-555-0100')).toBeNull(); // phone numbers are not times
  expect(timeFromText('at 9')).toBeNull();
});

test('turns a written time into a due time, never into a call right away', () => {
  const t = whenToCall({ content: 'Check in', description: 'at 10am tomorrow call Martie at 754-281-1459' }, NOW);
  expect(t.action).toBe('schedule');
  expect(t.at.toISOString()).toBe('2026-12-25T15:00:00.000Z');
  // No day given and 10 AM has passed today: next 10 AM.
  expect(whenToCall({ description: 'call at 10am' }, NOW).at.toISOString()).toBe('2026-12-25T15:00:00.000Z');
  // No day given, later today.
  expect(whenToCall({ description: 'call at 7pm' }, NOW).at.toISOString()).toBe('2026-12-25T00:00:00.000Z');
  // "today" at a time that has passed: say so.
  expect(whenToCall({ description: 'call today at 10am' }, NOW)).toMatchObject({ action: 'skip' });
  expect(whenToCall({ description: 'call Friday at 9am' }, NOW).at.toISOString()).toBe('2026-12-25T14:00:00.000Z');
});

test('no time anywhere calls right away, as before', () => {
  expect(whenToCall({ content: 'Call Jane at 305-555-0100' }, NOW).action).toBe('call');
});

test('reads a normal title with the name and number in the description', () => {
  const r = parseCallRequest({ content: 'Check in', description: 'Call Martie at 754-281-1459.\nAsk how the day is going.' });
  expect(r).toMatchObject({ to: '+17542811459', name: 'Martie' });
  expect(r.purpose).toMatch(/^Check in\n/);
});

test('an "Opening:" line sets the first words and is not part of the purpose', () => {
  const r = parseCallRequest({ content: 'Call Martie at 754-281-1459 for the daily update', description: 'Opening: "Hi Martie, it\'s Morgan."\nAsk how the day is going.' });
  expect(r.opening).toBe("Hi Martie, it's Morgan.");
  expect(r.purpose).toBe('Ask how the day is going.');
  expect(parseCallRequest({ content: 'Call Jane at 305-555-0100' }).opening).toBe('');
});

test('reads a "Time zone:" line and leaves it out of the purpose', () => {
  const r = parseCallRequest({ content: 'Call Martie at 754-281-1459', description: 'Time zone: Africa/Accra\nDaily update.' });
  expect(r.timeZone).toBe('Africa/Accra');
  expect(r.purpose).toBe('Daily update.');
  expect(parseCallRequest({ content: 'Call Martie at 754-281-1459', description: 'Time zone: Mars/Base' }).timeZone).toBe('');
});
