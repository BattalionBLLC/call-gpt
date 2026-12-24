// Briefs for written chats: name the language and put the transcript in English.
const mockCreate = jest.fn();
jest.mock('openai', () => jest.fn(() => ({ chat: { completions: { create: mockCreate } } })));
const { sendCallBrief } = require('../services/call-brief');
const { getInstructions } = require('../services/instructions');

const answer = (data) => ({ choices: [{ message: { content: JSON.stringify(data) } }] });
const chat = [
  { role: 'system', content: 'rules' },
  { role: 'assistant', content: 'Hi, what can I help you source today?' },
  { role: 'user', content: 'Necesito arroz' },
];
let brief;

beforeEach(() => {
  mockCreate.mockReset();
  process.env.TODOIST_API_TOKEN = 'test';
  global.fetch = jest.fn(async (_url, options) => {
    brief = JSON.parse(options.body).description;
    return { ok: true, json: async () => ({ id: '1' }) };
  });
});
afterEach(() => { delete process.env.TODOIST_API_TOKEN; });

test.each(['web_abc', 'fb_123', 'tg_123', 'sms_+13055550100', 'wa_+13055550100'])('%s: names the language and translates', async (id) => {
  mockCreate
    .mockResolvedValueOnce(answer({ reason: 'Needs rice', route: 'sales', languages: ['Spanish'] }))
    .mockResolvedValueOnce(answer({ lines: ['Hi, what can I help you source today?', 'I need rice'] }));
  await sendCallBrief(id, chat);
  expect(brief).toMatch(/\*\*Language:\*\* Spanish\. The transcript below is translated/);
  expect(brief).toMatch(/: I need rice$/);
});

test('an English chat is not translated and has no language line', async () => {
  mockCreate.mockResolvedValueOnce(answer({ reason: 'Needs rice', route: 'sales', languages: ['English'] }));
  await sendCallBrief('web_abc', [...chat.slice(0, 2), { role: 'user', content: 'I need rice' }]);
  expect(mockCreate).toHaveBeenCalledTimes(1);
  expect(brief).not.toMatch(/Language/);
});

test('names every language, even when the chat starts in English', async () => {
  mockCreate
    .mockResolvedValueOnce(answer({ reason: 'Needs rice', route: 'sales', languages: ['English', 'Spanish', 'Japanese'] }))
    .mockResolvedValueOnce(answer({ lines: ['Hi, what can I help you source today?', 'I need rice'] }));
  await sendCallBrief('web_abc', chat);
  expect(brief).toMatch(/\*\*Language:\*\* English, Spanish, Japanese\. The transcript below is translated/);
  expect(mockCreate.mock.calls[0][0].messages[0].content).toMatch(/more than one request/);
});

test('keeps the original words when the translation fails', async () => {
  mockCreate
    .mockResolvedValueOnce(answer({ reason: 'Needs rice', route: 'sales', languages: ['Spanish'] }))
    .mockResolvedValueOnce(answer({ lines: ['only one line'] }));
  await sendCallBrief('web_abc', chat);
  expect(brief).toMatch(/translation failed/);
  expect(brief).toMatch(/Necesito arroz/);
});

test('phone briefs do not ask for a language: calls carry their own marker', async () => {
  mockCreate.mockResolvedValueOnce(answer({ reason: 'Needs rice', route: 'sales', languages: ['Spanish'] }));
  await sendCallBrief('CA1_+13055550100', chat);
  expect(mockCreate.mock.calls[0][0].messages[0].content).not.toMatch(/every language the person wrote in/);
  expect(brief).not.toMatch(/Language/);
});

test('written channels reply in the visitor\'s language; calls keep their own rules', async () => {
  delete process.env.TODOIST_API_TOKEN;
  for (const channel of ['web', 'facebook', 'telegram', 'text']) {
    expect(await getInstructions('base', channel)).toMatch(/Reply in the language of the person's latest message/);
  }
  expect(await getInstructions('base', 'voice')).not.toMatch(/latest message/);
});

test('written channels do not repeat details back; calls still do', async () => {
  delete process.env.TODOIST_API_TOKEN;
  for (const channel of ['web', 'facebook', 'telegram', 'text']) {
    expect(await getInstructions('base', channel)).toMatch(/Do not repeat details back/);
  }
  expect(await getInstructions('base', 'voice')).not.toMatch(/Do not repeat details back/);
});
