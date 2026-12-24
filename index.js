const express = require('express');
const fs = require('fs');
const path = require('path');
const app = express();
// Keep the raw body: Facebook signs it, and /facebook checks the signature.
app.use(express.json({ verify: (req, _res, buf) => { req.rawBody = buf; } }));
app.use(express.urlencoded({ extended: false }));

const { GptService } = require('./services/gpt-service');
const { sendCallBrief } = require('./services/call-brief');
const { getCallSettings, endsCall, stripEndToken } = require('./services/instructions');
const {
  KEYPAD, KEYPAD_RULES, keypadNote, dropInventedNumber, LANGUAGE_RULES, callerInput, languagesOn, stripLanguageMarker, currentLanguage, listenSettings, voiceFor, phrase,
} = require('./services/languages');
const { parseInbound, cleanReply, twimlReply } = require('./services/messaging');
const {
  originAllowed, chatSessionId, cleanMessage, cleanChatReply, clientIp, ChatLimiter, LIMIT_REPLIES,
} = require('./services/web-chat');
const outbound = require('./services/outbound');
const facebook = require('./services/facebook');
const telegram = require('./services/telegram');
const VoiceResponse = require('twilio').twiml.VoiceResponse;

// A call is treated as over (and its brief sent) after this much silence.
const CALL_IDLE_MS = Number(process.env.CALL_IDLE_MS) || 3 * 60 * 1000;
// A text or WhatsApp chat is treated as over after this much quiet.
const TEXT_IDLE_MS = Number(process.env.TEXT_IDLE_MS) || 10 * 60 * 1000;
const TRANSCRIPTS = path.join(__dirname, 'transcripts');

// Conversation per caller, so Morgan remembers the whole call.
const sessions = new Map(); // sessionId -> { context, timer }

function sessionFile(sessionId) {
  return path.join(TRANSCRIPTS, `session-${sessionId}.json`);
}

function loadStoredContext(sessionId, idleMs = CALL_IDLE_MS) {
  const live = sessions.get(sessionId);
  if (live) return live.context;
  // Fallback if the server restarted mid-call: a recent transcript on disk.
  try {
    const file = sessionFile(sessionId);
    const stat = fs.statSync(file);
    if (Date.now() - stat.mtimeMs < idleMs) {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    }
  } catch (_) { /* no stored call */ }
  return null;
}

async function endCall(sessionId) {
  const entry = sessions.get(sessionId);
  sessions.delete(sessionId);
  if (!entry) return;
  // Archive the transcript so this caller's next call starts fresh.
  try {
    const file = sessionFile(sessionId);
    if (fs.existsSync(file)) fs.renameSync(file, file.replace(/\.json$/, `-${Date.now()}.json`));
  } catch (err) {
    console.error('Could not archive transcript:', err.message);
  }
  let brief = null;
  try {
    const job = sessionId.startsWith('out_') ? outbound.getJob(sessionId.split('_')[1]) : null;
    brief = await sendCallBrief(sessionId, entry.context, { name: job && job.name });
  } catch (err) {
    console.error('Call brief failed:', err);
  }
  // A call Morgan placed: report back on the team's request.
  if (sessionId.startsWith('out_')) {
    await outbound.finish(sessionId.split('_')[1], { brief }).catch((err) => console.error('Outbound report failed:', err));
  }
}

function touchSession(sessionId, context, idleMs = CALL_IDLE_MS) {
  const prev = sessions.get(sessionId);
  if (prev) clearTimeout(prev.timer);
  const timer = setTimeout(() => endCall(sessionId), idleMs);
  sessions.set(sessionId, { context, timer });
}

