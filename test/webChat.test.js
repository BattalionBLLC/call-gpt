const { originAllowed, chatSessionId, cleanMessage, cleanChatReply, ChatLimiter } = require('../services/web-chat');
const { channelFromSession, callerFromSession } = require('../services/call-brief');
const { WEB_RULES, WEB_GREETING } = require('../services/instructions');

test('only the website (and the test page on this server) can chat', () => {
  expect(originAllowed('https://battalionlogistics.com', 'call-gpt.onrender.com')).toBe(true);
  expect(originAllowed('https://www.battalionlogistics.com/', 'x')).toBe(true);
  expect(originAllowed('https://call-gpt.onrender.com', 'call-gpt.onrender.com')).toBe(true);
  expect(originAllowed('https://evil.example', 'call-gpt.onrender.com')).toBe(false);
  expect(originAllowed('https://battalionlogistics.com.evil.example', 'x')).toBe(false);
  expect(originAllowed(undefined, 'x')).toBe(false);
});

test('chat ids are random letters and digits, keyed as website chats', () => {
  expect(chatSessionId('a1b2c3d4e5f60718293a4b5c6d7e8f90')).toBe('web_a1b2c3d4e5f60718293a4b5c6d7e8f90');
  expect(chatSessionId('../../etc/passwd')).toBeNull();
  expect(chatSessionId('short')).toBeNull();
  expect(channelFromSession('web_a1b2c3d4e5f60718293a4b5c6d7e8f90')).toBe('web');
  expect(callerFromSession('web_1234567890123456')).toBe('unknown');
});

test('messages are trimmed and capped; replies are plain', () => {
  expect(cleanMessage('  hi\u0000 ')).toBe('hi');
  expect(cleanMessage('x'.repeat(5000))).toHaveLength(1000);
  expect(cleanChatReply('Sure. • What size? [END_CALL]')).toBe('Sure. What size?');
});

test('limits one visitor, one chat, and everyone together', () => {
  const l = new ChatLimiter({ perIp: 2, windowMs: 1000, perHour: 5, perChat: 3 });
  expect(l.check('1.1.1.1', 'web_a', 0)).toBeNull();
  expect(l.check('1.1.1.1', 'web_a', 1)).toBeNull();
  expect(l.check('1.1.1.1', 'web_a', 2)).toBe('too_fast');
  expect(l.check('1.1.1.1', 'web_a', 1500)).toBeNull();
  expect(l.check('2.2.2.2', 'web_a', 1501)).toBe('chat_full');
  expect(l.check('2.2.2.2', 'web_b', 1502)).toBeNull();
  expect(l.check('3.3.3.3', 'web_c', 1503)).toBeNull();
  expect(l.check('4.4.4.4', 'web_d', 1504)).toBe('busy');
});

test('website rules ask for contact details and never take payment info', () => {
  expect(WEB_RULES).toMatch(/callback number and their email/);
  expect(WEB_RULES).toMatch(/payment card/);
  expect(WEB_RULES).toMatch(/\(931\) 422-8825/);
  expect(WEB_RULES).toMatch(/Do not say which person or team/);
  expect(WEB_GREETING).toBe("Hi, I'm Morgan, Battalion Logistics' AI Agent. What can I help you source today?");
});

test('a website chat starts from the greeting the visitor saw; other written chats do not', () => {
  jest.resetModules();
  const { GptService } = require('../services/gpt-service');
  const web = new GptService(); web.setChannel('web');
  expect(web.userContext[1].content).toBe(WEB_GREETING);
  const fb = new GptService(); fb.setChannel('facebook');
  expect(fb.userContext).toHaveLength(1);
});

describe('wording rules (Martie, Dec 24)', () => {
  const { WORDING_RULES } = require('../services/instructions');
  test('every channel gets the rule on how to describe Battalion', async () => {
    const { getInstructions } = require('../services/instructions');
    for (const ch of ['voice', 'text', 'web', 'facebook', 'telegram']) {
      const out = await getInstructions('base', ch);
      expect(out).toContain('How you describe Battalion');
    }
    expect(WORDING_RULES).toMatch(/Never use the words "procurement", "shipping", "freight" or "veteran"/);
  });
  test('the chat starter buttons avoid those words', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, '../public/chat-widget.js'), 'utf8');
    const starters = src.match(/var STARTERS = \[(.*?)\];/)[1];
    expect(starters).toContain('Question about my order');
    expect(starters).not.toMatch(/shipping|freight|procure|veteran/i);
  });
});
