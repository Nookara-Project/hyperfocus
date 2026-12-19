'use strict';
// Anonymous usage + crash reporter for the Electron apps -> https://ikelene.net/telemetry/ingest.php
// (dashboard: https://ikelene.net/manage/usage/). Main process only, no dependencies.
// Master copy: CLAUDE\ike-insight\insight.js - each app carries a copy in lib/.
//
//   const insight = require('./lib/insight');
//   insight.start({ app: 'my-app' });   // early in main.js, after any app.setPath('userData')
//   insight.enabled() / insight.setEnabled(bool) / insight.event(name, props)
//
// Sends from packaged builds only. Dev: IKE_INSIGHT=1 sends, IKE_INSIGHT_URL=<url> points it elsewhere.

const { app } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const URL_DEFAULT = 'https://ikelene.net/telemetry/ingest.php';
const MAX_QUEUE = 100, BATCH = 20, MAX_SAME = 3, MAX_CRASHES = 30;

let appId = '', file = '', state = null, timer = null, sending = false, crashCount = 0;
const seen = new Map();

const active = () => !!(state && state.enabled && (app.isPackaged || process.env.IKE_INSIGHT === '1'));

// Takes personal things out of error text before it is stored or sent.
function scrub(v, max) {
  let s = String(v == null ? '' : v);
  // the app's own folder first, so stacks read "app/main.js:12" on every PC
  for (const [dir, tag] of [[app.getAppPath(), 'app'], [os.homedir(), '~']]) {
    for (const d of [dir, dir.replace(/\\/g, '/'), encodeURI(dir.replace(/\\/g, '/'))]) if (d) s = s.split(d).join(tag);
  }
  return s
    .replace(/([\\/](?:Users|home)[\\/])[^\\/\r\n"']+/gi, '$1_')
    .replace(/\b(sips?|tel|mailto):[^\s"'>)]+/gi, '$1:_')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '_@_')
    .replace(/(https?:\/\/[^\s"'?#)]+)[?#][^\s"')]*/gi, '$1')
    .replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, '_.ip')
    .replace(/\b(Bearer\s+)[\w.~+/=-]+/gi, '$1_')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '_token')
    .replace(/(?<![:.\d])\+?\d{7,}\b/g, '_num')
    .slice(0, max);
}

// Written synchronously: a crash may be the last thing this process does.
function save() {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(state));
  } catch { /* never break the app over analytics */ }
}

function push(item) {
  state.queue.push(item);
  if (state.queue.length > MAX_QUEUE) state.queue.splice(0, state.queue.length - MAX_QUEUE);
  save();
  if (!timer) timer = setTimeout(flush, 5000);
  timer.unref?.();
}

function event(name, props) {
  if (!active()) return;
  push({ kind: 'event', name, at: Date.now(), version: app.getVersion(), ...(props ? { props } : {}) });
}

function crash(name, err, props) {
  if (!active() || crashCount >= MAX_CRASHES) return;
  const message = scrub((err && err.message) || err, 2000);
  const key = name + '\n' + message;
  const n = seen.get(key) || 0;
  if (n >= MAX_SAME) return; // one broken timer must not flood the dashboard
  seen.set(key, n + 1);
  crashCount++;
  push({ kind: 'crash', name, message, stack: scrub(err && err.stack, 8000), at: Date.now(), version: app.getVersion(), ...(props ? { props } : {}) });
}

async function flush() {
  clearTimeout(timer);
  timer = null;
  if (!active() || sending || !state.queue.length) return;
  sending = true;
  try {
    // one request per version: a crash saved before an update keeps the version it happened in
    const version = state.queue[0].version;
    const batch = state.queue.filter(i => i.version === version).slice(0, BATCH);
    const res = await fetch(process.env.IKE_INSIGHT_URL || URL_DEFAULT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        app: appId, version, install: state.install,
        os: `${process.platform} ${os.release()} ${process.arch}`, locale: app.getLocale(),
        items: batch.map(({ version: v, ...item }) => item),
      }),
    });
    // 400 / 413 will never be accepted, so drop those too; 429 and server errors are retried later
    if (res.ok || res.status === 400 || res.status === 413) {
      state.queue = state.queue.filter(i => !batch.includes(i));
      save();
      if (state.queue.length) { timer = setTimeout(flush, 2000); timer.unref?.(); }
    }
  } catch { /* offline: stays queued */ }
  sending = false;
}

function setEnabled(on) {
  if (!state) return false;
  state.enabled = !!on;
  if (!on) state.queue = [];
  save();
  return state.enabled;
}

function start(opts) {
  if (state) return;
  appId = opts.app;
  file = path.join(app.getPath('userData'), 'insight.json');
  let old = {};
  try { old = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { /* first run */ }
  state = {
    install: typeof old.install === 'string' ? old.install : crypto.randomUUID(),
    enabled: old.enabled !== false,
    queue: Array.isArray(old.queue) ? old.queue : [],
  };
  save();

  // "Monitor" only watches: the app's own error behaviour (dialog, exit) stays as it was
  process.on('uncaughtExceptionMonitor', (e, origin) => crash(origin === 'unhandledRejection' ? 'main-promise' : 'main', e));
  process.on('unhandledRejection', e => { console.error('Unhandled rejection:', e); crash('main-promise', e); });
  app.on('render-process-gone', (_e, _wc, d) => { if (d.reason !== 'clean-exit') crash('renderer-gone', `renderer ${d.reason} (${d.exitCode})`); });
  app.on('child-process-gone', (_e, d) => { if (d.reason !== 'clean-exit' && d.reason !== 'killed') crash('child-gone', `${d.type} ${d.reason} (${d.exitCode})`); });
  // uncaught errors in the app's OWN pages (file://); websites shown inside an app are not ours to collect
  app.on('web-contents-created', (_e, wc) => {
    wc.on('console-message', (e, level, message, line, source) => {
      const msg = typeof e.message === 'string' ? e.message : message;
      const src = String(e.sourceId || source || '');
      if (!/^Uncaught/.test(String(msg)) || !src.startsWith('file:')) return;
      const where = `${src.split('/').pop()}:${e.lineNumber || line || 0}`;
      crash('renderer', { message: msg, stack: `${msg}\n    at ${where}` });
    });
  });

  app.whenReady().then(() => {
    event('app_open');
    flush();
    setInterval(flush, 10 * 60 * 1000).unref?.();
  });
}

module.exports = { start, event, crash, flush, scrub, setEnabled, enabled: () => !!(state && state.enabled) };
