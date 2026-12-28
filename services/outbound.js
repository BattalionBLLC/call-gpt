// Calls Morgan places for the team.
//
// How to ask: add a task to the Todoist "Team Desk" section
// "Morgan (calls to make)" (OUTBOUND_SECTION_ID; "off" turns this off).
// Any title works, e.g. "Call Martie at 754-281-1459", or "Check in" with
// "Call Martie at 754-281-1459" in the description. The description says
// what the call is about.
// When: the task's due date and time. A time written in the task ("at 10am
// tomorrow") becomes the due time. No time at all: right away.
// Every task the app skips or cannot call gets a "Morgan:" comment saying why.
// After the call it comments the result and completes the task (a repeating
// task moves on to its next date). The call brief also lands in
// "Morgan (call briefs)" like any other call.
//
// Needs on Render: TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN.
require('colors');
const fs = require('fs');
const path = require('path');
const OpenAI = require('openai');
const { whenToCall, formatTime } = require('./call-schedule');

const TODOIST = 'https://api.todoist.com/api/v1';
const SECTION_ID = process.env.OUTBOUND_SECTION_ID || '6jF7H9mq34XFQVX4';
const ENABLED = SECTION_ID !== 'off';
const FROM_NUMBER = process.env.TWILIO_FROM_NUMBER || '+17543333285';
// The number people are asked to call back on (the company's main number).
const CALLBACK_NUMBER = process.env.OUTBOUND_CALLBACK_NUMBER || '+19314228825';
const POLL_MS = Number(process.env.OUTBOUND_POLL_MS) || 60 * 1000;
const MAX_PER_HOUR = Number(process.env.OUTBOUND_MAX_PER_HOUR) || 10;
// Calls are only placed in this window, Eastern time (start hour, end hour).
const [START_HOUR, END_HOUR] = String(process.env.OUTBOUND_HOURS || '9-20').split('-').map(Number);
const JOBS_DIR = path.join(__dirname, '..', 'transcripts');

// Labels the app puts on a request so it is never dialed twice.
const DONE_LABELS = ['calling', 'call-failed', 'no-answer'];

// ---------- Reading a request ----------

// US / Canada numbers only, never premium-rate lines.
function parsePhone(text) {
  const m = String(text || '').match(/(?:\+?1[\s.-]?)?\(?([2-9]\d{2})\)?[\s.-]?([2-9]\d{2})[\s.-]?(\d{4})\b/);
  if (!m) return null;
  if (['900', '976'].includes(m[1]) || m[2] === '976') return null;
  return `+1${m[1]}${m[2]}${m[3]}`;
}

function parseCallRequest(task = {}) {
  const title = String(task.content || '').trim();
  const description = String(task.description || '').trim();
  const to = parsePhone(title) || parsePhone(description);
  const nameMatch = title.match(/^\s*(?:morgan[:,]?\s*)?(?:please\s+)?call\s+(.+?)\s+(?:at|on)\s+[+(\d]/i)
    // A plain title ("Check in") with "call Jane at 305-..." in the description.
    || description.match(/\b[Cc]all\s+([A-Z][\w'.-]*(?:\s+[A-Z][\w'.-]*){0,2})\s+(?:at|on)\s+[+(\d]/);
  const name = nameMatch ? nameMatch[1].trim() : '';
  const callTitle = /^\s*(?:morgan[:,]?\s*)?(?:please\s+)?call\b/i.test(title);
  // Purpose: the description (with a plain title in front), else whatever
  // follows the number in the title ("... about X").
  let purpose = callTitle || !title ? description : [title, description].filter(Boolean).join('\n');
  if (!purpose) {
    const after = title.replace(/^.*?\d{4}\b/, '').replace(/^[\s,.:-]*(?:about|re|to)?\s*/i, '').trim();
    purpose = after;
  }
  // An "Opening:" line sets Morgan's first words exactly (e.g. for someone
  // who already knows her: Opening: "Hi Martie, it's Morgan.").
  const om = purpose.match(/^\s*opening\s*:\s*["“]?(.+?)["”]?\s*$/im);
  const opening = om ? om[1].trim() : '';
  if (om) purpose = purpose.replace(om[0], '').trim();
  // A "Time zone:" line (e.g. Africa/Accra) when the person is away from
  // Eastern time: calling hours then follow their local time.
  const tm = purpose.match(/^\s*time\s?zone\s*:\s*([A-Za-z_]+(?:\/[A-Za-z_+-]+)+)\s*$/im);
  const timeZone = tm && validZone(tm[1]) ? tm[1] : '';
  if (tm) purpose = purpose.replace(tm[0], '').trim();
  return { to, name, purpose, opening, timeZone };
}

function validZone(tz) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch (_) {
    return false;
  }
}

