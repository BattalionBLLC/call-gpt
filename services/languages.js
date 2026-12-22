// Answering callers in their own language.
//
// Off until the Todoist "Morgan: Call instructions" task has this line:
//   - Caller languages: on
// To try it on some phones only, list them instead:
//   - Caller languages: test 754-281-1459
// Remove the line (or write "off") to go back to English only. No deploy needed.
//
// How a call works when it is on: Morgan greets in English as always, and the
// caller's first answer is heard by a recognizer that knows ten languages.
// English callers then go back to the usual English settings. For the others,
// Morgan keeps listening in all ten and speaks with the same named voice in
// the caller's language. She starts each reply with a marker such as
// [LANG:es], which is how the app knows which voice to use. The marker is
// never spoken and never shown in briefs.

// Each language Twilio's multilingual recognizer (Deepgram nova-3, "multi")
// understands, with Morgan's own fixed lines for it.
const LANGUAGES = {
  en: {
    name: 'English', locale: 'en-US',
    stillThere: 'Sorry, are you still there?',
    cantHear: 'Sorry, I can’t hear you. Please call back anytime. Goodbye.',
    sayAgain: 'Sorry, could you say that again?',
    typeNumber: 'Please type your phone number on your keypad, then press the pound key.',
  },
  es: {
    name: 'Spanish', locale: 'es-US',
    stillThere: 'Disculpe, ¿sigue ahí?',
    cantHear: 'Disculpe, no puedo escucharle. Llámenos de nuevo cuando guste. Adiós.',
    sayAgain: 'Disculpe, ¿podría repetirlo?',
    typeNumber: 'Por favor, marque su número de teléfono en el teclado y luego presione la tecla numeral.',
  },
  fr: {
    name: 'French', locale: 'fr-FR',
    stillThere: 'Excusez-moi, êtes-vous toujours là ?',
    cantHear: 'Désolée, je ne vous entends pas. N’hésitez pas à rappeler. Au revoir.',
    sayAgain: 'Excusez-moi, pourriez-vous répéter ?',
    typeNumber: 'Veuillez composer votre numéro de téléphone sur le clavier, puis appuyer sur la touche dièse.',
  },
  de: {
    name: 'German', locale: 'de-DE',
    stillThere: 'Entschuldigung, sind Sie noch da?',
    cantHear: 'Entschuldigung, ich kann Sie nicht hören. Rufen Sie gerne wieder an. Auf Wiederhören.',
    sayAgain: 'Entschuldigung, könnten Sie das bitte wiederholen?',
    typeNumber: 'Bitte geben Sie Ihre Telefonnummer über die Tastatur ein und drücken Sie dann die Raute-Taste.',
  },
  it: {
    name: 'Italian', locale: 'it-IT',
    stillThere: 'Mi scusi, è ancora in linea?',
    cantHear: 'Mi scusi, non riesco a sentirla. Ci richiami quando vuole. Arrivederci.',
    sayAgain: 'Mi scusi, potrebbe ripetere?',
    typeNumber: 'Per favore, digiti il suo numero di telefono sulla tastiera e poi prema il tasto cancelletto.',
  },
  pt: {
    name: 'Portuguese', locale: 'pt-BR',
    stillThere: 'Desculpe, ainda está na linha?',
    cantHear: 'Desculpe, não consigo ouvir. Ligue de novo quando quiser. Até logo.',
    sayAgain: 'Desculpe, poderia repetir?',
    typeNumber: 'Por favor, digite o seu número de telefone no teclado e depois aperte a tecla jogo da velha.',
  },
  nl: {
    name: 'Dutch', locale: 'nl-NL',
    stillThere: 'Sorry, bent u er nog?',
    cantHear: 'Sorry, ik kan u niet horen. U kunt ons altijd terugbellen. Tot ziens.',
    sayAgain: 'Sorry, kunt u dat herhalen?',
    typeNumber: 'Toets uw telefoonnummer in op het toetsenbord en druk daarna op het hekje.',
  },
  ru: {
    name: 'Russian', locale: 'ru-RU',
    stillThere: 'Извините, вы ещё на линии?',
    cantHear: 'Извините, я вас не слышу. Пожалуйста, перезвоните в любое время. До свидания.',
    sayAgain: 'Извините, не могли бы вы повторить?',
    typeNumber: 'Пожалуйста, наберите ваш номер телефона на клавиатуре, а затем нажмите решётку.',
  },
  hi: {
    name: 'Hindi', locale: 'hi-IN',
    stillThere: 'माफ़ कीजिए, क्या आप अभी भी लाइन पर हैं?',
    cantHear: 'माफ़ कीजिए, मुझे आपकी आवाज़ नहीं आ रही है। कृपया कभी भी दोबारा कॉल करें। नमस्ते।',
    sayAgain: 'माफ़ कीजिए, क्या आप दोबारा कह सकते हैं?',
    typeNumber: 'कृपया अपना फ़ोन नंबर कीपैड पर टाइप करें, फिर हैश बटन दबाएँ।',
  },
  ja: {
    name: 'Japanese', locale: 'ja-JP',
    stillThere: '恐れ入りますが、まだお電話口にいらっしゃいますか？',
    cantHear: '申し訳ございません、お声が聞こえないようです。またいつでもお電話ください。失礼いたします。',
    sayAgain: '恐れ入りますが、もう一度おっしゃっていただけますか？',
    typeNumber: 'お電話番号をキーパッドで入力してから、シャープを押してください。',
  },
};

