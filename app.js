/* Hydra — hydration reminders.
 * The app logs water and shows progress. Reminders are booked ahead of time
 * with the free ntfy.sh service, which pushes them to the ntfy phone app,
 * so they arrive even when Hydra is closed.
 */
(() => {
  'use strict';

  const NTFY = 'https://ntfy.sh';
  const STORE_KEY = 'hydra.v1';
  const MAX_AHEAD_MS = 3 * 24 * 60 * 60 * 1000 - 10 * 60 * 1000; // ntfy.sh allows up to 3 days
  const APP_URL = location.origin + location.pathname.replace(/index\.html$/, '');
  const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  const DEFAULTS = {
    start: '10:00',
    end: '16:00',
    interval: 30,
    days: [1, 2, 3, 4, 5],
    goal: 2000,
    sipMl: 80,
    glassMl: 250,
    snoozeMin: 10,
  };

  const MESSAGES = [
    'Time for 3–4 sips of water 💧',
    'Hydration break! Take 3–4 sips.',
    'Your body will thank you. 3–4 sips, please.',
    'Quick pause: grab your water and take 3–4 sips.',
    'Little sips, big difference. Time for 3–4.',
    'Water o’clock! 3–4 sips now.',
    'Stay sharp: 3–4 sips of water.',
    'A sip a day keeps the headache away. Take 3–4 now.',
  ];
  const TITLES = ['Hydra 💧', 'Sip time 💧', 'Water break 💧'];

  // ---------- storage ----------
  function load() {
    let data = null;
    try { data = JSON.parse(localStorage.getItem(STORE_KEY)); } catch (e) { /* ignore */ }
    data = data || {};
    data.settings = Object.assign({}, DEFAULTS, data.settings || {});
    data.logs = data.logs || {};
    data.pausedDate = data.pausedDate || null;
    data.ntfy = data.ntfy || {};
    if (!data.ntfy.topic) data.ntfy.topic = 'hydra-' + randomId(14);
    data.ntfy.booked = data.ntfy.booked || {};
    return data;
  }
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
  }
  function randomId(n) {
    const chars = 'abcdefghijkmnpqrstuvwxyz23456789';
    const buf = new Uint32Array(n);
    crypto.getRandomValues(buf);
    return Array.from(buf, (v) => chars[v % chars.length]).join('');
  }

  let state = load();
  save();
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) { /* ignore */ }

  // ---------- helpers ----------
  const $ = (id) => document.getElementById(id);
  const pad = (n) => String(n).padStart(2, '0');
  const dayKey = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const todayKey = () => dayKey(new Date());
  const toMin = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
  const fmtTime = (d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const fmtMl = (ml) => ml >= 1000 ? (ml / 1000).toLocaleString(undefined, { maximumFractionDigits: 2 }) + ' L' : ml + ' ml';
  const num = (n) => Number(n).toLocaleString();

  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.remove('show'), 2600);
  }

  // All reminder times (as Date objects) between two moments.
  function slotsBetween(from, to, s) {
    const out = [];
    const startMin = toMin(s.start), endMin = toMin(s.end);
    const step = Math.max(5, Number(s.interval) || 30);
    const d = new Date(from); d.setHours(0, 0, 0, 0);
    while (d <= to) {
      const isPausedDay = state.pausedDate === dayKey(d);
      if (s.days.includes(d.getDay()) && !isPausedDay) {
        for (let m = startMin; m <= endMin; m += step) {
          const t = new Date(d); t.setHours(0, m, 0, 0);
          if (t > from && t <= to) out.push(t);
        }
      }
      d.setDate(d.getDate() + 1);
    }
    return out;
  }
  function nextSlot() {
    const now = new Date();
    return slotsBetween(now, new Date(now.getTime() + 8 * 86400000), state.settings)[0] || null;
  }

  // ---------- water log ----------
  function todayLog() { return state.logs[todayKey()] || []; }
  function totalFor(key) { return (state.logs[key] || []).reduce((a, e) => a + e.ml, 0); }

  function addDrink(ml, label, fromReminder) {
    ml = Math.round(Number(ml));
    if (!ml || ml <= 0) return;
    const k = todayKey();
    (state.logs[k] = state.logs[k] || []).push({ t: Date.now(), ml, label, r: !!fromReminder });
    save();
    render();
    const left = state.settings.goal - totalFor(k);
    toast(left > 0 ? `Logged ${ml} ml 💧 ${num(left)} ml to go` : `Logged ${ml} ml 🎉 Goal reached!`);
  }
  function removeDrink(ts) {
    const k = todayKey();
    state.logs[k] = todayLog().filter((e) => e.t !== ts);
    save();
    render();
  }

  // ---------- ntfy (reminder booking) ----------
  function reminderPayload(when, depth, extra) {
    const s = state.settings;
    const idx = when ? (when.getHours() * 60 + when.getMinutes()) : Math.floor(Math.random() * 1000);
    const msg = {
      topic: state.ntfy.topic,
      title: TITLES[idx % TITLES.length],
      message: MESSAGES[Math.floor(idx / Math.max(1, s.interval)) % MESSAGES.length] + (extra || ''),
      priority: 4,
      tags: ['droplet'],
      click: APP_URL,
      actions: [
        { action: 'view', label: '💧 Log sips', url: APP_URL + '?log=sip', clear: true },
      ],
    };
    if (depth > 0) {
      const again = reminderPayload(null, depth - 1);
      again.delay = s.snoozeMin + 'm';
      again.title = 'Snoozed reminder 💧';
      msg.actions.push({
        action: 'http', label: `Snooze ${s.snoozeMin} min`, url: NTFY + '/', method: 'POST',
        body: JSON.stringify(again), clear: true,
      });
    }
    msg.actions.push({ action: 'http', label: 'Dismiss', url: NTFY + '/v1/health', method: 'GET', clear: true });
    return msg;
  }

  function scheduleSignature() {
    const s = state.settings;
    return JSON.stringify([s.start, s.end, s.interval, s.days, s.snoozeMin, state.pausedDate, APP_URL]);
  }

  async function ntfyPost(body) {
    // Sent as plain text so the browser does not need a CORS preflight; ntfy reads JSON posted to its root URL.
    const res = await fetch(NTFY + '/', { method: 'POST', body: JSON.stringify(body) });
    if (!res.ok) throw new Error('ntfy ' + res.status);
    return res.json().catch(() => ({}));
  }
  async function ntfyCancel(seq) {
    try { await fetch(`${NTFY}/${state.ntfy.topic}/${seq}/delete`); } catch (e) { /* ignore */ }
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  let syncing = false;
  async function syncReminders() {
    if (!state.ntfy.connected || syncing || !navigator.onLine) { renderStatus(); return; }
    syncing = true;
    try {
      const now = Date.now();
      const booked = state.ntfy.booked;
      // Forget reminders that have already been delivered.
      for (const [seq, at] of Object.entries(booked)) if (at <= now) delete booked[seq];

      // Schedule changed? Cancel everything still waiting and start fresh.
      const sig = scheduleSignature();
      if (state.ntfy.sig !== sig) {
        for (const seq of Object.keys(booked)) { await ntfyCancel(seq); delete booked[seq]; await sleep(120); }
        state.ntfy.sig = sig;
        state.ntfy.lastSeq = null;
        save();
      }

      const slots = slotsBetween(new Date(now + 30000), new Date(now + MAX_AHEAD_MS), state.settings);
      const lastSeqNew = slots.length ? 'r' + slots[slots.length - 1].getTime() : null;

      // The previous "last" reminder carried a "please open Hydra" note; refresh it if it is no longer last.
      if (state.ntfy.lastSeq && state.ntfy.lastSeq !== lastSeqNew && booked[state.ntfy.lastSeq]) {
        const at = booked[state.ntfy.lastSeq];
        await ntfyPost(Object.assign(reminderPayload(new Date(at), 2), {
          sequence_id: state.ntfy.lastSeq, delay: String(Math.floor(at / 1000)),
        }));
        await sleep(120);
      }

      for (const t of slots) {
        const seq = 'r' + t.getTime();
        if (booked[seq]) continue;
        const isLast = seq === lastSeqNew;
        const note = isLast ? '\nOpen Hydra soon to keep your reminders coming.' : '';
        await ntfyPost(Object.assign(reminderPayload(t, 2, note), {
          sequence_id: seq, delay: String(Math.floor(t.getTime() / 1000)),
        }));
        booked[seq] = t.getTime();
        save();
        await sleep(150);
      }
      // A friendly "tap to keep reminders on" nudge just before the bookings run out
      // (for example over a weekend). Same sequence ID each time, so it just moves later.
      let keep = new Date(now + MAX_AHEAD_MS - 5 * 60000);
      if (keep.getHours() >= 21) keep.setHours(20, 0, 0, 0);
      else if (keep.getHours() < 9) { keep.setDate(keep.getDate() - 1); keep.setHours(20, 0, 0, 0); }
      if (Math.abs((state.ntfy.keepAt || 0) - keep.getTime()) > 30 * 60000) {
        await ntfyPost({
          topic: state.ntfy.topic, sequence_id: 'keepalive', delay: String(Math.floor(keep.getTime() / 1000)),
          title: 'Keep your Hydra reminders on 💧',
          message: 'Tap here to open Hydra so your water reminders keep coming.',
          tags: ['droplet'], click: APP_URL,
          actions: [{ action: 'view', label: 'Open Hydra', url: APP_URL, clear: true }],
        });
        state.ntfy.keepAt = keep.getTime();
      }
      state.ntfy.lastSeq = lastSeqNew;
      state.ntfy.lastSync = Date.now();
      state.ntfy.error = null;
      save();
    } catch (e) {
      state.ntfy.error = String(e && e.message || e);
      save();
    } finally {
      syncing = false;
      renderStatus();
    }
  }

  async function sendTest() {
    try {
      await ntfyPost(Object.assign(reminderPayload(new Date(), 2), { title: 'Test from Hydra 💧' }));
      toast('Test sent! Check your notifications.');
    } catch (e) {
      toast('Could not send. Are you online?');
    }
  }

  // ---------- rendering ----------
  function render() {
    const s = state.settings;
    const now = new Date();
    $('today-date').textContent = now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
    const h = now.getHours();
    $('greet').textContent = h < 12 ? 'Good morning!' : h < 17 ? 'Good afternoon!' : 'Good evening!';

    const total = totalFor(todayKey());
    const pct = Math.min(1, total / s.goal);
    const C = 2 * Math.PI * 52;
    $('ring-bar').setAttribute('stroke-dasharray', C.toFixed(2));
    $('ring-bar').setAttribute('stroke-dashoffset', (C * (1 - pct)).toFixed(2));
    $('ring-ml').textContent = num(total);
    $('ring-goal').textContent = `of ${num(s.goal)} ml`;
    $('sip-ml').textContent = s.sipMl + ' ml';
    $('glass-ml').textContent = s.glassMl + ' ml';

    // Summary
    const log = todayLog();
    const fromRem = log.filter((e) => e.r).length;
    const left = Math.max(0, s.goal - total);
    let line;
    if (total === 0) line = 'Nothing logged yet today. Start with a few sips!';
    else if (left === 0) line = `Brilliant! You drank ${fmtMl(total)} today and hit your goal. 🎉`;
    else line = `You’ve had ${fmtMl(total)} today, ${Math.round(pct * 100)}% of your goal. ${num(left)} ml to go.`;
    $('summary').textContent = line;
    $('stat-drinks').textContent = log.length;
    $('stat-reminders').textContent = fromRem;
    $('stat-streak').textContent = streak();

    const ul = $('log');
    ul.innerHTML = '';
    if (!log.length) {
      const li = document.createElement('li');
      li.innerHTML = '<p class="empty">Your drinks will show up here.</p>';
      ul.appendChild(li);
    }
    [...log].reverse().forEach((e) => {
      const li = document.createElement('li');
      li.innerHTML = `<span class="t"></span><span class="what"></span><button class="x" aria-label="Remove">✕</button>`;
      li.querySelector('.t').textContent = fmtTime(new Date(e.t));
      li.querySelector('.what').textContent = `${e.label} · ${e.ml} ml`;
      li.querySelector('.x').onclick = () => removeDrink(e.t);
      ul.appendChild(li);
    });

    renderWeek();
    renderStatus();
  }

  function streak() {
    let n = 0;
    const d = new Date();
    if (totalFor(dayKey(d)) < state.settings.goal) d.setDate(d.getDate() - 1); // today still in progress
    for (let i = 0; i < 365; i++) {
      const key = dayKey(d);
      const isWorkday = state.settings.days.includes(d.getDay());
      if (totalFor(key) >= state.settings.goal) n++;
      else if (isWorkday) break;
      d.setDate(d.getDate() - 1);
    }
    return n;
  }

  function renderWeek() {
    const wrap = $('week');
    wrap.innerHTML = '';
    const goal = state.settings.goal;
    const days = [];
    for (let i = 6; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); days.push(d); }
    const max = Math.max(goal, ...days.map((d) => totalFor(dayKey(d))));
    days.forEach((d, i) => {
      const ml = totalFor(dayKey(d));
      const el = document.createElement('div');
      el.className = 'day' + (i === 6 ? ' today' : '') + (ml >= goal ? ' met' : '');
      el.title = `${DAY_NAMES[d.getDay()]}: ${num(ml)} ml`;
      el.innerHTML = `<small class="v"></small><div class="col"></div><small class="n"></small>`;
      el.querySelector('.v').textContent = ml ? (ml >= 1000 ? (ml / 1000).toFixed(1) + 'L' : ml) : '';
      el.querySelector('.col').style.height = Math.max(3, (ml / max) * 80) + 'px';
      el.querySelector('.n').textContent = i === 6 ? 'Today' : DAY_NAMES[d.getDay()];
      wrap.appendChild(el);
    });
  }

  function renderStatus() {
    const pill = $('notify-pill'), txt = $('notify-pill-text');
    const nx = nextSlot();
    const s = state.settings;
    const paused = state.pausedDate === todayKey();
    let sub;
    if (!s.days.length) sub = 'No reminder days chosen. Pick some in settings.';
    else if (nx) {
      const sameDay = dayKey(nx) === todayKey();
      sub = (paused ? 'Paused for today. ' : '') + `Next reminder ${sameDay ? 'at' : DAY_NAMES[nx.getDay()] + ' at'} ${fmtTime(nx)}`;
    } else sub = 'No upcoming reminders.';
    $('next-reminder').textContent = sub + ` · every ${s.interval} min, ${fmtTime(new Date(2000, 0, 1, 0, toMin(s.start)))}–${fmtTime(new Date(2000, 0, 1, 0, toMin(s.end)))}`;

    $('setup-card').hidden = !!state.ntfy.connected && !showSetup;
    if (!state.ntfy.connected) {
      pill.classList.add('off'); txt.textContent = 'Reminders not set up yet';
    } else if (state.ntfy.error) {
      pill.classList.add('off'); txt.textContent = 'Couldn’t book reminders. Will retry';
    } else if (syncing) {
      pill.classList.remove('off'); txt.textContent = 'Booking reminders…';
    } else {
      const times = Object.values(state.ntfy.booked).sort((a, b) => a - b);
      pill.classList.remove('off');
      if (times.length) {
        const last = new Date(times[times.length - 1]);
        txt.textContent = `Reminders on until ${DAY_NAMES[last.getDay()]} ${fmtTime(last)}`;
      } else txt.textContent = 'Reminders on';
    }
  }

  // ---------- settings ----------
  let showSetup = false;
  const dlg = $('settings');
  let draftDays = [];
  function openSettings() {
    const s = state.settings;
    $('s-start').value = s.start; $('s-end').value = s.end;
    $('s-interval').value = String(s.interval);
    $('s-goal').value = s.goal; $('s-snooze').value = String(s.snoozeMin);
    $('s-sip').value = s.sipMl; $('s-glass').value = s.glassMl;
    $('s-paused').checked = state.pausedDate === todayKey();
    draftDays = [...s.days];
    renderDays();
    dlg.showModal();
  }
  function renderDays() {
    const wrap = $('s-days');
    wrap.innerHTML = '';
    [1, 2, 3, 4, 5, 6, 0].forEach((d) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = DAY_NAMES[d];
      b.setAttribute('aria-pressed', draftDays.includes(d));
      b.onclick = () => {
        draftDays = draftDays.includes(d) ? draftDays.filter((x) => x !== d) : [...draftDays, d];
        renderDays();
      };
      wrap.appendChild(b);
    });
  }
  $('settings-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const start = $('s-start').value, end = $('s-end').value;
    if (toMin(end) <= toMin(start)) { toast('The end time needs to be after the start time.'); return; }
    const clamp = (v, lo, hi, dflt) => { v = Math.round(Number(v)); return isFinite(v) && v >= lo ? Math.min(v, hi) : dflt; };
    state.settings = Object.assign({}, state.settings, {
      start, end,
      interval: Number($('s-interval').value),
      days: draftDays.sort(),
      goal: clamp($('s-goal').value, 250, 6000, DEFAULTS.goal),
      snoozeMin: Number($('s-snooze').value),
      sipMl: clamp($('s-sip').value, 10, 500, DEFAULTS.sipMl),
      glassMl: clamp($('s-glass').value, 50, 1500, DEFAULTS.glassMl),
    });
    state.pausedDate = $('s-paused').checked ? todayKey() : null;
    save();
    dlg.close();
    render();
    toast(state.ntfy.connected ? 'Saved. Updating your reminders…' : 'Saved.');
    syncReminders();
  });
  $('s-cancel').onclick = () => dlg.close();
  $('s-reset').onclick = () => {
    const s = DEFAULTS;
    $('s-start').value = s.start; $('s-end').value = s.end; $('s-interval').value = String(s.interval);
    $('s-goal').value = s.goal; $('s-snooze').value = String(s.snoozeMin);
    $('s-sip').value = s.sipMl; $('s-glass').value = s.glassMl;
    draftDays = [...s.days]; renderDays();
  };
  $('open-settings').onclick = openSettings;

  // ---------- logging buttons ----------
  document.querySelectorAll('[data-add]').forEach((b) => {
    b.onclick = () => {
      const kind = b.dataset.add, s = state.settings;
      if (kind === 'sip') addDrink(s.sipMl, '3–4 sips');
      else if (kind === 'glass') addDrink(s.glassMl, 'Glass');
      else addDrink(500, 'Bottle');
    };
  });
  $('custom-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const v = Number($('custom-ml').value);
    if (!v || v <= 0 || v > 3000) { toast('Enter an amount between 1 and 3000 ml.'); return; }
    addDrink(v, 'Drink');
    $('custom-ml').value = '';
  });

  // ---------- reminder setup ----------
  $('topic-name').textContent = state.ntfy.topic;
  $('open-ntfy').href = 'ntfy://ntfy.sh/' + state.ntfy.topic;
  $('copy-topic').onclick = async () => {
    try { await navigator.clipboard.writeText(state.ntfy.topic); toast('Copied! Now paste it in ntfy.'); }
    catch (e) {
      const r = document.createRange(); r.selectNodeContents($('topic-name'));
      const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
      toast('Long-press the name to copy it.');
    }
  };
  $('send-test').onclick = sendTest;
  $('test-remind').onclick = sendTest;
  $('connect').onclick = () => {
    state.ntfy.connected = true; save();
    showSetup = false;
    toast('Booking your reminders…');
    render();
    syncReminders();
  };
  $('show-setup').onclick = () => { showSetup = !showSetup; renderStatus(); if (showSetup) $('setup-card').scrollIntoView({ behavior: 'smooth' }); };

  // ---------- install (home screen) ----------
  let installEvt = null;
  const isStandalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  let hideInstall = false;
  try { hideInstall = localStorage.getItem('hydra.hideInstall') === '1'; } catch (e) { /* ignore */ }
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); installEvt = e;
    if (!isStandalone && !hideInstall) $('install-banner').classList.add('show');
  });
  $('install-app').onclick = async () => {
    if (!installEvt) return;
    installEvt.prompt();
    await installEvt.userChoice.catch(() => null);
    installEvt = null;
    $('install-banner').classList.remove('show');
  };
  $('install-hide').onclick = () => {
    $('install-banner').classList.remove('show');
    try { localStorage.setItem('hydra.hideInstall', '1'); } catch (e) { /* ignore */ }
  };
  window.addEventListener('appinstalled', () => $('install-banner').classList.remove('show'));

  // ---------- links from reminders (?log=sip) ----------
  const params = new URLSearchParams(location.search);
  if (params.get('log') === 'sip') {
    addDrink(state.settings.sipMl, '3–4 sips', true);
    history.replaceState(null, '', location.pathname);
  }

  // ---------- go ----------
  render();
  syncReminders();
  // Keep things fresh while open (new day, top up bookings).
  setInterval(() => { render(); }, 60000);
  setInterval(() => { syncReminders(); }, 30 * 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { render(); syncReminders(); } });
  window.addEventListener('online', syncReminders);

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