function localHour(date = new Date(), tz = 'America/New_York') {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).format(date));
}

// Calling hours, in the called person's time zone (Eastern unless the task says otherwise).
function inCallingWindow(date = new Date(), tz = 'America/New_York') {
  const h = localHour(date, tz);
  return h >= START_HOUR && h < END_HOUR;
}

function spokenNumber(e164) {
  const d = String(e164).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  return `${d.slice(0, 3).split('').join(' ')}, ${d.slice(3, 6).split('').join(' ')}, ${d.slice(6).split('').join(' ')}`;
}

// ---------- What Morgan says ----------

function outboundRules(job) {
  return `

## This is a call you placed (always applies)
You, Morgan, called this person for Battalion Logistics. They did not call you. The instructions above were written for people who call in: use their facts, tone and limits, but follow the purpose below instead of the usual intake.
- You already introduced yourself and said why you are calling. If asked, say plainly that you are an AI assistant.
- Stay on the purpose. Keep the call short and polite. Ask one question at a time.
- If they are busy, ask when is a better time, thank them and end the call.
- If they ask not to be called again, apologize, say you will make sure they are not called again, and end the call.
- Never pressure anyone. Never promise prices, dates or times: say the team will follow up.
- You placed this call, so never say "thank you for calling". Thank them for their time instead.
- When you are done, say goodbye and end that reply with [END_CALL].

Person you are calling: ${job.name || 'unknown'} (${job.to})
Purpose, from the Battalion Logistics team: ${job.purpose || 'a follow-up from Battalion Logistics'}`;
}

function fallbackLines(job) {
  const about = String(job.purpose || 'a follow-up').split(/[.\n]/)[0].trim().slice(0, 120);
  return {
    opening: `Hi${job.name ? ` ${job.name}` : ''}, this is Morgan, an AI assistant with Battalion Logistics. I'm calling about ${about}. Is now an okay time?`,
    voicemail: `Hi${job.name ? ` ${job.name}` : ''}, this is Morgan, an AI assistant with Battalion Logistics, calling about ${about}. Please call us back at ${spokenNumber(CALLBACK_NUMBER)}. Thank you.`,
  };
}

// Write the first line and the voicemail before dialing, so there is no
// pause when the person picks up.
async function planLines(job) {
  try {
    const openai = new OpenAI();
    const res = await openai.chat.completions.create({
      model: process.env.OPENAI_MODEL || 'gpt-4.1-mini',
      temperature: 0.3,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content: `You write the first lines of a phone call that Morgan, Battalion Logistics' AI assistant, is placing. Return JSON {"opening": "...", "voicemail": "..."}.
opening: one or two short spoken sentences. Greet the person${job.name ? ' by first name' : ''}, say you are Morgan, an AI assistant with Battalion Logistics, say why you are calling in a few words, and ask if now is an okay time.
voicemail: under 30 words. Who you are (Morgan, an AI assistant with Battalion Logistics), why you called, and ask them to call back at ${spokenNumber(CALLBACK_NUMBER)}.
Plain spoken words only, no symbols, no promises of prices or times.`,
        },
        { role: 'user', content: `Calling: ${job.name || 'unknown'}\nPurpose: ${job.purpose || 'follow-up'}` },
      ],
    });
    const lines = JSON.parse(res.choices[0].message.content);
    const fb = fallbackLines(job);
    return { opening: job.opening || lines.opening || fb.opening, voicemail: lines.voicemail || fb.voicemail };
  } catch (err) {
    console.error('Could not write call opening, using the default:', err.message);
    const fb = fallbackLines(job);
    return { ...fb, opening: job.opening || fb.opening };
  }
}

