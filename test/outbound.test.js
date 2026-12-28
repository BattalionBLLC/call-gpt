const { parseCallRequest, parsePhone, inCallingWindow, spokenNumber, outboundRules, fallbackLines } = require('../services/outbound');
const { channelFromSession, callerFromSession } = require('../services/call-brief');

test('reads who to call, the number and why from a Todoist task', () => {
  expect(parseCallRequest({ content: 'Call Martie at 754-281-1459', description: 'Test call. Ask if the line sounds clear.' }))
    .toEqual({ to: '+17542811459', name: 'Martie', purpose: 'Test call. Ask if the line sounds clear.', opening: '', timeZone: '' });
  expect(parseCallRequest({ content: 'Morgan: call (305) 555-0100 about the rice quote' }))
    .toEqual({ to: '+13055550100', name: '', purpose: 'the rice quote', opening: '', timeZone: '' });
});

test('only dials U.S. and Canada numbers, never premium lines', () => {
  expect(parsePhone('+1 754 333 3285')).toBe('+17543333285');
  expect(parsePhone('call 900-555-1212')).toBeNull();
  expect(parsePhone('+44 20 7946 0958')).toBeNull();
  expect(parsePhone('no number here')).toBeNull();
});

test('calls only between 9 AM and 8 PM Eastern', () => {
  expect(inCallingWindow(new Date('2026-12-21T15:00:00Z'))).toBe(true); // 10 AM ET
  expect(inCallingWindow(new Date('2026-12-21T12:30:00Z'))).toBe(false); // 7:30 AM ET
  expect(inCallingWindow(new Date('2026-12-22T01:30:00Z'))).toBe(false); // 8:30 PM ET
});

test('Morgan says she is an AI and gives the purpose', () => {
  const job = { to: '+17542811459', name: 'Martie', purpose: 'a test call' };
  expect(fallbackLines(job).opening).toMatch(/AI assistant with Battalion Logistics/);
  expect(fallbackLines(job).voicemail).toMatch(/9 3 1, 4 2 2, 8 8 2 5/);
  expect(outboundRules(job)).toMatch(/not to be called again/);
  expect(outboundRules(job)).toMatch(/a test call/);
  expect(spokenNumber('+17543333285')).toBe('7 5 4, 3 3 3, 3 2 8 5');
});

test('briefs know a call Morgan placed', () => {
  expect(channelFromSession('out_CA123_+17542811459')).toBe('outbound');
  expect(callerFromSession('out_CA123_+17542811459')).toBe('+17542811459');
});

test('call transcripts leave out the hang-up marker', () => {
  const { transcriptText } = require('../services/call-brief');
  expect(transcriptText([{ role: 'assistant', content: 'Goodbye [END_CALL]' }])).toBe('Morgan: Goodbye');
});
