// The queue never dials in these tests: Twilio keys are unset, and each case
// stops before a call would be placed.
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
process.env.TODOIST_API_TOKEN = 'test';
const { handleTask, notes } = require('../services/outbound');

let calls;
beforeEach(() => {
  calls = [];
  notes.clear();
  global.fetch = jest.fn(async (url, opts = {}) => {
    calls.push({ url: String(url), method: opts.method, body: opts.body ? JSON.parse(opts.body) : null });
    return { ok: true, text: async () => '{}' };
  });
});
const comments = () => calls.filter((c) => c.url.endsWith('/comments')).map((c) => c.body.content);

const DAY = new Date('2026-12-24T15:00:00Z'); // 10 AM ET
const NIGHT = new Date('2026-12-25T03:00:00Z'); // 10 PM ET

test('a stray "calling" label is explained once, not every minute', async () => {
  const t = { id: 'a', content: 'Check in', description: 'Call Martie at 754-281-1459', labels: ['calling'] };
  expect(await handleTask(t, DAY)).toBe('held');
  await handleTask(t, DAY);
  expect(comments()).toHaveLength(1);
  expect(comments()[0]).toMatch(/^Morgan: .*"calling" label/);
});

test('no number: says so on the task', async () => {
  expect(await handleTask({ id: 'b', content: 'Check in', labels: [] }, DAY)).toBe('no-number');
  expect(comments()[0]).toMatch(/^Morgan: I could not find/);
});

test('a written time becomes the due time, with a note', async () => {
  const t = { id: 'c', content: 'Check in', description: 'at 10am tomorrow call Martie at 754-281-1459', labels: [] };
  expect(await handleTask(t, NIGHT)).toBe('scheduled');
  const set = calls.find((c) => c.url.endsWith('/tasks/c'));
  expect(set.body.due_datetime).toBe('2026-12-25T15:00:00.000Z');
  expect(comments()[0]).toMatch(/^Morgan: The task says "10am tomorrow", so I set it to call Fri, Dec 25/);
});

test('due later: waits quietly', async () => {
  const t = { id: 'd', content: 'Call Martie at 754-281-1459', due: { date: '2026-12-25T09:00:00' }, labels: [] };
  expect(await handleTask(t, NIGHT)).toBe('waiting');
  expect(calls).toHaveLength(0);
});

test('due at night: waits for calling hours, with one note', async () => {
  const t = { id: 'e', content: 'Call Martie at 754-281-1459', labels: [] };
  expect(await handleTask(t, NIGHT)).toBe('after-hours');
  await handleTask(t, NIGHT);
  expect(comments()).toEqual([expect.stringMatching(/^Morgan: I only call between 9 AM and 8 PM Eastern/)]);
});

test('due now in calling hours: would dial (here, stops at the missing keys)', async () => {
  const t = { id: 'f', content: 'Call Martie at 754-281-1459', labels: [] };
  expect(await handleTask(t, DAY)).toBe('not-set-up');
});

test('long overdue: does not call, says why', async () => {
  const t = { id: 'g', content: 'Call Martie at 754-281-1459', due: { date: '2026-12-23T10:00:00' }, labels: [] };
  expect(await handleTask(t, DAY)).toBe('skipped');
  expect(comments()[0]).toMatch(/^Morgan: I did not call\. It was due/);
});

test('a "Time zone:" line moves calling hours to where the person is', async () => {
  // 4 AM Eastern = 9 AM in Accra
  const at4amET = new Date('2026-12-29T09:00:30Z');
  const away = { id: 'h', content: 'Call Martie at 754-281-1459', description: 'Time zone: Africa/Accra\nDaily update.', due: { date: '2026-12-29T04:00:00' }, labels: [] };
  expect(await handleTask(away, at4amET)).toBe('not-set-up'); // in hours: would dial
  const home = { ...away, id: 'i', description: 'Daily update.' };
  expect(await handleTask(home, at4amET)).toBe('after-hours');
});
