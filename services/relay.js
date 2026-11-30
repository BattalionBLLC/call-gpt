require('colors');
const OpenAI = require('openai');
const { GptService } = require('./gpt-service');
const { sendCallBrief } = require('./call-brief');

const GREETING = 'Hi, this is Morgan with Battalion Logistics. How can I assist you today?';
const VOICE_RULES = `
You are speaking on a live phone call. Keep each reply to one or two short sentences, then let the caller talk.
Use plain spoken words only: no lists, symbols, emoji, or '•' markers. Say numbers the way a person would.`;

function escapeXml(s) {
  return String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
}

// TwiML for the phone number's "A call comes in" webhook: hand the call to
// Twilio ConversationRelay, which does speech-to-text, text-to-speech and
// lets the caller interrupt Morgan.
function incomingTwiml(host) {
  const attrs = {
    url: `wss://${host}/relay`,
    welcomeGreeting: GREETING,
    interruptible: 'any',
    ...(process.env.TTS_PROVIDER ? { ttsProvider: process.env.TTS_PROVIDER } : {}),
    ...(process.env.TTS_VOICE ? { voice: process.env.TTS_VOICE } : {}),
  };
  const attrText = Object.entries(attrs).map(([k, v]) => `${k}="${escapeXml(v)}"`).join(' ');
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Connect><ConversationRelay ${attrText} /></Connect></Response>`;
}

function handleRelay(ws) {
  const openai = new OpenAI();
  const gpt = new GptService();
  gpt.userContext[0].content += VOICE_RULES;
  gpt.userContext[1].content = GREETING;

  let sessionId = 'relay';
  let current = null; // { controller, spoken }
  let ended = false;

  const send = (msg) => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };

  async function reply() {
    const controller = new AbortController();
    const turn = { controller, spoken: '' };
    current = turn;
    try {
      const stream = await openai.chat.completions.create({
        model: process.env.OPENAI_MODEL || 'gpt-4.1-mini',
        messages: [gpt.userContext[0], ...gpt.userContext.slice(1).slice(-30)],
        stream: true,
        max_tokens: 150,
        temperature: 0.4,
      }, { signal: controller.signal });

      for await (const chunk of stream) {
        const token = (chunk.choices[0]?.delta?.content || '').replace(/•/g, '');
        if (token) {
          turn.spoken += token;
          send({ type: 'text', token, last: false });
        }
      }
      send({ type: 'text', token: '', last: true });
    } catch (err) {
      if (controller.signal.aborted) return; // caller interrupted; handled below
      console.error('Relay AI error:', err.message);
      const sorry = 'Sorry, I had trouble with that. Could you say it again?';
      turn.spoken = sorry;
      send({ type: 'text', token: sorry, last: true });
    } finally {
      if (!controller.signal.aborted && turn.spoken) {
        gpt.userContext.push({ role: 'assistant', content: turn.spoken });
      }
      if (current === turn) current = null;
    }
  }

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch (_) { return; }

    if (msg.type === 'setup') {
      sessionId = `${msg.callSid || 'call'}_${msg.from || 'unknown'}`;
      gpt.setSessionId(sessionId);
      console.log(`📞 Call started ${sessionId}`.cyan);
    } else if (msg.type === 'prompt' && msg.last !== false) {
      const text = String(msg.voicePrompt || '').trim();
      if (!text) return;
      console.log('CALLER:', text);
      if (current) current.controller.abort();
      gpt.userContext.push({ role: 'user', content: text });
      reply();
    } else if (msg.type === 'interrupt') {
      // Keep only what Morgan actually said before the caller cut in.
      const heard = msg.utteranceUntilInterrupt || '';
      if (current) {
        current.controller.abort();
        if (heard) gpt.userContext.push({ role: 'assistant', content: `${heard}...` });
        current = null;
      } else {
        const last = gpt.userContext[gpt.userContext.length - 1];
        if (last && last.role === 'assistant' && heard) last.content = `${heard}...`;
      }
    } else if (msg.type === 'error') {
      console.error('ConversationRelay error:', msg.description);
    }
  });

  ws.on('close', async () => {
    if (ended) return;
    ended = true;
    if (current) current.controller.abort();
    try { gpt.saveSession(); } catch (_) {}
    try {
      await sendCallBrief(sessionId, gpt.userContext);
    } catch (err) {
      console.error('Call brief failed:', err);
    }
  });

  ws.on('error', (err) => console.error('Relay socket error:', err.message));
}

module.exports = { incomingTwiml, handleRelay };
