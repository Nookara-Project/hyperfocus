'use strict';
// Your library on your Nookara profile. The launcher writes the app ids in your library to Nookara storage
// (storage hyperfocus/library = ["appId", "c-<id>", ...]), the same way lib/playtime.js writes playtime;
// Nookara's /hyperfocus/profile adds active purchases and lists them as "library" (SPEC-profile.md).
// Debounced (5 s after the last change), only while signed in, never twice in a row for the same list:
// the last list that went up is remembered per account in a small file, so a restart doesn't write again.

const { SCOPES } = require('./velora');

const WAIT = 5000;
const RETRY = 2 * 60 * 1000;
const MAX_IDS = 500;
const ID_RE = /^(?:c-[a-z0-9]{8}|[A-Za-z0-9._-]{1,64})$/;

class LibrarySync {
  // ids() -> the library's app ids right now (or null = not ready: no game list yet, signed out...)
  // user() -> the signed-in username ('' = nobody)
  constructor({ file, velora, readJson, writeJson, ids, user }) {
    this.file = file;
    this.velora = velora;
    this.writeJson = writeJson;
    this.ids = ids;
    this.user = user;
    const saved = readJson(file, {});
    this.sent = { user: String(saved.user || ''), sig: String(saved.sig || '') }; // the last list Nookara has
    this.timer = null;
    this.busy = false;
    this.pending = '';               // the list the timer is waiting to send
    this.failed = { sig: '', at: 0 }; // the last list Nookara refused / couldn't take (waits RETRY before trying it again)
  }

  canSync() { return !!this.velora.getToken() && this.velora.has(SCOPES.STORAGE_READ | SCOPES.STORAGE_WRITE); }

  // what would go up now: sorted, unique, valid ids (never "<appId>#beta"), max 500 - or null
  list() {
    const raw = this.ids();
    if (!Array.isArray(raw)) return null;
    return [...new Set(raw.map(String))].filter(id => !id.endsWith('#beta') && ID_RE.test(id)).sort().slice(0, MAX_IDS);
  }

  // cheap - main calls it on every state push; it only (re)starts the timer when the list differs from what's up
  soon() {
    const user = this.user();
    if (!user || !this.canSync()) return;
    const list = this.list();
    if (!list) return;
    const sig = JSON.stringify(list);
    if (this.sent.user === user.toLowerCase() && this.sent.sig === sig) { clearTimeout(this.timer); this.timer = null; this.pending = ''; return; }
    if (this.pending === sig && this.timer) return; // (already waiting for this exact list)
    if (this.failed.sig === sig && Date.now() - this.failed.at < RETRY) return; // (its retry timer is running)
    this.pending = sig;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.write(), WAIT);
  }

  async write() {
    this.timer = null;
    if (this.busy) { this.timer = setTimeout(() => this.write(), WAIT); return; }
    const user = this.user();
    const list = this.list();
    if (!user || !list || !this.canSync()) return;
    const sig = JSON.stringify(list);
    if (this.sent.user === user.toLowerCase() && this.sent.sig === sig) return;
    this.busy = true;
    try {
      await this.velora.putStorage('library', sig);
      this.sent = { user: user.toLowerCase(), sig };
      this.writeJson(this.file, this.sent);
      this.pending = '';
      this.failed = { sig: '', at: 0 };
    } catch {
      // offline / Nookara down / storage full: try again in a while (a different list before then goes sooner)
      this.pending = '';
      this.failed = { sig, at: Date.now() };
      this.timer = setTimeout(() => this.soon(), RETRY + 1000);
    } finally {
      this.busy = false;
    }
  }
}

module.exports = { LibrarySync };
