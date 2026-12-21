// Chat on Telegram, through the company's Telegram bot.
// Telegram posts each message to POST /telegram, and replies go back through
// the Bot API. Setup steps are in the README.
const crypto = require('crypto');

const API = 'https://api.telegram.org';
const MAX_REPLY = 4096; // Telegram's limit for one message
const DEDUPE_MS = 60 * 60 * 1000;

// Sent as written, without the AI.
const WELCOME = 'Welcome to Battalion Logistics. I\'m the company\'s AI assistant. What can I help you with today?';
const FALLBACK = 'Thanks for your message. Battalion Logistics has it, and the right person will get back to you. You can also call (931) 422-8825.';
const CLOSED = 'This chat is closed right now. Please call Battalion Logistics at (931) 422-8825.';

const token = () => String(process.env.TELEGRAM_BOT_TOKEN || '').trim();

function configured() {
  return !!token();
}

function enabled() {
  return configured() && String(process.env.TELEGRAM_ENABLED || 'true').trim().toLowerCase() !== 'false';
}

// Telegram repeats this in a header on every post, which proves the post is
// from Telegram. Made from the bot token, so there is no second key to set.
function webhookSecret(botToken = token()) {
  return botToken ? crypto.createHmac('sha256', botToken).update('telegram-webhook').digest('hex') : '';
}

function secretValid(header, botToken = token()) {
  const expected = Buffer.from(webhookSecret(botToken));
  const given = Buffer.from(String(header || ''));
  return expected.length > 0 && given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

// File links contain the bot token, so files are only named, never linked.
function describeExtras(m) {
  const out = [];
  if (m.contact) {
    const name = [m.contact.first_name, m.contact.last_name].filter(Boolean).join(' ');
    out.push(`[Shared a contact: ${[name, m.contact.phone_number].filter(Boolean).join(', ')}]`);
  }
  if (m.location) out.push(`[Shared a location: ${m.location.latitude}, ${m.location.longitude}]`);
  if (m.document) out.push(`[Sent a file you cannot open: ${m.document.file_name || 'document'}]`);
  else if (m.photo) out.push('[Sent a photo you cannot open]');
  else if (m.voice || m.audio) out.push('[Sent a voice or audio message you cannot hear]');
  else if (m.video || m.video_note || m.animation) out.push('[Sent a video you cannot open]');
  else if (m.sticker) out.push(`[Sent a sticker ${m.sticker.emoji || ''}`.trim() + ']');
  return out;
}

// Turn one webhook post into a visitor message, or null when there is nothing
// to answer (groups, other bots, service notices).
function parseUpdate(update = {}) {
  const m = update && update.message;
  if (!m || !m.chat || m.chat.type !== 'private' || !m.from || m.from.is_bot) return null;
  const person = String(m.chat.id);
  if (!/^\d+$/.test(person)) return null;
  const text = String(m.text || m.caption || '').trim();
  const start = /^\/start\b/i.test(text); // the "Start" button on a new chat
  const input = start ? '' : [text, ...describeExtras(m)].filter(Boolean).join('\n');
  if (!start && !input) return null;
  return {
    id: update.update_id,
    person,
    start,
    input,
    name: [m.from.first_name, m.from.last_name].filter(Boolean).join(' ').replace(/[[\]\s]+/g, ' ').trim(),
    username: /^\w+$/.test(m.from.username || '') ? m.from.username : '',
    sessionId: `tg_${person}`,
  };
}

// Goes in front of a chat's first message, so Morgan and the brief know who wrote.
function introLine(msg) {
  return `[Telegram message from ${msg.name || 'a visitor'}${msg.username ? `, t.me/${msg.username}` : ''}]`;
}

// Telegram re-sends posts it thinks were missed. False when already handled.
const seen = new Map(); // update id -> time handled
function firstTime(id, now = Date.now()) {
  for (const [key, at] of seen) if (now - at >= DEDUPE_MS) seen.delete(key);
  if (seen.has(id)) return false;
  seen.set(id, now);
  return true;
}

async function call(method, body) {
  let res;
  try {
    res = await fetch(`${API}/bot${token()}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
  } catch (err) {
    // Rebuilt without the address, which contains the token.
    throw new Error(`Telegram ${method}: ${err.name === 'TimeoutError' ? 'timed out' : 'could not connect'}`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) throw new Error(`Telegram ${method} ${res.status}: ${data.description || 'no details'}`);
  return data.result;
}

function sendMessage(person, text) {
  return call('sendMessage', { chat_id: person, text: text.slice(0, MAX_REPLY) });
}

// Shows "typing..." while Morgan writes. Never worth failing a reply over.
function showTyping(person) {
  return call('sendChatAction', { chat_id: person, action: 'typing' })
    .catch((err) => console.error('Telegram typing indicator failed:', err.message));
}

// Tells Telegram where to post messages. Runs at startup, so adding the bot
// token on Render is the only setup the app needs.
async function register(baseUrl) {
  if (!configured()) return false;
  if (!/^https:\/\//.test(baseUrl || '')) {
    console.log('Telegram: no public https address, webhook not registered');
    return false;
  }
  try {
    await call('setWebhook', { url: `${baseUrl}/telegram`, secret_token: webhookSecret(), allowed_updates: ['message'] });
    console.log(`Telegram chat connected (${enabled() ? 'on' : 'switched off'})`);
    return true;
  } catch (err) {
    console.error('Telegram chat not connected:', err.message);
    return false;
  }
}

module.exports = { WELCOME, FALLBACK, CLOSED, configured, enabled, webhookSecret, secretValid, parseUpdate, introLine, firstTime, sendMessage, showTyping, register };
