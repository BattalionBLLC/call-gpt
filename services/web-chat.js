// Website chat: the small chat bubble on battalionlogistics.com posts each
// visitor message to POST /chat. These helpers check where a message came
// from, keep one visitor (or a bot) from running up the AI bill, and key the
// conversation so the brief goes to Todoist like calls and texts do.

// Sites allowed to use the chat. Override with CHAT_ORIGINS (comma separated).
const DEFAULT_ORIGINS = 'https://battalionlogistics.com,https://www.battalionlogistics.com';
const MAX_MESSAGE = 1000; // characters per message
const MAX_PER_CHAT = Number(process.env.CHAT_MAX_PER_CHAT) || 40; // messages in one chat
const PER_IP = Number(process.env.CHAT_MAX_PER_IP) || 30; // messages per visitor per window
const PER_IP_WINDOW_MS = 10 * 60 * 1000;
const PER_HOUR_ALL = Number(process.env.CHAT_MAX_PER_HOUR) || 300; // all visitors together

function allowedOrigins() {
  return (process.env.CHAT_ORIGINS || DEFAULT_ORIGINS)
    .split(',').map((s) => s.trim().replace(/\/+$/, '').toLowerCase()).filter(Boolean);
}

// The widget's own test page is served by this server, so its origin is ok too.
function originAllowed(origin, host) {
  if (!origin) return false;
  const o = String(origin).replace(/\/+$/, '').toLowerCase();
  if (allowedOrigins().includes(o)) return true;
  if (host) {
    try { return new URL(o).host === String(host).toLowerCase(); } catch (_) { return false; }
  }
  return false;
}

// Visitor chat ids are random letters and digits made by the widget.
function chatSessionId(id) {
  const clean = String(id || '');
  return /^[A-Za-z0-9]{16,64}$/.test(clean) ? `web_${clean}` : null;
}

function cleanMessage(text) {
  return String(text || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, MAX_MESSAGE);
}

// Plain text for the chat window.
function cleanChatReply(text) {
  return String(text || '')
    .replace(/\[\s*END[_ ]CALL\s*\]/gi, '')
    .replace(/•/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim();
}

function clientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.socket?.remoteAddress || 'unknown';
}

// Simple in-memory limits. A restart resets them, which is fine.
class ChatLimiter {
  constructor({ perIp = PER_IP, windowMs = PER_IP_WINDOW_MS, perHour = PER_HOUR_ALL, perChat = MAX_PER_CHAT } = {}) {
    Object.assign(this, { perIp, windowMs, perHour, perChat });
    this.ips = new Map(); // ip -> [times]
    this.chats = new Map(); // sessionId -> count
    this.all = []; // times, everyone
  }

  // Returns null when allowed, or the reason it isn't.
  check(ip, sessionId, now = Date.now()) {
    this.all = this.all.filter((t) => now - t < 60 * 60 * 1000);
    if (this.all.length >= this.perHour) return 'busy';
    const times = (this.ips.get(ip) || []).filter((t) => now - t < this.windowMs);
    if (times.length >= this.perIp) return 'too_fast';
    const count = this.chats.get(sessionId) || 0;
    if (count >= this.perChat) return 'chat_full';
    times.push(now);
    this.ips.set(ip, times);
    this.chats.set(sessionId, count + 1);
    this.all.push(now);
    if (this.ips.size > 5000) this.ips.clear(); // keep memory small
    if (this.chats.size > 5000) this.chats.clear();
    return null;
  }
}

// What the visitor sees when a limit is hit.
const LIMIT_REPLIES = {
  busy: 'Our chat is very busy right now. Please call or text us, or try again in a little while.',
  too_fast: 'Thanks! Please give me a moment before sending more messages.',
  chat_full: 'Thanks for all the details. The right person on our team will get back to you. For anything else, please call or text us.',
};

module.exports = {
  originAllowed, chatSessionId, cleanMessage, cleanChatReply, clientIp,
  ChatLimiter, LIMIT_REPLIES, MAX_MESSAGE,
};
