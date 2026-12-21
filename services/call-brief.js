require('colors');
const OpenAI = require('openai');

// Where briefs land: Todoist "Team Desk" project, "Morgan (call briefs)" section.
const TODOIST_URL = 'https://api.todoist.com/api/v1/tasks';
const PROJECT_ID = process.env.TODOIST_PROJECT_ID || '6j644GPXXMc89PgW';
const SECTION_ID = process.env.TODOIST_SECTION_ID || '6j695RhhG3rWGG74';

// Who on the team picks up each kind of call.
const ROUTES = {
  sales: { label: 'eSales-Rob', who: 'Rob (sales)' },
  billing: { label: 'eCFO-Cash', who: 'eCFO (invoices/payments)' },
  admin: { label: 'Eva', who: 'Eva (admin)' },
  martie: { label: 'needs-martie', who: 'Martie' },
  spam: { label: null, who: 'nobody (sales/spam call)' },
};

function callerFromSession(sessionId) {
  if (/^fb_/.test(String(sessionId || ''))) return 'Facebook visitor'; // the id is not a phone number
  if (/^tg_/.test(String(sessionId || ''))) return 'Telegram visitor';
  const parts = String(sessionId || '').split('_');
  const last = parts[parts.length - 1];
  return /^\+?\d{7,15}$/.test(last) ? last : 'unknown';
}

// Session ids: "<CallSid>_<number>" for calls, "sms_<number>" / "wa_<number>" for texts,
// "fb_<person id>" for the Facebook Page, "tg_<person id>" for Telegram.
const CHANNELS = {
  voice: { noun: 'Call', label: 'calls', speaker: 'Caller' },
  outbound: { noun: 'Call to', label: 'calls', speaker: 'Contact' },
  sms: { noun: 'Text', label: 'sms', speaker: 'Sender' },
  whatsapp: { noun: 'WhatsApp', label: 'whatsapp', speaker: 'Sender' },
  facebook: { noun: 'Facebook chat', label: 'facebook', speaker: 'Visitor' },
  telegram: { noun: 'Telegram chat', label: 'telegram', speaker: 'Visitor' },
};
function channelFromSession(sessionId) {
  const s = String(sessionId || '');
  if (s.startsWith('wa_')) return 'whatsapp';
  if (s.startsWith('sms_')) return 'sms';
  if (s.startsWith('fb_')) return 'facebook';
  if (s.startsWith('tg_')) return 'telegram';
  if (s.startsWith('out_')) return 'outbound';
  return 'voice';
}

function transcriptText(context, speaker = 'Caller') {
  return context
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => `${m.role === 'user' ? speaker : 'Morgan'}: ${String(m.content || '').replace(/•/g, '').replace(/\[\s*END[_ ]CALL\s*\]/gi, '').trim()}`)
    .join('\n');
}

async function summarize(transcript, kind = 'phone call') {
  const openai = new OpenAI();
  const res = await openai.chat.completions.create({
    model: process.env.OPENAI_MODEL || 'gpt-4.1-mini',
    temperature: 0,
    response_format: { type: 'json_object' },
    messages: [
      {
        role: 'system',
        content: `Summarize this ${kind} to Battalion Logistics (import, export, shipping, procurement) for the team.
Return JSON with keys:
caller_name, company, callback_number, email (use "" when not given),
reason (one sentence), details (product, quantity/volume, origin, destination, urgency, anything else useful; short bullet lines joined with \\n),
next_step (what the team should do, one sentence),
route: one of "sales" (new business, quotes, shipments), "billing" (invoices, payments), "admin" (carriers, vendors, general questions), "martie" (personal or needs the owner), "spam" (sales pitch, robocall, wrong number),
urgent: true or false,
do_not_call: true only if the caller asked not to be called again.`,
      },
      { role: 'user', content: transcript },
    ],
  });
  return JSON.parse(res.choices[0].message.content);
}

