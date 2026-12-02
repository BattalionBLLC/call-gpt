const { parseInbound, cleanReply, twimlReply } = require('../services/messaging');
const { channelFromSession, callerFromSession } = require('../services/call-brief');
const { TEXT_RULES } = require('../services/instructions');

test('tells WhatsApp from SMS and keys the chat by sender', () => {
  const wa = parseInbound({ From: 'whatsapp:+12465551234', Body: 'Need 2 containers of rice', ProfileName: 'Leroy' });
  expect(wa).toMatchObject({ channel: 'whatsapp', from: '+12465551234', name: 'Leroy', sessionId: 'wa_+12465551234', optOut: false });
  const sms = parseInbound({ From: '+17543331111', Body: 'hello' });
  expect(sms).toMatchObject({ channel: 'sms', sessionId: 'sms_+17543331111' });
});

test('briefs know the channel and the sender number', () => {
  expect(channelFromSession('wa_+12465551234')).toBe('whatsapp');
  expect(channelFromSession('sms_+17543331111')).toBe('sms');
  expect(channelFromSession('CA123_+17543331111')).toBe('voice');
  expect(callerFromSession('wa_+12465551234')).toBe('+12465551234');
});

test('passes photos and files on as links', () => {
  const m = parseInbound({ From: 'whatsapp:+1246', Body: '', NumMedia: '1', MediaUrl0: 'https://api.twilio.com/x', MediaContentType0: 'application/pdf' });
  expect(m.input).toBe('[Sent a file: https://api.twilio.com/x (application/pdf)]');
});

test('stays quiet on STOP and other carrier keywords', () => {
  expect(parseInbound({ From: '+1754', Body: 'STOP' }).optOut).toBe(true);
  expect(parseInbound({ From: '+1754', Body: 'stop sending me rice prices' }).optOut).toBe(false);
});

test('text replies are plain', () => {
  expect(cleanReply('Hi, this is Morgan. • What do you need? [END_CALL]')).toBe('Hi, this is Morgan. What do you need?');
  expect(twimlReply('Hi')).toContain('<Message>Hi</Message>');
  expect(twimlReply('')).not.toContain('<Message>');
  expect(TEXT_RULES).toMatch(/text message/);
});
