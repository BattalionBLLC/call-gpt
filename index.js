const express = require('express');
const fs = require('fs');
const path = require('path');
const app = express();
require('express-ws')(app);
app.use(express.json());
app.use(express.urlencoded({ extended: false }));

const { GptService } = require('./services/gpt-service');
const { sendCallBrief } = require('./services/call-brief');
const { incomingTwiml, handleRelay } = require('./services/relay');

// A call is treated as over (and its brief sent) after this much silence.
const CALL_IDLE_MS = Number(process.env.CALL_IDLE_MS) || 3 * 60 * 1000;
const TRANSCRIPTS = path.join(__dirname, 'transcripts');

// Conversation per caller, so Morgan remembers the whole call.
const sessions = new Map(); // sessionId -> { context, timer }

function sessionFile(sessionId) {
  return path.join(TRANSCRIPTS, `session-${sessionId}.json`);
}

function loadStoredContext(sessionId) {
  const live = sessions.get(sessionId);
  if (live) return live.context;
  // Fallback if the server restarted mid-call: a recent transcript on disk.
  try {
    const file = sessionFile(sessionId);
    const stat = fs.statSync(file);
    if (Date.now() - stat.mtimeMs < CALL_IDLE_MS) {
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
  try {
    await sendCallBrief(sessionId, entry.context);
  } catch (err) {
    console.error('Call brief failed:', err);
  }
}

function touchSession(sessionId, context) {
  const prev = sessions.get(sessionId);
  if (prev) clearTimeout(prev.timer);
  const timer = setTimeout(() => endCall(sessionId), CALL_IDLE_MS);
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

    const say = fullReply.replace(/•/g, ' ').replace(/\s+/g, ' ').trim();
    return res.json({ say: say || 'Sorry, I didn’t catch that.' });
  } catch (error) {
    console.error('Error in webhook handler:', error);
    return res.status(500).json({ say: 'Sorry, something went wrong.' });
  }
});

// Optional: point a Twilio call status callback here to send the brief
// as soon as the caller hangs up, instead of after the idle wait.
app.post('/call-status', (req, res) => {
  const from = req.body.From || req.body.from;
  const status = req.body.CallStatus || req.body.call_status;
  if (from && (!status || status === 'completed')) {
    for (const id of sessions.keys()) {
      if (id.endsWith(`_${from}`)) endCall(id);
    }
  }
  res.sendStatus(204);
});

// Live conversation mode (Twilio ConversationRelay). Point the phone
// number's "A call comes in" webhook at POST /incoming to use it.
app.all('/incoming', (req, res) => {
  const host = process.env.PUBLIC_HOST || req.headers['x-forwarded-host'] || req.headers.host;
  res.type('text/xml').send(incomingTwiml(host));
});
app.ws('/relay', (ws) => handleRelay(ws));

app.get('/', (req, res) => res.send('Morgan is running.'));

// Log stray async errors instead of letting them crash the server mid-call.
process.on('unhandledRejection', (err) => {
  console.error('Unhandled rejection:', err);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server is running on port ${PORT}`);
});
