const crypto = require('crypto');
const { verifyChallenge, signatureValid, parseEvents, ChatState } = require('../services/facebook');
const { channelFromSession, callerFromSession } = require('../services/call-brief');
const { FACEBOOK_RULES } = require('../services/instructions');

const page = (...messaging) => ({ object: 'page', entry: [{ id: '1', messaging }] });
const from = (id, message, timestamp = 1000) => ({ sender: { id }, recipient: { id: '1' }, timestamp, message });
const echo = (id, message = {}, timestamp = 1000) => ({ sender: { id: '1' }, recipient: { id }, timestamp, message: { is_echo: true, ...message } });

test('answers the address check only with the right phrase', () => {
  process.env.FB_VERIFY_TOKEN = 'phrase';
  const q = { 'hub.mode': 'subscribe', 'hub.verify_token': 'phrase', 'hub.challenge': '42' };
  expect(verifyChallenge(q)).toBe('42');
  expect(verifyChallenge({ ...q, 'hub.verify_token': 'nope' })).toBeNull();
  delete process.env.FB_VERIFY_TOKEN;
  expect(verifyChallenge({ ...q, 'hub.verify_token': '' })).toBeNull();
});

test('accepts only posts signed with the app secret', () => {
  const body = Buffer.from('{"object":"page"}');
  const good = `sha256=${crypto.createHmac('sha256', 's3').update(body).digest('hex')}`;
  expect(signatureValid(body, good, 's3')).toBe(true);
  expect(signatureValid(body, good, 'other')).toBe(false);
  expect(signatureValid(body, undefined, 's3')).toBe(false);
  expect(signatureValid(body, good, '')).toBe(false);
});

test('reads messages, files and buttons, and skips receipts', () => {
  const events = parseEvents(page(
    from('24000000000000001', { mid: 'a', text: 'Need rice' }),
    from('24000000000000001', { mid: 'b', attachments: [{ type: 'image', payload: { url: 'https://x/y' } }] }),
    { sender: { id: '7' }, timestamp: 5, postback: { mid: 'c', title: 'Get Started' } },
    { sender: { id: '7' }, timestamp: 6, read: { watermark: 1 } },
  ));
  expect(events.map((e) => e.input)).toEqual(['Need rice', '[Sent a file: https://x/y (image)]', 'Get Started']);
  expect(events[0].sessionId).toBe('fb_24000000000000001');
  expect(parseEvents({ object: 'user', entry: [] })).toEqual([]);
});

test('handles a re-sent message once', () => {
  const state = new ChatState();
  const [e] = parseEvents(page(from('7', { mid: 'a', text: 'hi' })));
  expect(state.accept(e)).toBe(true);
  expect(state.accept(e)).toBe(false);
});

test('steps back when a teammate replies, not for its own or instant replies', () => {
  const state = new ChatState();
  state.accept(parseEvents(page(from('7', { mid: 'a', text: 'hi' }, 1000)))[0]);
  const note = (m, at) => state.noteEcho(parseEvents(page(echo('7', m, at)))[0]);
  expect(note({ metadata: 'morgan' }, 60000)).toBe(false);
  expect(note({}, 2000)).toBe(false);
  expect(state.teamHasIt('7')).toBe(false);
  expect(note({}, 60000)).toBe(true);
  expect(state.teamHasIt('7')).toBe(true);
  expect(state.teamHasIt('8')).toBe(false);
  expect(state.teamHasIt('7', Date.now() + 13 * 60 * 60 * 1000)).toBe(false);
});

test('briefs know a Facebook chat and never show the id as a phone number', () => {
  expect(channelFromSession('fb_240000000000001')).toBe('facebook');
  expect(callerFromSession('fb_240000000000001')).toBe('Facebook visitor');
  expect(FACEBOOK_RULES).toContain('(931) 422-8825');
});