const LANGUAGE_RULES = `

## The caller's language (always applies)
Start every reply with a marker for the language that reply is in: ${Object.entries(LANGUAGES).map(([code, l]) => `[LANG:${code}] ${l.name}`).join(', ')}. The caller never hears the marker.
Reply in the language the caller is speaking, and stay in it for the whole call, including your goodbye. Switch only if the caller clearly changes language or asks you to. A name, address, product or single foreign word is not a change of language.
If the caller asks whether you speak one of these languages, say yes in that language and carry on in it.
If the caller wants any other language, reply in simple English, say you will let the team know which language they need, and still take their details.
Be patient with callers whose English is limited: use short, simple words, and check that you understood. Never comment on their accent or English.
All the other rules apply the same way in every language. Keep names, emails and numbers exactly as the caller gives them. [END_CALL] stays in English.

## Phone numbers in other languages (only when the call is not in English)
Spoken digits are often misheard. A word that sounds like a digit, in the middle of a number, is that digit: in Spanish "nuevo" is "nueve" (9). Never treat such a word as a name or a place.
Ask for the callback number with its country code. International numbers do not always have 10 digits. Read it back one digit at a time and wait for a yes.

## Your next reply
The call is already under way and the caller has been greeted. Do not begin with a greeting or a thank-you for calling, even when you switch language. Answer what they just said. Thank them for calling only in your goodbye.`;

// Added on every phone call, whatever the language.
const KEYPAD_RULES = `

## Phone numbers and the keypad (always applies)
Ask for a phone number once in the normal way. If you have to ask for it again, because it was unclear, incomplete or wrong, offer the keypad in that same reply: "You can also type it on your phone's keypad, then press the pound key." This replaces any instruction above to just ask again digit by digit. It is optional: if the caller would rather say it, let them.
A number the caller typed arrives as a message from them, written [keypad: ...], and is exact. Read it back once, one digit at a time, and carry on in the language you were speaking.
Never write [keypad: ...] yourself. Never read back a number the caller has not given you: if you don't have it, say so.`;

// Lets a caller answer by typing as well as by speaking.
const KEYPAD = { input: 'dtmf speech', finishOnKey: '#' };

const digits = (phone) => String(phone || '').replace(/\D/g, '').slice(-10);

// Is this on for a call with this phone number? `setting` is the text after
// "Caller languages:" in the instructions.
function languagesOn(setting, phone) {
  const value = String(setting || '').trim();
  if (/^on\b/i.test(value)) return true;
  if (!/^test\b/i.test(value)) return false;
  const number = digits(phone);
  const testers = (value.match(/\+?\d[\d\s().-]{8,}\d/g) || []).map(digits);
  return number.length === 10 && testers.includes(number);
}

const MARKER = /\[\s*LANG\s*:\s*([a-z]{2})[^\]]*\]/gi;

function stripLanguageMarker(text) {
  return String(text || '').replace(MARKER, '').trim();
}

function markedLanguage(text) {
  const [first] = String(text || '').matchAll(MARKER);
  if (!first) return null;
  const code = first[1].toLowerCase();
  return LANGUAGES[code] ? code : 'en';
}