app.post('/webhook', async (req, res) => {
  try {
    const userInput = req.body.user_input || '';
    const sessionId = String(req.body.session_id || 'session-default').replace(/[^\w+.-]/g, '');

    console.log("USER INPUT:", userInput);
    console.log("SESSION ID:", sessionId);

    const gpt = new GptService();
    gpt.setSessionId(sessionId);
    gpt.loadContext(loadStoredContext(sessionId));

    let fullReply = '';
    gpt.on('gptreply', (data) => {
      if (data.partialResponse) {
        fullReply += data.partialResponse;
      }
    });

    try {
      await gpt.completion(userInput, 1);
    } finally {
      touchSession(sessionId, gpt.userContext);
    }

    const say = stripEndToken(fullReply).replace(/•/g, ' ').replace(/\s+/g, ' ').trim();
    return res.json({ say: say || 'Sorry, I didn’t catch that.' });
  } catch (error) {
    console.error('Error in webhook handler:', error);
    return res.status(500).json({ say: 'Sorry, something went wrong.' });
  }
});

// ---- Phone calls handled directly by this app (no Studio flow needed) ----
// Point the Twilio number's "A call comes in" webhook at POST /voice.
// Greeting and voice come from the Todoist "Morgan: Call instructions" task.

function callSessionId(body) {
  const sid = String(body.CallSid || 'call').replace(/[^\w]/g, '');
  if (/^outbound/i.test(String(body.Direction || ''))) {
    // A call Morgan placed: key it by the number she called.
    return `out_${sid}_${String(body.To || '').replace(/[^\d+]/g, '')}`;
  }
  const from = String(body.From || '').replace(/[^\d+]/g, '');
  return from ? `${sid}_${from}` : sid;
}

function speak(text) {
  return stripLanguageMarker(stripEndToken(text)).replace(/•/g, ' ').replace(/\s+/g, ' ').trim();
}

// Every call is forwarded by Google Voice, which asks the answering phone to
// press 1 before it connects the caller. Each "w" waits half a second so
// Google's prompt can start first. Set ACCEPT_DIGITS to "none" to turn off.
const ACCEPT_DIGITS = process.env.ACCEPT_DIGITS || 'wwww1';

// The phone number at the other end of the call.
function otherParty(body) {
  return /^outbound/i.test(String(body.Direction || '')) ? body.To : body.From;
}

// Say something, then listen for the caller's answer. `listen` holds the
// speech recognition settings (see services/languages.js).
function sayAndListen(voice, text, listen, retry = 0, twiml = new VoiceResponse()) {
  const gather = twiml.gather({
    input: 'speech',
    action: `/voice/reply?retry=${retry}`,
    method: 'POST',
    ...listen,
    actionOnEmptyResult: true,
  });
  gather.say({ voice }, text);
  // Gather always posts back (actionOnEmptyResult); this only runs if it can't.
  twiml.redirect({ method: 'POST' }, `/voice/reply?retry=${retry}`);
  return twiml.toString();
}

app.post('/voice', async (req, res) => {
  const { greeting, voice, callerLanguages } = await getCallSettings();
  const listen = listenSettings(languagesOn(callerLanguages, otherParty(req.body)));
  const sessionId = callSessionId(req.body);
  try {
    const gpt = new GptService();
    gpt.setSessionId(sessionId);
    gpt.setGreeting(greeting);
    touchSession(sessionId, gpt.userContext);
  } catch (err) {
    console.error('Could not start call session:', err.message); // still answer the call
  }
  const twiml = new VoiceResponse();
  if (ACCEPT_DIGITS !== 'none') {
    // Accept the forwarded call, then give the line a moment to connect.
    twiml.play({ digits: ACCEPT_DIGITS });
    twiml.pause({ length: 1 });
  }
  console.log(`📞 Call ${sessionId} from ${req.body.From || 'unknown'}: greeting with ${voice}`);
  res.type('text/xml').send(sayAndListen(voice, greeting, listen, 0, twiml));
});

