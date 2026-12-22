/*
 * Morgan website chat bubble for Battalion Logistics.
 *
 * Add to a site with one line (WPCode snippet, footer):
 *   <script src="https://call-gpt-8b97.onrender.com/chat/widget.js" defer></script>
 *
 * Optional settings on that tag:
 *   data-color="#1d3557"        bubble and header color
 *   data-phone="(931) 422-8825" shown if the chat can't connect
 *   data-email="info@battalionlogistics.com"
 *   data-privacy="/privacy-policy/"
 *
 * The bubble sits 88px from the right so it doesn't cover the theme's
 * back-to-top arrow (45px wide, 30px from the right edge).
 *
 * Everything lives inside a Shadow DOM, so the site's styles can't change
 * the bubble and the bubble's styles can't change the site.
 */
(function () {
  'use strict';
  if (window.__morganChatLoaded) return;
  window.__morganChatLoaded = true;

  var script = document.currentScript || (function () {
    var s = document.querySelectorAll('script[src*="/chat/widget.js"]');
    return s[s.length - 1];
  })();
  var BASE = script ? new URL(script.src, location.href).origin : '';
  var cfg = {
    color: (script && script.getAttribute('data-color')) || '#1d3557',
    phone: (script && script.getAttribute('data-phone')) || '(931) 422-8825',
    email: (script && script.getAttribute('data-email')) || 'info@battalionlogistics.com',
    privacy: (script && script.getAttribute('data-privacy')) || '/privacy-policy/',
  };
  var GREETING = "Hi, I'm Morgan, Battalion Logistics' AI Agent. What can I help you source today?";
  var SLOW_MS = 10000; // show phone and email if no answer by then
  var GIVE_UP_MS = 45000;
  var KEY = 'bl-morgan-chat';

  // ---- saved state (per browser tab; survives moving between pages) ----
  function load() {
    try { return JSON.parse(sessionStorage.getItem(KEY)) || null; } catch (e) { return null; }
  }
  function save() {
    try { sessionStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* private mode */ }
  }
  function newId() {
    var a = new Uint8Array(16);
    (window.crypto || window.msCrypto).getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }
  var state = load() || { id: newId(), msgs: [], open: false };
  if (!/^[a-f0-9]{32}$/.test(state.id)) state.id = newId();
  var chatOff = false;
  var busy = false;

  // Wake the server early so the first reply is quick.
  try {
    fetch(BASE + '/health', { mode: 'cors', cache: 'no-store' })
      .then(function (r) { return r.text(); })
      .then(function (t) { if (/chat-off/.test(t)) chatOff = true; })
      .catch(function () {});
  } catch (e) { /* old browser */ }

  // ---- build ----
  var host = document.createElement('div');
  host.id = 'bl-morgan-chat';
  host.setAttribute('style', 'all:initial;position:fixed;right:0;bottom:0;z-index:2147483000;');
  var root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;

  var css = [
    ':host{all:initial}',
    '*{box-sizing:border-box;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;}',
    '.btn{position:fixed;right:88px;bottom:20px;width:56px;height:56px;border-radius:50%;border:0;cursor:pointer;',
    'background:var(--c);color:#fff;box-shadow:0 4px 14px rgba(0,0,0,.25);display:flex;align-items:center;justify-content:center;padding:0;transition:transform .15s}',
    '.btn:hover{transform:scale(1.06)}',
    '.btn:focus-visible,.x:focus-visible,.send:focus-visible{outline:3px solid #7fb3ff;outline-offset:2px}',
    '.btn svg{width:26px;height:26px;fill:currentColor}',
    '.panel{position:fixed;right:20px;bottom:88px;width:360px;max-width:calc(100vw - 24px);height:520px;max-height:calc(100vh - 110px);',
    'background:#fff;color:#1a1a1a;border-radius:14px;box-shadow:0 10px 40px rgba(0,0,0,.25);display:none;flex-direction:column;overflow:hidden;font-size:15px;line-height:1.4}',
    '.panel.open{display:flex}',
    '.head{background:var(--c);color:#fff;padding:12px 14px;display:flex;align-items:center;gap:10px}',
    '.head b{display:block;font-size:15px}.head small{opacity:.85;font-size:12px}',
    '.x{margin-left:auto;background:transparent;border:0;color:#fff;font-size:24px;line-height:1;cursor:pointer;padding:4px 8px;border-radius:6px}',
    '.log{flex:1;overflow-y:auto;padding:14px;background:#f5f6f8;display:flex;flex-direction:column;gap:8px}',
    '.m{max-width:85%;padding:9px 12px;border-radius:14px;white-space:pre-wrap;word-wrap:break-word;overflow-wrap:anywhere}',
    '.m.bot{background:#fff;border:1px solid #e3e5e8;align-self:flex-start;border-bottom-left-radius:4px}',
    '.m.me{background:var(--c);color:#fff;align-self:flex-end;border-bottom-right-radius:4px}',
    '.m.note{background:#fff7e0;border:1px solid #f0dca0;align-self:stretch;max-width:100%;font-size:14px}',
    '.m.note a{color:#1a1a1a;font-weight:600}',
    '.dots{align-self:flex-start;padding:10px 14px;background:#fff;border:1px solid #e3e5e8;border-radius:14px;display:none}',
    '.dots.on{display:block}.dots span{display:inline-block;width:6px;height:6px;margin:0 2px;border-radius:50%;background:#999;animation:b 1s infinite}',
    '.dots span:nth-child(2){animation-delay:.15s}.dots span:nth-child(3){animation-delay:.3s}',
    '@keyframes b{0%,80%,100%{opacity:.3}40%{opacity:1}}',
    '@media (prefers-reduced-motion:reduce){.dots span{animation:none}.btn{transition:none}}',
    'form{display:flex;gap:8px;padding:10px;border-top:1px solid #e3e5e8;background:#fff}',
    'textarea{flex:1;resize:none;border:1px solid #cfd3d8;border-radius:10px;padding:9px 10px;font-size:16px;height:42px;max-height:110px;color:#1a1a1a;background:#fff}',
    'textarea:focus{outline:2px solid var(--c);outline-offset:0;border-color:transparent}',
    '.send{border:0;border-radius:10px;background:var(--c);color:#fff;padding:0 14px;font-size:15px;cursor:pointer}',
    '.send:disabled{opacity:.5;cursor:default}',
    '.foot{font-size:11px;color:#666;padding:0 12px 8px;background:#fff}',
    '.foot a{color:#666}',
    '@media (max-width:480px){.panel{right:12px;bottom:80px;height:calc(100vh - 100px)}.btn{right:84px;bottom:14px}}',
  ].join('');

  root.innerHTML =
    '<style>' + css + '</style>' +
    '<div class="panel" role="dialog" aria-label="Chat with Morgan, Battalion Logistics AI assistant">' +
      '<div class="head"><div><b>Morgan</b><small>Battalion Logistics AI assistant</small></div>' +
      '<button class="x" type="button" aria-label="Close chat">&times;</button></div>' +
      '<div class="log" aria-live="polite"></div>' +
      '<form><textarea rows="1" maxlength="1000" placeholder="Type your message" aria-label="Your message"></textarea>' +
      '<button class="send" type="submit">Send</button></form>' +
      '<div class="foot">AI assistant. Please don’t share payment details. <a target="_blank" rel="noopener">Privacy</a></div>' +
    '</div>' +
    '<button class="btn" type="button" aria-label="Chat with us" aria-expanded="false">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H8l-4 4V6a2 2 0 0 1 2-2z"/></svg>' +
    '</button>';

  var $ = function (s) { return root.querySelector(s); };
  var panel = $('.panel'), log = $('.log'), form = $('form'), input = $('textarea'),
    send = $('.send'), btn = $('.btn'), close = $('.x');
  root.querySelector('.panel').style.setProperty('--c', cfg.color);
  btn.style.setProperty('--c', cfg.color);
  $('.foot a').href = cfg.privacy;

  var dots = document.createElement('div');
  dots.className = 'dots';
  dots.innerHTML = '<span></span><span></span><span></span>';

  function bubble(kind, text) {
    var d = document.createElement('div');
    d.className = 'm ' + kind;
    d.textContent = text;
    log.insertBefore(d, dots);
    log.scrollTop = log.scrollHeight;
    return d;
  }

  // Phone and email, for when the chat can't connect.
  function contactNote(lead) {
    var d = document.createElement('div');
    d.className = 'm note';
    var digits = cfg.phone.replace(/[^\d+]/g, '');
    d.appendChild(document.createTextNode(lead + ' You can also call '));
    var tel = document.createElement('a'); tel.href = 'tel:' + digits; tel.textContent = cfg.phone;
    d.appendChild(tel);
    d.appendChild(document.createTextNode(' or email '));
    var em = document.createElement('a'); em.href = 'mailto:' + cfg.email; em.textContent = cfg.email;
    d.appendChild(em);
    d.appendChild(document.createTextNode('.'));
    log.insertBefore(d, dots);
    log.scrollTop = log.scrollHeight;
  }

  function render() {
    log.innerHTML = '';
    log.appendChild(dots);
    bubble('bot', GREETING);
    state.msgs.forEach(function (m) { bubble(m.me ? 'me' : 'bot', m.t); });
  }

  function setOpen(open) {
    state.open = open;
    save();
    panel.classList.toggle('open', open);
    btn.setAttribute('aria-expanded', String(open));
    btn.setAttribute('aria-label', open ? 'Close chat' : 'Chat with us');
    if (open) { log.scrollTop = log.scrollHeight; setTimeout(function () { input.focus(); }, 50); }
  }

  function sendMessage(text) {
    if (busy) return;
    busy = true; send.disabled = true;
    state.msgs.push({ me: 1, t: text });
    if (state.msgs.length > 80) state.msgs = state.msgs.slice(-80);
    save();
    bubble('me', text);
    dots.classList.add('on');
    log.scrollTop = log.scrollHeight;

    if (chatOff) {
      done();
      contactNote('Our chat is offline right now.');
      return;
    }

    var slowShown = false;
    var slow = setTimeout(function () {
      slowShown = true;
      contactNote('Still connecting, one moment.');
    }, SLOW_MS);
    var ctrl = window.AbortController ? new AbortController() : null;
    var giveUp = setTimeout(function () { if (ctrl) ctrl.abort(); }, GIVE_UP_MS);

    function done() {
      busy = false; send.disabled = false;
      dots.classList.remove('on');
    }

    fetch(BASE + '/chat', {
      method: 'POST',
      mode: 'cors',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat: state.id, message: text, page: location.pathname }),
      signal: ctrl ? ctrl.signal : undefined,
    })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { j.ok = r.ok; return j; }); })
      .then(function (j) {
        clearTimeout(slow); clearTimeout(giveUp); done();
        if (j.ok && j.reply) {
          state.msgs.push({ t: j.reply });
          save();
          bubble('bot', j.reply);
        } else {
          if (j.error === 'off') chatOff = true;
          if (!slowShown) contactNote('Sorry, I couldn’t connect just now.');
        }
      })
      .catch(function () {
        clearTimeout(slow); clearTimeout(giveUp); done();
        contactNote('Sorry, I couldn’t connect just now.');
      });
  }

  btn.addEventListener('click', function () { setOpen(!state.open); });
  close.addEventListener('click', function () { setOpen(false); btn.focus(); });
  root.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && state.open) { setOpen(false); btn.focus(); }
  });
  input.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event('submit', { cancelable: true })); }
  });
  input.addEventListener('input', function () {
    input.style.height = '42px';
    input.style.height = Math.min(input.scrollHeight + 2, 110) + 'px';
  });
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var text = input.value.trim();
    if (!text || busy) return;
    input.value = '';
    input.style.height = '42px';
    sendMessage(text.slice(0, 1000));
  });

  render();
  function mount() {
    document.body.appendChild(host);
    if (state.open) setOpen(true);
  }
  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);
})();