// Morgan's replies keep their markers in the stored conversation, so the
// language survives a restart in the middle of a call.
function currentLanguage(context) {
  for (const m of [...(context || [])].reverse()) {
    const code = m.role === 'assistant' && markedLanguage(m.content);
    if (code) return code;
  }
  return null;
}

// Languages other than English used in this conversation, in order.
function otherLanguages(context) {
  const codes = (context || []).filter((m) => m.role === 'assistant').map((m) => markedLanguage(m.content));
  return [...new Set(codes.filter((c) => c && c !== 'en'))];
}

// One or two words ("Hello?") don't show which language someone speaks, so
// Morgan listens for all ten once more before settling on English.
function languageSettled(context) {
  if (!currentLanguage(context)) return false;
  const heard = context.filter((m) => m.role === 'user').map((m) => String(m.content || '').trim());
  return heard.length >= 2 || heard.some((t) => t.split(/\s+/).length >= 3);
}

const ENGLISH = { language: 'en-US', speechTimeout: 'auto' };

// Twilio <Gather> settings for the next answer. This recognizer can't use
// speechTimeout "auto": it needs whole seconds of silence.
function listenSettings(on, context, retry = 0) {
  if (!on) return ENGLISH;
  const multi = { language: 'multi', speechModel: 'deepgram_nova-3' };
  const code = currentLanguage(context);
  if (code && code !== 'en') return { ...multi, speechTimeout: 2 }; // time to read out a number
  if (languageSettled(context)) return ENGLISH;
  // Heard nothing: use the usual settings, in case the other recognizer is down.
  return retry > 0 ? ENGLISH : { ...multi, speechTimeout: 1 };
}

// The same named voice in another language: Google's Chirp3-HD voices share
// their names across languages. Other voices don't, so those use Aoede.
function voiceFor(code, voice) {
  if (!code || code === 'en' || !LANGUAGES[code]) return voice;
  const m = String(voice).match(/^Google\.[a-z]{2,3}-[A-Z]{2}-(Chirp3-HD-\w+)$/);
  return `Google.${LANGUAGES[code].locale}-${m ? m[1] : 'Chirp3-HD-Aoede'}`;
}

function phrase(code, key) {
  return (LANGUAGES[code] || LANGUAGES.en)[key];
}

// What the caller said, or the number they typed on the keypad.
function callerInput(body) {
  const typed = String(body.Digits || '').replace(/\D/g, '');
  return typed ? `[keypad: ${typed}]` : String(body.SpeechResult || '').trim();
}

// "Number" in each language, to spot Morgan asking for one.
const NUMBER_WORDS = /\b(?:number|n[uú]mero|num[eé]ro|\w*nummer)\b|номер|नंबर|番号/i;

// A reminder for this reply only: Morgan has already asked for a number and
// still has no complete one, so the keypad is due.
function keypadNote(context, heard) {
  const asked = (context || []).slice(2).some((m) => m.role === 'assistant' && NUMBER_WORDS.test(m.content));
  const given = [...(context || []).filter((m) => m.role === 'user').map((m) => m.content), heard]
    .some((t) => String(t || '').replace(/\D/g, '').length >= 7);
  if (!asked || given) return '';
  return `

## Right now
You have already asked for a number and do not have a complete one yet. If you ask for their phone number again in this reply, offer the keypad in the same reply.`;
}

// Morgan must never claim a caller typed something: only callerInput() writes
// [keypad: ...]. If she writes one, ask for the number instead, and correct
// the stored conversation so the made-up number can't reach the brief.
function dropInventedNumber(reply, context) {
  if (!/\[\s*keypad/i.test(String(reply || ''))) return reply;
  const code = currentLanguage(context) || 'en';
  const fixed = `[LANG:${code}] ${phrase(code, 'typeNumber')}`;
  const last = context[context.length - 1];
  if (last && last.role === 'assistant') last.content = fixed;
  return fixed;
}

module.exports = {
  keypadNote, dropInventedNumber,
  KEYPAD, KEYPAD_RULES, callerInput,
  LANGUAGES, LANGUAGE_RULES, languagesOn, stripLanguageMarker, markedLanguage, currentLanguage,
  otherLanguages, languageSettled, listenSettings, voiceFor, phrase,
};
