const { parseCallSettings, DEFAULT_GREETING, DEFAULT_VOICE } = require('../services/instructions');

test('reads greeting and voice from the Todoist instructions', () => {
  const text = '## Phrasing\n\n- Greeting: "Battalion Logistics, how can I help you?"\n- Voice: Polly.Joanna-Neural\n';
  expect(parseCallSettings(text)).toEqual({
    greeting: 'Battalion Logistics, how can I help you?',
    voice: 'Polly.Joanna-Neural',
  });
});

test('handles bold labels and curly quotes', () => {
  const text = '- **Greeting:** “Thanks for calling Battalion.”';
  expect(parseCallSettings(text).greeting).toBe('Thanks for calling Battalion.');
});

test('falls back to defaults when the lines are missing', () => {
  expect(parseCallSettings('')).toEqual({ greeting: DEFAULT_GREETING, voice: DEFAULT_VOICE });
});
