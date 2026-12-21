// Chat on the company's Facebook Page (the Page's "Message" button).
// Meta posts each message to POST /facebook, and replies go back through
// the Send API. Setup steps are in the README.
const crypto = require('crypto');

const GRAPH = `https://graph.facebook.com/${process.env.FB_GRAPH_VERSION || 'v26.0'}`;
// Marks replies as Morgan's, so their echoes aren't mistaken for the team's.
const MORGAN = 'morgan';
// When someone on the team answers from the Page inbox, Morgan stays out of
// that chat for this long.
const HANDOFF_MS = Number(process.env.FB_HANDOFF_MS) || 12 * 60 * 60 * 1000;
// A Page reply this soon after a visitor's message is an automatic one
// (Facebook's "instant reply"), not a person.
const AUTO_REPLY_MS = 5000;
const MAX_REPLY = 2000; // Facebook's limit for one message
const DEDUPE_MS = 60 * 60 * 1000;

function enabled() {
  return String(process.env.FACEBOOK_ENABLED || 'true').toLowerCase() !== 'false'
    && !!process.env.FB_PAGE_TOKEN && !!process.env.FB_APP_SECRET;
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// Meta checks the address once, when it is saved in the app's settings.
function verifyChallenge(query = {}) {
  const expected = process.env.FB_VERIFY_TOKEN;
  if (!expected || query['hub.mode'] !== 'subscribe') return null;
  return safeEqual(query['hub.verify_token'] || '', expected) ? String(query['hub.challenge'] || '') : null;
}

// Every message is signed with the app secret; anything else is not from Meta.
function signatureValid(rawBody, header, secret = process.env.FB_APP_SECRET) {
  if (!rawBody || !secret) return false;
  const expected = `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;
  return safeEqual(header || '', expected);
}

function describeAttachment(a = {}) {
  const payload = a.payload || {};
  if (payload.sticker_id) return '[Sent a sticker or thumbs up]';
  if (payload.coordinates) return `[Shared a location: ${payload.coordinates.lat}, ${payload.coordinates.long}]`;
  return `[Sent a file: ${payload.url || 'no link'} (${a.type || 'file'})]`;
}

// Turn one webhook post into visitor messages and replies the Page sent.
function parseEvents(body = {}) {
  if (body.object !== 'page') return [];
  const out = [];
  for (const entry of body.entry || []) {
    for (const event of entry.messaging || []) {
      const m = event.message;
      if (m && m.is_echo) {
        if (event.recipient) out.push({ type: 'echo', person: String(event.recipient.id), byMorgan: m.metadata === MORGAN, at: event.timestamp });
        continue;
      }
      if (!event.sender || !event.sender.id) continue;
      const person = String(event.sender.id).replace(/\D/g, '');
      let input = '';
      if (m && !m.is_deleted) {
        input = [String(m.text || '').trim(), ...(m.attachments || []).map(describeAttachment)].filter(Boolean).join('\n');
      } else if (event.postback) {
        input = String(event.postback.title || '').trim(); // a tapped button, e.g. "Get Started"
      }
      if (!person || !input) continue; // read receipts, reactions and so on
      out.push({
        type: 'message',
        person,
        input,
        id: (m && m.mid) || (event.postback && event.postback.mid) || `${person}-${event.timestamp}`,
        at: event.timestamp,
        sessionId: `fb_${person}`,
      });
    }
  }
  return out;
}

// Remembers handled messages (Meta re-sends some) and chats the team took over.
class ChatState {
  constructor() {
    this.seen = new Map(); // message id -> time handled
    this.lastFrom = new Map(); // person -> time of their last message
    this.handedOff = new Map(); // person -> time a teammate replied
  }

  // Records a visitor message. False when it was already handled.
  accept(event, now = Date.now()) {
    for (const [map, keep] of [[this.seen, DEDUPE_MS], [this.lastFrom, DEDUPE_MS], [this.handedOff, HANDOFF_MS]]) {
      for (const [key, at] of map) if (now - at >= keep) map.delete(key);
    }
    if (this.seen.has(event.id)) return false;
    this.seen.set(event.id, now);
    this.lastFrom.set(event.person, event.at || now);
    return true;
  }

  // The Page sent something. Returns true when a teammate stepped in.
  noteEcho(event, now = Date.now()) {
    if (event.byMorgan) return false;
    const last = this.lastFrom.get(event.person);
    const at = event.at || now;
    if (last && at - last >= 0 && at - last < AUTO_REPLY_MS) return false;
    this.handedOff.set(event.person, now);
    return true;
  }

  teamHasIt(person, now = Date.now()) {
    const at = this.handedOff.get(person);
    return at !== undefined && now - at < HANDOFF_MS;
  }
}

async function graph(path, body) {
  const res = await fetch(`${GRAPH}/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${process.env.FB_PAGE_TOKEN}`, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Facebook ${res.status}: ${await res.text()}`);
  return res.json();
}

function sendMessage(person, text) {
  return graph('me/messages', {
    recipient: { id: person },
    messaging_type: 'RESPONSE',
    message: { text: text.slice(0, MAX_REPLY), metadata: MORGAN },
  });
}

// Shows "typing..." while Morgan writes. Never worth failing a reply over.
function showTyping(person) {
  return graph('me/messages', { recipient: { id: person }, sender_action: 'typing_on' })
    .catch((err) => console.error('Facebook typing indicator failed:', err.message));
}

// The visitor's Facebook name, when Meta lets the app see it.
async function getName(person) {
  try {
    const p = await graph(`${person}?fields=first_name,last_name`);
    return [p.first_name, p.last_name].filter(Boolean).join(' ');
  } catch (err) {
    console.log('Facebook name not available:', err.message);
    return '';
  }
}

module.exports = { enabled, verifyChallenge, signatureValid, parseEvents, ChatState, sendMessage, showTyping, getName };