// ---------- Jobs (one per placed call) ----------

const jobs = new Map(); // CallSid -> job

function jobFile(callSid) {
  return path.join(JOBS_DIR, `outbound-${String(callSid).replace(/[^\w]/g, '')}.json`);
}

function saveJob(job) {
  jobs.set(job.callSid, job);
  try {
    fs.mkdirSync(JOBS_DIR, { recursive: true });
    fs.writeFileSync(jobFile(job.callSid), JSON.stringify(job, null, 2));
  } catch (err) {
    console.error('Could not save outbound job:', err.message);
  }
}

function getJob(callSid) {
  if (!callSid) return null;
  if (jobs.has(callSid)) return jobs.get(callSid);
  try {
    const job = JSON.parse(fs.readFileSync(jobFile(callSid), 'utf8'));
    jobs.set(callSid, job);
    return job;
  } catch (_) {
    return null;
  }
}

// ---------- Todoist ----------

async function todoist(method, url, body) {
  const token = process.env.TODOIST_API_TOKEN;
  if (!token) throw new Error('TODOIST_API_TOKEN not set');
  const res = await fetch(`${TODOIST}${url}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`Todoist ${res.status}: ${await res.text()}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function comment(taskId, content) {
  if (!taskId) return;
  try {
    await todoist('POST', '/comments', { task_id: taskId, content });
  } catch (err) {
    console.error('Could not comment on call request:', err.message);
  }
}

async function addLabel(task, label) {
  try {
    const labels = [...new Set([...(task.labels || []), label])];
    task.labels = labels;
    await todoist('POST', `/tasks/${task.id}`, { labels });
  } catch (err) {
    console.error('Could not label call request:', err.message);
  }
}

async function closeTask(taskId) {
  try {
    await todoist('POST', `/tasks/${taskId}/close`);
  } catch (err) {
    console.error('Could not complete call request:', err.message);
  }
}

// ---------- Placing calls ----------

const placedAt = []; // times of recent calls, for the hourly limit
const inFlight = new Set(); // task ids being dialed right now

function publicUrl() {
  return (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/$/, '');
}

function twilioClient() {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const secret = process.env.TWILIO_AUTH_TOKEN;
  if (!sid || !secret) throw new Error('TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN are not set on Render');
  return require('twilio')(sid, secret);
}

async function placeCall(task, req, recurring = false) {
  const base = publicUrl();
  if (!base) throw new Error('PUBLIC_URL is not set');
  const client = twilioClient();

  const job = { taskId: task.id, recurring, labels: task.labels || [], to: req.to, name: req.name, purpose: req.purpose, ...(await planLines(req)) };
  const call = await client.calls.create({
    to: req.to,
    from: FROM_NUMBER,
    url: `${base}/voice/outbound`,
    method: 'POST',
    machineDetection: 'DetectMessageEnd',
    statusCallback: `${base}/voice/outbound/status`,
    statusCallbackMethod: 'POST',
    statusCallbackEvent: ['completed'],
    timeout: 25,
  });
  job.callSid = call.sid;
  job.placedAt = new Date().toISOString();
  saveJob(job);
  placedAt.push(Date.now());
  await addLabel(task, 'calling');
  await comment(task.id, `Morgan: Calling ${req.name || req.to} now.`);
  console.log(`📲 Outbound call ${call.sid} to ${req.to} for task ${task.id}`.cyan);
}

// Say something on a task once (per app run) rather than every minute.
const notes = new Map(); // taskId -> note text last left
async function noteOnce(task, text) {
  if (notes.get(task.id) === text) return;
  notes.set(task.id, text);
  await comment(task.id, text);
}

async function setDue(task, at) {
  await todoist('POST', `/tasks/${task.id}`, { due_datetime: at.toISOString() });
}

function hasLiveJob(taskId) {
  return [...jobs.values()].some((j) => j.taskId === taskId && !j.done);
}

// Work out what to do with one request right now. Exported for tests.
async function handleTask(task, now = new Date()) {
  const labels = task.labels || [];
  if (labels.includes('calling')) {
    if (!hasLiveJob(task.id)) {
      await noteOnce(task, 'Morgan: This task has the "calling" label, so I am skipping it. Remove that label if you want me to make this call.');
    }
    return 'held';
  }
  if (labels.some((l) => DONE_LABELS.includes(l))) return 'held'; // already explained on the task

  const req = parseCallRequest(task);
  if (!req.to) {
    await addLabel(task, 'call-failed');
    await comment(task.id, 'Morgan: I could not find a U.S. or Canada phone number in this task, so I did not call. Add the number to the title or description, e.g. "Call Jane at 305-555-0100", then remove the call-failed label.');
    return 'no-number';
  }

  const when = whenToCall(task, now);
  if (when.action === 'wait') return 'waiting';
  if (when.action === 'skip') {
    await addLabel(task, 'call-failed');
    await comment(task.id, `Morgan: I did not call. ${when.reason}. Set a new due date and time, then remove the call-failed label.`);
    return 'skipped';
  }
  if (when.action === 'schedule') {
    try {
      await setDue(task, when.at);
      await comment(task.id, `Morgan: The task says "${when.phrase}", so I set it to call ${formatTime(when.at)}. Change the due date and time if that is wrong.`);
    } catch (err) {
      await noteOnce(task, `Morgan: The task says "${when.phrase}" but I could not set that time (${err.message}). Please set the due date and time yourself.`);
    }
    return 'scheduled';
  }

  // Due now.
  if (!inCallingWindow(now, req.timeZone || undefined)) {
    const where = req.timeZone ? `their time (${req.timeZone})` : 'Eastern';
    await noteOnce(task, `Morgan: I only call between ${START_HOUR > 12 ? START_HOUR - 12 : START_HOUR} ${START_HOUR >= 12 ? 'PM' : 'AM'} and ${END_HOUR > 12 ? END_HOUR - 12 : END_HOUR} ${END_HOUR >= 12 ? 'PM' : 'AM'} ${where}, so this call waits until then.`);
    return 'after-hours';
  }
  if (!process.env.TWILIO_ACCOUNT_SID || !process.env.TWILIO_AUTH_TOKEN) {
    await noteOnce(task, 'Morgan: I cannot place calls yet: the Twilio keys are not set on Render.');
    return 'not-set-up';
  }
  while (placedAt.length && Date.now() - placedAt[0] > 60 * 60 * 1000) placedAt.shift();
  if (placedAt.length >= MAX_PER_HOUR) {
    await noteOnce(task, `Morgan: I have placed ${MAX_PER_HOUR} calls in the last hour, which is my limit, so this one waits a little.`);
    return 'limit';
  }
  inFlight.add(task.id);
  try {
    await placeCall(task, req, when.recurring);
    return 'called';
  } catch (err) {
    console.error('Outbound call failed:', err.message);
    await addLabel(task, 'call-failed');
    await comment(task.id, `Morgan: I could not place this call: ${err.message}. Remove the call-failed label to try again.`);
    return 'failed';
  } finally {
    inFlight.delete(task.id);
  }
}

async function checkQueue() {
  if (!ENABLED || !process.env.TODOIST_API_TOKEN) return;
  const data = await todoist('GET', `/tasks?section_id=${encodeURIComponent(SECTION_ID)}`);
  const tasks = (Array.isArray(data) ? data : data?.results || [])
    .filter((t) => !t.checked && !t.is_deleted && !inFlight.has(t.id));
  for (const task of tasks) {
    try {
      await handleTask(task);
    } catch (err) {
      console.error(`Call request ${task.id} failed:`, err.message);
    }
  }
}

function startPolling() {
  if (!ENABLED) {
    console.log('Outbound calls off (OUTBOUND_SECTION_ID=off).');
    return;
  }
  console.log(`Outbound calls on: checking Todoist every ${POLL_MS / 1000}s.`);
  const tick = () => checkQueue().catch((err) => console.error('Outbound queue check failed:', err.message));
  setTimeout(tick, 5000);
  setInterval(tick, POLL_MS);
}

// ---------- After the call ----------

// Report once per call: comment the result on the request and complete it.
async function finish(callSid, result) {
  const job = getJob(callSid);
  if (!job || job.done) return;
  job.done = true;
  saveJob(job);
  if (job.recurring) return finishRecurring(job, result);
  let text;
  if (result.voicemail) {
    text = `Morgan: No one picked up, so I left a voicemail: "${job.voicemail}"`;
  } else if (result.status && result.status !== 'completed') {
    text = `Morgan: No answer (${result.status.replace('-', ' ')}). I did not leave a message. Remove the no-answer label to try again.`;
    await addLabel({ id: job.taskId, labels: ['calling'] }, 'no-answer');
    await comment(job.taskId, text);
    return;
  } else if (result.brief) {
    const s = result.brief.summary || {};
    text = [`Morgan: Call done. ${s.reason || ''}`.trim(), s.next_step ? `Next step: ${s.next_step}` : null, result.brief.url ? `Brief: ${result.brief.url}` : null]
      .filter(Boolean).join('\n');
  } else if (!job.answered) {
    text = 'Morgan: The call connected to a machine and I could not leave a message. Remove the no-answer label to try again.';
    await addLabel({ id: job.taskId, labels: ['calling'] }, 'no-answer');
    await comment(job.taskId, text);
    return;
  } else {
    text = 'Morgan: They picked up but did not say anything, so I ended the call.';
  }
  await comment(job.taskId, text);
  await closeTask(job.taskId);
}

// A repeating request (e.g. "every weekday at 9am"): report, clear the labels
// so the next one is placed, and complete this one so Todoist moves it on.
async function finishRecurring(job, result) {
  let text;
  if (result.voicemail) text = `Morgan: No one picked up, so I left a voicemail: "${job.voicemail}"`;
  else if (result.status && result.status !== 'completed') text = `Morgan: No answer (${result.status.replace('-', ' ')}). I did not leave a message. I will try again next time.`;
  else if (!job.answered && !result.brief) text = 'Morgan: The call reached a machine and I could not leave a message. I will try again next time.';
  else if (result.brief) {
    const s = result.brief.summary || {};
    text = [`Morgan: Call done. ${s.reason || ''}`.trim(), s.next_step ? `Next step: ${s.next_step}` : null, result.brief.url ? `Brief: ${result.brief.url}` : null].filter(Boolean).join('\n');
  } else text = 'Morgan: They picked up but did not say anything, so I ended the call.';
  await comment(job.taskId, text);
  try {
    await todoist('POST', `/tasks/${job.taskId}`, { labels: (job.labels || []).filter((l) => !DONE_LABELS.includes(l)) });
  } catch (err) {
    console.error('Could not clear labels on repeating call:', err.message);
  }
  await closeTask(job.taskId);
}

module.exports = {
  handleTask, notes,
  parseCallRequest, parsePhone, inCallingWindow, spokenNumber, outboundRules, fallbackLines,
  getJob, saveJob, finish, startPolling, checkQueue,
};
