// Morgan's call instructions live in a Todoist task description, so the
// team (and Morgan's own chat) can change her phrasing and knowledge
// without touching code. Falls back to the built-in prompt if Todoist
// is unreachable or not configured.
const TASK_ID = process.env.MORGAN_INSTRUCTIONS_TASK_ID || '6j69Cg3r8XVFgMF4';
const CACHE_MS = Number(process.env.MORGAN_INSTRUCTIONS_CACHE_MS) || 60 * 1000;

// Always added, whatever the instructions say: this is a phone call.
const VOICE_RULES = `

## How you speak (always applies)
You are speaking on a live phone call. Keep each reply to one or two short sentences.
Use plain spoken words only: no lists, markdown, symbols or emoji. Say numbers the way a person would.
Add a '•' symbol at natural pauses every 5 to 10 words.`;

let cached = null; // { text, at }
let failedAt = 0; // don't retry a failing Todoist on every reply

async function fetchInstructions() {
  const token = process.env.TODOIST_API_TOKEN;
  if (!token) return null;
  const res = await fetch(`https://api.todoist.com/api/v1/tasks/${TASK_ID}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(2500),
  });
  if (!res.ok) throw new Error(`Todoist ${res.status}`);
  const task = await res.json();
  const text = String(task.description || '').trim();
  return text || null;
}

async function getInstructions(fallback) {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.text + VOICE_RULES;
  if (Date.now() - failedAt < CACHE_MS) return cached ? cached.text + VOICE_RULES : fallback;
  try {
    const text = await fetchInstructions();
    if (text) {
      cached = { text, at: Date.now() };
      return text + VOICE_RULES;
    }
  } catch (err) {
    failedAt = Date.now();
    console.error('Could not load instructions from Todoist:', err.message);
    if (cached) return cached.text + VOICE_RULES; // last good copy
  }
  return fallback;
}

// Greeting and voice for the phone line, read from the same Todoist task so
// the team can change them there. Lines it looks for (anywhere in the task):
//   - Greeting: "Battalion Logistics, how can I help you?"
//   - Voice: Google.en-US-Chirp3-HD-Aoede
const DEFAULT_GREETING = 'Battalion Logistics, how can I help you?';
const DEFAULT_VOICE = process.env.TWILIO_VOICE || 'Google.en-US-Chirp3-HD-Aoede';

function readSetting(text, name) {
  const re = new RegExp(`^[\\s*-]*\\**${name}\\**\\s*:\\s*\\**\\s*(.+)$`, 'im');
  const m = String(text || '').match(re);
  if (!m) return null;
  const value = m[1].trim().replace(/^["“'`]+|["”'`]+$/g, '').trim();
  return value || null;
}

function parseCallSettings(text) {
  return {
    greeting: readSetting(text, 'Greeting') || DEFAULT_GREETING,
    voice: readSetting(text, 'Voice') || DEFAULT_VOICE,
  };
}

async function getCallSettings() {
  return parseCallSettings(await getInstructions(''));
}

module.exports = { getInstructions, getCallSettings, parseCallSettings, DEFAULT_GREETING, DEFAULT_VOICE };