app.post('/voice/reply', async (req, res) => {
  const { greeting, voice: englishVoice, callerLanguages } = await getCallSettings();
  const languages = languagesOn(callerLanguages, otherParty(req.body));
  const sessionId = callSessionId(req.body);
  const heard = callerInput(req.body);
  const retry = Number(req.query.retry) || 0;

  if (!heard) {
    const context = loadStoredContext(sessionId);
    const language = currentLanguage(context);
    const voice = voiceFor(language, englishVoice);
    if (retry >= 2) {
      const twiml = new VoiceResponse();
      twiml.say({ voice }, phrase(language, 'cantHear'));
      twiml.hangup();
      return res.type('text/xml').send(twiml.toString());
    }
    return res.type('text/xml').send(sayAndListen(voice, phrase(language, 'stillThere'), { ...listenSettings(languages, context, retry + 1), ...KEYPAD }, retry + 1));
  }

  console.log('CALLER:', heard, 'SESSION:', sessionId);
  const gpt = new GptService();
  gpt.setSessionId(sessionId);
  const job = sessionId.startsWith('out_') ? outbound.getJob(req.body.CallSid) : null;
  gpt.setGreeting(job ? job.opening : greeting);
  gpt.loadContext(loadStoredContext(sessionId));
  gpt.setExtraRules((job ? outbound.outboundRules(job) : '') + KEYPAD_RULES
    + (languages ? LANGUAGE_RULES : '') + keypadNote(gpt.userContext, heard));
  if (languages) gpt.setMaxTokens(300);
  let reply = '';
  gpt.on('gptreply', (data) => { if (data.partialResponse) reply += data.partialResponse; });
  try {
    await gpt.completion(heard, 1);
  } catch (err) {
    console.error('Reply failed:', err);
  } finally {
    touchSession(sessionId, gpt.userContext);
  }
  reply = dropInventedNumber(reply, gpt.userContext);
  const language = currentLanguage(gpt.userContext);
  const voice = voiceFor(language, englishVoice);
  if (endsCall(reply)) {
    // Morgan said goodbye: say it, then hang up.
    const twiml = new VoiceResponse();
    twiml.say({ voice }, speak(reply));
    twiml.hangup();
    console.log(`📴 Call ${sessionId} ended by Morgan`);
    setTimeout(() => endCall(sessionId), 1000); // send the call brief now
    return res.type('text/xml').send(twiml.toString());
  }
  res.type('text/xml').send(sayAndListen(voice, speak(reply) || phrase(language, 'sayAgain'), { ...listenSettings(languages, gpt.userContext), ...KEYPAD }));
});

// ---- Calls Morgan places (requested in Todoist, see services/outbound.js) ----

// The person (or their voicemail) picked up.
app.post('/voice/outbound', async (req, res) => {
  const { voice, callerLanguages } = await getCallSettings();
  const job = outbound.getJob(req.body.CallSid);
  const twiml = new VoiceResponse();
  if (!job) {
    twiml.hangup();
    return res.type('text/xml').send(twiml.toString());
  }
  const answeredBy = String(req.body.AnsweredBy || '');
  if (/^machine|^fax/.test(answeredBy)) {
    // Voicemail: leave a short message after the beep, then hang up.
    job.leftVoicemail = !answeredBy.startsWith('fax');
    outbound.saveJob(job);
    if (job.leftVoicemail) twiml.say({ voice }, job.voicemail);
    twiml.hangup();
    console.log(`📼 Outbound ${req.body.CallSid}: ${answeredBy}`);
    return res.type('text/xml').send(twiml.toString());
  }
  const sessionId = callSessionId(req.body);
  job.answered = true; // the brief and report come from endCall
  outbound.saveJob(job);
  try {
    const gpt = new GptService();
    gpt.setSessionId(sessionId);
    gpt.setGreeting(job.opening);
    touchSession(sessionId, gpt.userContext);
  } catch (err) {
    console.error('Could not start outbound session:', err.message);
  }
  console.log(`📞 Outbound ${sessionId} answered (${answeredBy || 'unknown'})`);
  res.type('text/xml').send(sayAndListen(voice, job.opening, listenSettings(languagesOn(callerLanguages, job.to)), 0, twiml));
});

