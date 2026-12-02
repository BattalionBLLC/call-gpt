require('colors');
const OpenAI = require('openai');

// Where briefs land: Todoist "Team Desk" project, "Morgan (call briefs)" section.
const TODOIST_URL = 'https://api.todoist.com/api/v1/tasks';
const PROJECT_ID = process.env.TODOIST_PROJECT_ID || '6j644GPXXMc89PgW';
const SECTION_ID = process.env.TODOIST_SECTION_ID || '6j695RhhG3rWGG74';

// Calls forwarded by Google Voice show its own number, not the caller's.
const FORWARDERS = (process.env.FORWARDER_NUMBERS || '+19314228825').split(',').map((n) => n.trim());

// Who on the team picks up each kind of call.
const ROUTES = {
  sales: { label: 'eSales-Rob', who: 'Rob (sales)' },
  billing: { label: 'eCFO-Cash', who: 'eCFO (invoices/payments)' },
  admin: { label: 'Eva', who: 'Eva (admin)' },
  martie: { label: 'needs-martie', who: 'Martie' },
  spam: { label: null, who: 'nobody (sales/spam call)' },
};

function callerFromSession(sessionId) {
  const parts = String(sessionId || '').split('_');
  const last = parts[parts.length - 1];
  return /^\+?\d{7,15}$/.test(last) ? last : 'unknown';
}

function transcriptText(context) {
  return context
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => `${m.role === 'user' ? 'Caller' : 'Morgan'}: ${String(m.content || '').replace(/•/g, '').trim()}`)
    .join('\n');
}

async function summarize(transcript) {
  const openai = new OpenAI();
  const res = await openai.chat.completions.create({
    model: process.env.OPENAI_MODEL || 'gpt-4.1-mini',
    temperature: 0,
    response_format: { type: 'json_object' },
    messages: [
      {
        role: 'system',
        content: `Summarize this phone call to Battalion Logistics (import, export, shipping, procurement) for the team.
Return JSON with keys:
caller_name, company, callback_number, email (use "" when not given),
reason (one sentence), details (product, quantity/volume, origin, destination, urgency, anything else useful; short bullet lines joined with \\n),
next_step (what the team should do, one sentence),
route: one of "sales" (new business, quotes, shipments), "billing" (invoices, payments), "admin" (carriers, vendors, general questions), "martie" (personal or needs the owner), "spam" (sales pitch, robocall, wrong number),
urgent: true or false.`,
      },
      { role: 'user', content: transcript },
    ],
  });
  return JSON.parse(res.choices[0].message.content);
}

async function sendCallBrief(sessionId, context) {
  const caller = callerFromSession(sessionId);
  const transcript = transcriptText(context);
  if (!context.some((m) => m.role === 'user' && String(m.content || '').trim())) {
    return; // Caller never said anything: no brief.
  }

  let s;
  try {
    s = await summarize(transcript);
  } catch (err) {
    console.error('Call brief summary failed, sending transcript only:', err.message);
    s = { reason: 'Summary unavailable, see transcript', route: 'admin', urgent: false };
  }

  const route = ROUTES[s.route] || ROUTES.admin;
  const who = s.caller_name || caller;
  const content = `Morgan: Call from ${who}${s.company ? ` (${s.company})` : ''}: ${s.reason || 'see brief'}`;
  const description = [
    `**For:** ${route.who}`,
    FORWARDERS.includes(caller)
      ? `**Caller ID:** ${caller} (Google Voice forward: the real caller's number isn't shown, use the callback number)`
      : `**Caller ID:** ${caller}`,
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
    return;
  }

  const body = {
    content,
    description,
    project_id: PROJECT_ID,
    section_id: SECTION_ID,
    labels: ['calls', ...(route.label ? [route.label] : [])],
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
}

module.exports = { sendCallBrief, callerFromSession, transcriptText };
