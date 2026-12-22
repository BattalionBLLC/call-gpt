const { parseCallSettings, DEFAULT_GREETING, DEFAULT_VOICE } = require('../services/instructions');

test('reads greeting and voice from the Todoist instructions', () => {
  const text = '## Phrasing\n\n- Greeting: "Battalion Logistics, how can I help you?"\n- Voice: Polly.Joanna-Neural\n';
  expect(parseCallSettings(text)).toEqual({
    greeting: 'Battalion Logistics, how can I help you?',
    voice: 'Polly.Joanna-Neural',
    callerLanguages: 'off',
  });
});

test('handles bold labels and curly quotes', () => {
  const text = '- **Greeting:** “Thanks for calling Battalion.”';
  expect(parseCallSettings(text).greeting).toBe('Thanks for calling Battalion.');
});

test('falls back to defaults when the lines are missing', () => {
  expect(parseCallSettings('')).toEqual({ greeting: DEFAULT_GREETING, voice: DEFAULT_VOICE, callerLanguages: 'off' });
});

const { endsCall, stripEndToken } = require('../services/instructions');

test('hangs up after Morgan marks her goodbye', () => {
  expect(endsCall('Thank you for calling Battalion, Leroy. • Goodbye! [END_CALL]')).toBe(true);
  expect(stripEndToken('Goodbye! [END_CALL]')).toBe('Goodbye!');
});

test('hangs up on a plain closing goodbye, not on a mid-call reply', () => {
  expect(endsCall('Thanks for calling, goodbye.')).toBe(true);
  expect(endsCall('What product do you need?')).toBe(false);
  expect(endsCall('Before you say goodbye, what is your email?')).toBe(false);
});