// Twilio says the call is over (or never connected).
app.post('/voice/outbound/status', async (req, res) => {
  res.sendStatus(204);
  const callSid = req.body.CallSid;
  const status = String(req.body.CallStatus || '');
  const job = outbound.getJob(callSid);
  if (!job) return;
  if (status !== 'completed') {
    return outbound.finish(callSid, { status }).catch((err) => console.error('Outbound report failed:', err));
  }
  const sessionId = callSessionId({ ...req.body, Direction: 'outbound-api', To: job.to });
  if (job.answered) {
    // A person answered: endCall sends the brief and the report.
    if (sessions.has(sessionId)) endCall(sessionId);
    return;
  }
  outbound.finish(callSid, { voicemail: !!job.leftVoicemail }).catch((err) => console.error('Outbound report failed:', err));
});

// ---- Text messages and WhatsApp ----
// Point the number's "A message comes in" webhook (SMS) and the WhatsApp
// sender's incoming-message webhook at POST /message. Morgan asks the same
// lead questions as on calls, and the brief goes to Todoist after
// TEXT_IDLE_MS of quiet.

// One reply at a time per sender, so quick back-to-back messages keep order.
const textQueues = new Map(); // sessionId -> promise
function inOrder(sessionId, job) {
  const prev = textQueues.get(sessionId) || Promise.resolve();
  const next = prev.catch(() => {}).then(job);
  textQueues.set(sessionId, next);
  next.finally(() => { if (textQueues.get(sessionId) === next) textQueues.delete(sessionId); }).catch(() => {});
  return next;
}

async function textReply(msg) {
  const gpt = new GptService();
  gpt.setSessionId(msg.sessionId);
  gpt.setChannel('text');
  gpt.loadContext(loadStoredContext(msg.sessionId, TEXT_IDLE_MS));
  let reply = '';
  gpt.on('gptreply', (data) => { if (data.partialResponse) reply += data.partialResponse; });
  const label = msg.channel === 'whatsapp' ? 'WhatsApp' : 'Text';
  const input = msg.name && gpt.userContext.length <= 1
    ? `[${label} from ${msg.name}]\n${msg.input}` : msg.input;
  try {
    await gpt.completion(input, 1);
  } finally {
    touchSession(msg.sessionId, gpt.userContext, TEXT_IDLE_MS);
  }
  return cleanReply(reply);
}

app.post('/message', async (req, res) => {
  const msg = parseInbound(req.body);
  console.log(`💬 ${msg.channel} from ${msg.from || 'unknown'}: ${msg.input}`);
  if (!msg.input || msg.optOut) {
    return res.type('text/xml').send(twimlReply(''));
  }
  try {
    const reply = await inOrder(msg.sessionId, () => textReply(msg));
    res.type('text/xml').send(twimlReply(reply || 'Thanks for your message. This is Morgan with Battalion Logistics. What can I help you with?'));
  } catch (err) {
    console.error('Text reply failed:', err);
    res.type('text/xml').send(twimlReply('Thanks for your message. Battalion Logistics has it, and the right person will get back to you.'));
  }
});

// ---- Website chat ----
// The chat bubble on the website loads GET /chat/widget.js and posts each
// visitor message to POST /chat. Same lead questions as calls; the brief
// goes to Todoist after WEB_IDLE_MS of quiet. Turn it off without touching
// the website by setting CHAT_ENABLED=false (the bubble then shows the phone
// number instead of chatting).
const WEB_IDLE_MS = Number(process.env.WEB_IDLE_MS) || 10 * 60 * 1000;
const chatEnabled = () => String(process.env.CHAT_ENABLED || 'true').toLowerCase() !== 'false';
const chatLimiter = new ChatLimiter();

function chatCors(req, res) {
  const origin = req.headers.origin;
  if (!originAllowed(origin, req.headers.host)) return false;
  res.set({
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  });
  return true;
}