// How the team can answer a Telegram visitor: their public link, when they have
// one. It is in the line the app puts in front of their first message.
function telegramContact(context) {
  const first = context.find((m) => m.role === 'user');
  const m = String((first && first.content) || '').match(/^\[Telegram message from [^\]\n]*, t\.me\/(\w+)\]/);
  return m ? `[@${m[1]} on Telegram](https://t.me/${m[1]})` : 'use the phone or email they gave (no public Telegram name)';
}

async function sendCallBrief(sessionId, context, { name } = {}) {
  const caller = callerFromSession(sessionId);
  const channel = CHANNELS[channelFromSession(sessionId)];
  const transcript = transcriptText(context, channel.speaker);
  if (!context.some((m) => m.role === 'user' && String(m.content || '').trim())) {
    return; // Caller never said anything: no brief.
  }

  let s;
  try {
    const kind = channel === CHANNELS.voice ? 'phone call'
      : channel === CHANNELS.outbound ? 'phone call that Morgan placed (the "caller" fields describe the person Morgan called)'
        : `${channel.noun} conversation`;
    s = await summarize(transcript, kind);
  } catch (err) {
    console.error('Call brief summary failed, sending transcript only:', err.message);
    s = { reason: 'Summary unavailable, see transcript', route: 'admin', urgent: false };
  }

  const route = ROUTES[s.route] || ROUTES.admin;
  // On calls Morgan placed, name the person she called (the summary can mix them up).
  const who = (channel === CHANNELS.outbound && name) || s.caller_name || caller;
  const dnc = s.do_not_call ? 'DO NOT CALL AGAIN: ' : '';
  const content = `Morgan: ${dnc}${channel === CHANNELS.outbound ? `Call to ${who}` : `${channel.noun} from ${who}`}${s.company ? ` (${s.company})` : ''}: ${s.reason || 'see brief'}`;
  const description = [
    `**For:** ${route.who}`,
    channel === CHANNELS.telegram ? `**Reply to:** ${telegramContact(context)}`
      : channel === CHANNELS.facebook ? '**Reply in:** [Page inbox](https://business.facebook.com/latest/inbox/messenger)' : `**${channel === CHANNELS.voice ? 'Caller ID' : channel === CHANNELS.outbound ? 'Number called' : `${channel.noun} number`}:** ${caller}`,
    s.do_not_call ? '**They asked not to be called again.**' : null,
    s.callback_number ? `**Callback:** ${s.callback_number}` : null,
    s.email ? `**Email:** ${s.email}` : null,
    s.details ? `**Details:**\n${s.details}` : null,
    s.next_step ? `**Next step:** ${s.next_step}` : null,
    `**Time:** ${new Date().toLocaleString('en-US', { timeZone: 'America/New_York' })} ET`,
    '',
    '---',
    '**Transcript**',
    transcript,
  ].filter((l) => l !== null).join('\n');

  const token = process.env.TODOIST_API_TOKEN;
  if (!token) {
    console.log('TODOIST_API_TOKEN not set; call brief only logged:'.yellow);
    console.log(content + '\n' + description);
    return { summary: s };
  }

  const body = {
    content,
    description,
    project_id: PROJECT_ID,
    section_id: SECTION_ID,
    labels: [channel.label, ...(channel === CHANNELS.outbound ? ['outbound'] : []), ...(s.do_not_call ? ['do-not-call'] : []), ...(route.label ? [route.label] : [])],
    priority: s.urgent ? 4 : 2,
    due_string: 'today',
  };

  const res = await fetch(TODOIST_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`Todoist ${res.status}: ${await res.text()}`);
  }
  console.log(`📝 Call brief sent to Todoist for ${caller}`.cyan);
  const task = await res.json().catch(() => ({}));
  return { summary: s, url: task.url || (task.id ? `https://app.todoist.com/app/task/${task.id}` : '') };
}

module.exports = { sendCallBrief, callerFromSession, channelFromSession, transcriptText, telegramContact };
