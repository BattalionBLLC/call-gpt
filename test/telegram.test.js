const { webhookSecret, secretValid, parseUpdate, introLine, firstTime, enabled } = require('../services/telegram');
const { channelFromSession, callerFromSession, telegramContact } = require('../services/call-brief');
const { TELEGRAM_RULES } = require('../services/instructions');

const update = (message, chat = {}, from = {}) => ({
  update_id: 1,
  message: { chat: { id: 5551234567, type: 'private', ...chat }, from: { id: 5551234567, first_name: 'Ana', last_name: 'Lee', username: 'ana_lee', ...from }, ...message },
});

afterEach(() => { delete process.env.TELEGRAM_BOT_TOKEN; delete process.env.TELEGRAM_ENABLED; });

test('accepts only posts that carry the secret', () => {
  expect(webhookSecret('t1')).toMatch(/^[\w-]{1,256}$/);
  expect(secretValid(webhookSecret('t1'), 't1')).toBe(true);
  expect(secretValid(webhookSecret('t1'), 't2')).toBe(false);
  expect(secretValid(undefined, 't1')).toBe(false);
  expect(secretValid('', '')).toBe(false);
});

test('is off without a token or with the switch', () => {
  expect(enabled()).toBe(false);
  process.env.TELEGRAM_BOT_TOKEN = 't1';
  expect(enabled()).toBe(true);
  process.env.TELEGRAM_ENABLED = 'False';
  expect(enabled()).toBe(false);
});

test('reads messages, the Start button and files', () => {
  expect(parseUpdate(update({ text: 'Need rice' }))).toMatchObject({ input: 'Need rice', start: false, name: 'Ana Lee', sessionId: 'tg_5551234567' });
  expect(parseUpdate(update({ text: '/start ad1' }))).toMatchObject({ start: true, input: '' });
  expect(parseUpdate(update({ caption: 'Quote this', document: { file_name: 'po.pdf', file_id: 'x' } })).input).toBe('Quote this\n[Sent a file you cannot open: po.pdf]');
  expect(parseUpdate(update({ contact: { first_name: 'Ana', phone_number: '+13055550100' } })).input).toBe('[Shared a contact: Ana, +13055550100]');
});

test('skips groups, bots and service notices', () => {
  expect(parseUpdate(update({ text: 'hi' }, { type: 'group', id: -5 }))).toBeNull();
  expect(parseUpdate(update({ text: 'hi' }, {}, { is_bot: true }))).toBeNull();
  expect(parseUpdate(update({}))).toBeNull();
  expect(parseUpdate({ update_id: 2 })).toBeNull();
  expect(parseUpdate(undefined)).toBeNull();
});

test('handles a re-sent message once', () => {
  expect(firstTime(900)).toBe(true);
  expect(firstTime(900)).toBe(false);
});

test('briefs link the visitor and never show the id as a phone number', () => {
  expect(channelFromSession('tg_5551234567')).toBe('telegram');
  expect(callerFromSession('tg_5551234567')).toBe('Telegram visitor');
  const brief = (from) => telegramContact([{ role: 'user', content: `${introLine(parseUpdate(update({ text: 'hi' }, {}, from)))}\nhi` }]);
  expect(brief({})).toContain('https://t.me/ana_lee');
  expect(brief({ username: undefined })).toContain('no public Telegram name');
  expect(brief({ username: undefined, first_name: 'x, t.me/evil]' })).not.toContain('https://t.me/evil]');
  expect(TELEGRAM_RULES).toContain('(931) 422-8825');
});
