// Text messages (SMS) and WhatsApp messages to the Twilio number.
// Point the number's "A message comes in" webhook, and the WhatsApp
// sender's incoming-message webhook, at POST /message.
const MessagingResponse = require('twilio').twiml.MessagingResponse;
const { stripEndToken } = require('./instructions');

// Carrier keywords. Twilio handles opt-outs itself; Morgan stays quiet.
const OPT_OUT = /^\s*(stop|stopall|unsubscribe|cancel|end|quit|start|unstop|yes|help|info)\s*$/i;

// Work out who wrote, on which channel, and what they sent.
function parseInbound(body = {}) {
  const rawFrom = String(body.From || '');
  const channel = /^whatsapp:/i.test(rawFrom) ? 'whatsapp' : 'sms';
  const from = rawFrom.replace(/^whatsapp:/i, '').replace(/[^\d+]/g, '');
  const text = String(body.Body || '').trim();

  const files = [];
  const count = Number(body.NumMedia) || 0;
  for (let i = 0; i < count; i++) {
    const url = body[`MediaUrl${i}`];
    if (url) files.push(`${url}${body[`MediaContentType${i}`] ? ` (${body[`MediaContentType${i}`]})` : ''}`);
  }

  const parts = [];
  if (text) parts.push(text);
  if (body.Latitude && body.Longitude) parts.push(`[Shared a location: ${body.Latitude}, ${body.Longitude}${body.Address ? `, ${body.Address}` : ''}]`);
  files.forEach((f) => parts.push(`[Sent a file: ${f}]`));

  return {
    channel,
    from,
    name: String(body.ProfileName || '').trim(), // WhatsApp display name
    input: parts.join('\n'),
    optOut: !files.length && OPT_OUT.test(text),
    sessionId: `${channel === 'whatsapp' ? 'wa' : 'sms'}_${from || 'unknown'}`,
  };
}

// Plain text for SMS / WhatsApp.
function cleanReply(text) {
  return stripEndToken(text).replace(/•/g, ' ').replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim();
}

function twimlReply(text) {
  const twiml = new MessagingResponse();
  if (text) twiml.message(text);
  return twiml.toString();
}

module.exports = { parseInbound, cleanReply, twimlReply };
