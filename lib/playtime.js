'use strict';
// Playtime tracking. Seconds played are counted locally while an app runs and
// added to the Nookara account (storage hyperfocus/playtime = {"appId": seconds}).
// Syncing ADDS the unsent seconds to whatever the account already has instead of
// overwriting it, so playing on two PCs never loses time.

const { SCOPES } = require('./velora');

class Playtime {
  constructor({ file, velora, readJson, writeJson, onChange }) {
    this.file = file;
    this.velora = velora;
    this.writeJson = writeJson;
    this.onChange = onChange;
    const saved = readJson(file, {});
    this.totals = saved.totals || {};   // last known account totals
    this.pending = saved.pending || {}; // played but not synced yet
    this.sessions = {};                 // appId -> { start, last }
    this.syncing = null;
  }

  save() { this.writeJson(this.file, { totals: this.totals, pending: this.pending }); }

  start(id) {
    const now = Date.now();
    this.sessions[id] = { start: now, last: now };
    this.onChange();
  }
  // move elapsed session time into `pending`
  tick() {
    const now = Date.now();
    let changed = false;
    for (const [id, s] of Object.entries(this.sessions)) {
      const secs = Math.floor((now - s.last) / 1000);
      if (secs <= 0) continue;
      this.pending[id] = (this.pending[id] || 0) + secs;
      s.last += secs * 1000;
      changed = true;
    }
    if (changed) this.save();
  }
  stop(id) {
    this.tick();
    delete this.sessions[id];
    this.onChange();
    return this.sync();
  }

  canSync() { return !!this.velora.getToken() && this.velora.has(SCOPES.STORAGE_READ | SCOPES.STORAGE_WRITE); }

  sync() {
    if (this.syncing) return this.syncing;
    if (!this.canSync()) return Promise.resolve();
    this.syncing = (async () => {
      try {
        this.tick();
        // If the account's totals can't be READ (Nookara down, 502, timeout...), stop
        // here and keep `pending` for next time. Carrying on with {} used to PUT only
        // this session's seconds over everything else - that wiped people's playtime
        // (Nat's, during the Sep 2026 Nookara move). Only a real "not found" (null) is
        // an empty account.
        let raw;
        try { raw = await this.velora.getStorage('playtime'); } catch { return; }
        let remote = {};
        if (raw) {
          try { remote = JSON.parse(raw); } catch { return; } // unreadable - never overwrite it
          if (!remote || typeof remote !== 'object' || Array.isArray(remote)) return;
        }
        const sending = { ...this.pending };
        if (Object.values(sending).some(v => v > 0)) {
          for (const [id, secs] of Object.entries(sending)) remote[id] = (Number(remote[id]) || 0) + secs;
          await this.velora.putStorage('playtime', JSON.stringify(remote));
          // only clear what we actually sent - more may have ticked in meanwhile
          for (const [id, secs] of Object.entries(sending)) {
            this.pending[id] = (this.pending[id] || 0) - secs;
            if (this.pending[id] <= 0) delete this.pending[id];
          }
        }
        this.totals = Object.fromEntries(Object.entries(remote).map(([k, v]) => [k, Number(v) || 0]));
        this.save();
        this.onChange();
      } catch {
        // offline / no permission: pending stays saved and goes up next time
      } finally {
        this.syncing = null;
      }
    })();
    return this.syncing;
  }

  // someone else's account now - forget their totals (unsynced time is kept)
  resetTotals() {
    this.totals = {};
    this.save();
    this.onChange();
  }

  view() {
    const totals = { ...this.totals };
    for (const [id, secs] of Object.entries(this.pending)) totals[id] = (totals[id] || 0) + secs;
    const sessions = {};
    for (const [id, s] of Object.entries(this.sessions)) sessions[id] = { start: s.start, last: s.last };
    return { totals, sessions };
  }
}

module.exports = { Playtime };
