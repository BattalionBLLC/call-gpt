const {
  keypadNote, dropInventedNumber, LANGUAGES, LANGUAGE_RULES, callerInput, languagesOn, stripLanguageMarker, currentLanguage, otherLanguages, listenSettings, voiceFor, phrase,
} = require('../services/languages');
const { parseCallSettings, endsCall } = require('../services/instructions');
const { transcriptText } = require('../services/call-brief');

const AOEDE = 'Google.en-US-Chirp3-HD-Aoede';
const ENGLISH = { language: 'en-US', speechTimeout: 'auto' };
const system = { role: 'system', content: 'rules' };
const greeting = { role: 'assistant', content: 'Battalion Logistics, how can I help you?' };
const user = (content) => ({ role: 'user', content });
const morgan = (content) => ({ role: 'assistant', content });

test('off unless the instructions turn it on', () => {
  expect(languagesOn(parseCallSettings('').callerLanguages, '+13055550100')).toBe(false);
  expect(languagesOn(parseCallSettings('- Caller languages: off').callerLanguages, '+13055550100')).toBe(false);
  expect(languagesOn(parseCallSettings('- Caller languages: on').callerLanguages, '+13055550100')).toBe(true);
});

test('test mode only covers the phones listed', () => {
  const setting = parseCallSettings('- **Caller languages:** test 754-555-0111, (305) 555-0100').callerLanguages;
  expect(languagesOn(setting, '+17545550111')).toBe(true);
  expect(languagesOn(setting, '+13055550100')).toBe(true);
  expect(languagesOn(setting, '+13055550199')).toBe(false);
  expect(languagesOn(setting, 'anonymous')).toBe(false);
  expect(languagesOn('test', '')).toBe(false);
});

test('calls are untouched while it is off', () => {
  expect(listenSettings(false, [system, greeting])).toEqual(ENGLISH);
  expect(voiceFor(null, AOEDE)).toBe(AOEDE);
});

test('hears the first answer in ten languages, then goes back to English settings', () => {
  expect(listenSettings(true, [system, greeting])).toMatchObject({ language: 'multi', speechModel: 'deepgram_nova-3' });
  const call = [system, greeting, user('I need a truckload of rice'), morgan('[LANG:en] Sure. Where is it going?')];
  expect(listenSettings(true, call)).toEqual(ENGLISH);
});

test('a bare hello does not settle the language, but only for one more answer', () => {
  const call = [system, greeting, user('Hello?'), morgan('[LANG:en] Hi, how can I help?')];
  expect(listenSettings(true, call).language).toBe('multi');
  expect(listenSettings(true, [...call, user('Yes'), morgan('[LANG:en] What do you need?')])).toEqual(ENGLISH);
});

test('stays in the language of the caller with the same named voice', () => {
  const call = [system, greeting, user('Necesito arroz'), morgan('[LANG:es] Claro. ¿Adónde lo enviamos?')];
  expect(currentLanguage(call)).toBe('es');
  expect(listenSettings(true, call).language).toBe('multi');
  expect(listenSettings(true, call, 1).language).toBe('multi');
  expect(voiceFor('es', AOEDE)).toBe('Google.es-US-Chirp3-HD-Aoede');
  expect(voiceFor('ja', 'Polly.Joanna-Neural')).toBe('Google.ja-JP-Chirp3-HD-Aoede');
});

test('falls back to the usual settings when the first answer is not heard', () => {
  expect(listenSettings(true, [system, greeting], 1)).toEqual(ENGLISH);
});

test('never asks Twilio for the "auto" pause with the multilingual recognizer', () => {
  const es = [system, greeting, user('Hola'), morgan('[LANG:es] Hola')];
  [[system, greeting], es].forEach((c) => expect(Number.isInteger(listenSettings(true, c).speechTimeout)).toBe(true));
});

test('the marker is never spoken or shown, and goodbye still hangs up', () => {
  expect(stripLanguageMarker('[LANG:es] Claro, • dígame.')).toBe('Claro, • dígame.');
  expect(endsCall('[LANG:es] Gracias por llamar. ¡Adiós! [END_CALL]')).toBe(true);
  expect(transcriptText([morgan('[LANG:es] Hola. • [END_CALL]')])).toBe('Morgan: Hola.');
});

test('a language Morgan cannot speak is treated as English', () => {
  expect(currentLanguage([morgan('[LANG:zh] Hello')])).toBe('en');
  expect(otherLanguages([morgan('[LANG:en] Hi'), morgan('[LANG:fr] Oui'), morgan('[LANG:fr] Bien')])).toEqual(['fr']);
});

test('every language has its fixed lines and is in the rules', () => {
  expect(Object.keys(LANGUAGES)).toHaveLength(10);
  Object.entries(LANGUAGES).forEach(([code, l]) => {
    ['stillThere', 'cantHear', 'sayAgain', 'typeNumber'].forEach((key) => expect(phrase(code, key)).toBeTruthy());
    expect(LANGUAGE_RULES).toContain(`[LANG:${code}] ${l.name}`);
  });
  expect(phrase(null, 'stillThere')).toBe('Sorry, are you still there?');
});

test('a typed number is passed on as typed', () => {
  expect(callerInput({ Digits: '50422352442' })).toBe('[keypad: 50422352442]');
  expect(callerInput({ SpeechResult: ' Hola ' })).toBe('Hola');
  expect(callerInput({})).toBe('');
});

test('the keypad is due once Morgan has asked for a number and still has none', () => {
  const asked = [system, greeting, user('Necesito arroz'), morgan('[LANG:es] ¿Cuál es su número de teléfono?')];
  expect(keypadNote([system, greeting], 'I need rice')).toBe('');
  expect(keypadNote(asked, 'dos ocho')).toMatch(/offer the keypad/);
  expect(keypadNote(asked, '9545550100')).toBe('');
  expect(keypadNote([...asked, user('[keypad: 50422352442]'), morgan('[LANG:es] ¿Es correcto?')], 'Sí')).toBe('');
  expect(keypadNote([system, greeting, user('Hi'), morgan('What is the best number to reach you?')], 'It is 0')).toMatch(/keypad/);
});

test('a number the caller never typed is not spoken and does not reach the brief', () => {
  const invented = 'I see you entered [keypad: 3055551234]. Is that correct?';
  const context = [system, greeting, user('Number in here, now.'), morgan(invented)];
  expect(dropInventedNumber(invented, context)).toMatch(/type your phone number on your keypad/);
  expect(transcriptText(context)).not.toMatch(/3055551234/);
  expect(dropInventedNumber('Thank you.', context)).toBe('Thank you.');
});