async function webReply(sessionId, text) {
  const gpt = new GptService();
  gpt.setSessionId(sessionId);
  gpt.loadContext(loadStoredContext(sessionId, WEB_IDLE_MS));
  gpt.setChannel('web');
  let reply = '';
  gpt.on('gptreply', (data) => { if (data.partialResponse) reply += data.partialResponse; });
  try {
    await gpt.completion(text, 1);
  } finally {
    touchSession(sessionId, gpt.userContext, WEB_IDLE_MS);
  }
  return cleanChatReply(reply);
}

app.options('/chat', (req, res) => {
  if (!chatCors(req, res)) return res.sendStatus(403);
  res.sendStatus(204);
});

app.post('/chat', async (req, res) => {
  if (!chatCors(req, res)) return res.status(403).json({ error: 'not_allowed' });
  if (!chatEnabled()) return res.status(503).json({ error: 'off' });
  const sessionId = chatSessionId(req.body && req.body.chat);
  const text = cleanMessage(req.body && req.body.message);
  if (!sessionId || !text) return res.status(400).json({ error: 'bad_request' });

  const limited = chatLimiter.check(clientIp(req), sessionId);
  if (limited) return res.json({ reply: LIMIT_REPLIES[limited], limited });

  console.log(`🌐 Website chat ${sessionId}: ${text}`);
  try {
    const reply = await inOrder(sessionId, () => webReply(sessionId, text));
    res.json({ reply: reply || 'Thanks! Could you tell me a bit more about what you need?' });
  } catch (err) {
    console.error('Website chat reply failed:', err);
    res.status(502).json({ error: 'reply_failed' });
  }
});

// The chat bubble script. Short cache so fixes reach the site quickly.
app.get('/chat/widget.js', (req, res) => {
  res.set({ 'Cache-Control': 'public, max-age=300', 'Access-Control-Allow-Origin': '*' });
  res.type('application/javascript').sendFile(path.join(__dirname, 'public', 'chat-widget.js'));
});

// A blank page with only the bubble on it, for testing before the website.
app.get('/chat/test', (req, res) => {
  res.type('html').sendFile(path.join(__dirname, 'public', 'chat-test.html'));
});

// ---- Chat on the Facebook Page ----
// Point the Meta app's webhook at /facebook (see README). Same lead questions
// as calls; the brief goes to Todoist after TEXT_IDLE_MS of quiet. If a
// teammate answers from the Page inbox, Morgan leaves that chat to them.
// Turn it off with FACEBOOK_ENABLED=false.
const facebookChats = new facebook.ChatState();

async function facebookReply(event) {
  if (facebookChats.teamHasIt(event.person)) return;
  facebook.showTyping(event.person);
  let reply;
  try {
    const gpt = new GptService();
    gpt.setSessionId(event.sessionId);
    gpt.setChannel('facebook');
    gpt.loadContext(loadStoredContext(event.sessionId, TEXT_IDLE_MS));
    gpt.on('gptreply', (data) => { if (data.partialResponse) reply = (reply || '') + data.partialResponse; });
    const name = gpt.userContext.length <= 1 ? await facebook.getName(event.person) : '';
    try {
      await gpt.completion(name ? `[Facebook message from ${name}]\n${event.input}` : event.input, 1);
    } finally {
      touchSession(event.sessionId, gpt.userContext, TEXT_IDLE_MS);
    }
    reply = cleanReply(reply || '') || 'Thanks for your message. This is Morgan, Battalion Logistics\' AI assistant. What can I help you with?';
  } catch (err) {
    console.error('Facebook reply failed:', err);
    reply = 'Thanks for your message. Battalion Logistics has it, and the right person will get back to you.';
  }
  if (facebookChats.teamHasIt(event.person)) return; // a teammate answered meanwhile
  await facebook.sendMessage(event.person, reply);
}

app.get('/facebook', (req, res) => {
  const challenge = facebook.verifyChallenge(req.query);
  if (challenge === null) return res.sendStatus(403);
  res.type('text/plain').send(challenge);
});

app.post('/facebook', (req, res) => {
  if (!facebook.signatureValid(req.rawBody, req.get('x-hub-signature-256'))) return res.sendStatus(403);
  // Answer right away: Meta re-sends anything not accepted within 5 seconds.
  res.sendStatus(200);
  if (!facebook.enabled()) return;
  for (const event of facebook.parseEvents(req.body)) {
    if (event.type === 'echo') {
      if (facebookChats.noteEcho(event)) console.log(`👤 Facebook chat fb_${event.person}: the team replied, Morgan is standing by`);
    } else if (facebookChats.accept(event)) {
      console.log(`💬 facebook from ${event.person}: ${event.input}`);
      inOrder(event.sessionId, () => facebookReply(event))
        .catch((err) => console.error('Facebook message not delivered:', err.message));
    }
  }
});

// ---- Chat on Telegram ----
// The app connects itself to the bot at startup (see README). Same lead
// questions as calls; the brief goes to Todoist after TEXT_IDLE_MS of quiet.
// Turn it off with TELEGRAM_ENABLED=false.
async function telegramReply(msg) {
  if (!telegram.enabled()) return telegram.sendMessage(msg.person, telegram.CLOSED);
  const gpt = new GptService();
  gpt.setSessionId(msg.sessionId);
  gpt.setChannel('telegram');
  gpt.loadContext(loadStoredContext(msg.sessionId, TEXT_IDLE_MS));
  const isNew = !gpt.userContext.some((m) => m.role === 'user');
  if (msg.start) {
    if (isNew) {
      gpt.userContext = [gpt.userContext[0], { role: 'assistant', content: telegram.WELCOME }];
      touchSession(msg.sessionId, gpt.userContext, TEXT_IDLE_MS);
    }
    return telegram.sendMessage(msg.person, telegram.WELCOME);
  }
  telegram.showTyping(msg.person);
  let reply = '';
  gpt.on('gptreply', (data) => { if (data.partialResponse) reply += data.partialResponse; });
  try {
    await gpt.completion(isNew ? `${telegram.introLine(msg)}\n${msg.input}` : msg.input, 1);
    reply = cleanReply(reply) || telegram.WELCOME;
  } catch (err) {
    console.error('Telegram reply failed:', err);
    reply = telegram.FALLBACK;
  } finally {
    touchSession(msg.sessionId, gpt.userContext, TEXT_IDLE_MS);
  }
  return telegram.sendMessage(msg.person, reply);
}

app.post('/telegram', (req, res) => {
  if (!telegram.secretValid(req.get('x-telegram-bot-api-secret-token'))) return res.sendStatus(403);
  res.sendStatus(200); // answer right away, or Telegram re-sends the message
  const msg = telegram.parseUpdate(req.body);
  if (!msg || !telegram.firstTime(msg.id)) return;
  console.log(`💬 telegram from ${msg.person}: ${msg.start ? '(opened the chat)' : msg.input}`);
  inOrder(msg.sessionId, () => telegramReply(msg))
    .catch((err) => console.error('Telegram message not delivered:', err.message));
});

// Optional: point a Twilio call status callback here to send the brief
// as soon as the caller hangs up, instead of after the idle wait.
app.post('/call-status', (req, res) => {
  const from = req.body.From || req.body.from;
  const status = req.body.CallStatus || req.body.call_status;
  if (from && (!status || status === 'completed')) {
    for (const id of sessions.keys()) {
      if (id.endsWith(`_${from}`) && !/^(sms|wa|fb|tg|web)_/.test(id)) endCall(id);
    }
  }
  res.sendStatus(204);
});

app.get('/', (req, res) => res.send('Morgan is running.'));
// For the uptime monitor that keeps the free Render instance awake.
// The chat bubble also calls it on page load to wake the server early.
app.get('/health', (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.type('text/plain').send(chatEnabled() ? 'ok' : 'ok chat-off');
});

// Log stray async errors instead of letting them crash the server mid-call.
process.on('unhandledRejection', (err) => {
  console.error('Unhandled rejection:', err);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server is running on port ${PORT}`);
  outbound.startPolling();
  telegram.register((process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/$/, ''));
});
