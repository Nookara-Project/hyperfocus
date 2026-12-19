'use strict';
// Linux helpers: where things live, running Windows games through Wine (or umu-run), finding + stopping a
// game's processes through /proc, window focus through hyprctl (Hyprland), and the login (autostart) entry.
// Only ever required on Linux (main.js: IS_LINUX) - Windows and macOS never load this.
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const { spawn, execFile, execFileSync } = require('child_process');

// ── places ───────────────────────────────────────────────────────────────────
const dataHome = () => process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
const hfData = () => path.join(dataHome(), 'hyperfocus');
const installRoot = () => path.join(hfData(), 'Apps');       // = %LOCALAPPDATA%\Hyperfocus\Apps on Windows
const prefixDir = () => path.join(hfData(), 'wineprefix');   // one Wine prefix for every Windows game

function onPath(cmd) {
  for (const dir of String(process.env.PATH || '').split(':')) {
    if (!dir) continue;
    const f = path.join(dir, cmd);
    try { if (fs.statSync(f).isFile()) { fs.accessSync(f, fs.constants.X_OK); return f; } } catch {}
  }
  return null;
}

// ── Wine ─────────────────────────────────────────────────────────────────────
// umu-run (Proton, what Steam uses) wins over plain wine when both are there. Checked again every few seconds so
// installing Wine while the launcher is open is picked up without a restart.
let runnerCache = null, runnerAt = 0;
function wineRunner() {
  if (Date.now() - runnerAt < 5000) return runnerCache;
  runnerAt = Date.now();
  const umu = onPath('umu-run');
  const wine = umu ? null : onPath('wine') || onPath('wine64');
  runnerCache = umu ? { kind: 'umu', bin: umu } : wine ? { kind: 'wine', bin: wine } : null;
  return runnerCache;
}
function wineEnv(extra) {
  const r = wineRunner();
  return {
    ...process.env, WINEPREFIX: prefixDir(), WINEDEBUG: process.env.WINEDEBUG || '-all',
    ...(r?.kind === 'umu' ? { GAMEID: process.env.GAMEID || '0' } : {}), // (umu: no protonfix for games we don't know)
    ...(extra || {}),
  };
}
// the Windows user folder inside the prefix: wine names it after you, Proton (umu) calls it steamuser
function wineUserDir() {
  const users = path.join(prefixDir(), 'drive_c', 'users');
  const me = (() => { try { return os.userInfo().username; } catch { return process.env.USER || 'user'; } })();
  const order = wineRunner()?.kind === 'umu' ? ['steamuser', me] : [me, 'steamuser'];
  let have = [];
  try { have = fs.readdirSync(users); } catch {}
  return path.join(users, order.find(n => have.includes(n)) || order[0]);
}
// %APPDATA% & co inside the prefix, and backslashes -> slashes, for a path written for Windows (exeLocation, uninstall...)
function expandWinPath(s) {
  const u = wineUserDir(), c = path.join(prefixDir(), 'drive_c');
  const map = {
    APPDATA: path.join(u, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(u, 'AppData', 'Local'), USERPROFILE: u,
    PROGRAMFILES: path.join(c, 'Program Files'), 'PROGRAMFILES(X86)': path.join(c, 'Program Files (x86)'), PROGRAMDATA: path.join(c, 'ProgramData'),
    TEMP: path.join(u, 'AppData', 'Local', 'Temp'), TMP: path.join(u, 'AppData', 'Local', 'Temp'),
  };
  return String(s || '').replace(/%([^%]+)%/g, (m, k) => map[k.toUpperCase()] ?? process.env[k] ?? m).replace(/\\/g, '/');
}
function wineArgs(exe, args) {
  const ext = path.extname(exe).toLowerCase();
  return ext === '.bat' || ext === '.cmd' ? ['cmd', '/c', exe, ...(args || [])] : [exe, ...(args || [])];
}
// start a Windows program as the leader of its own process group (closeGame takes the whole group down)
function startWine(exe, args, cwd, env) {
  const r = wineRunner();
  if (!r) throw new Error('Install Wine (or umu-launcher) to play Windows games on Linux.');
  fs.mkdirSync(prefixDir(), { recursive: true });
  return spawn(r.bin, wineArgs(exe, args), { cwd, detached: true, stdio: 'ignore', env: wineEnv(env) });
}
// an installer / uninstaller: resolves with its exit code
function runWineWait(exe, args) {
  return new Promise((resolve, reject) => {
    const r = wineRunner();
    if (!r) return reject(new Error('Install Wine (or umu-launcher) to run Windows setup programs on Linux.'));
    fs.mkdirSync(prefixDir(), { recursive: true });
    const c = spawn(r.bin, wineArgs(exe, args), { cwd: path.dirname(exe), stdio: 'ignore', env: wineEnv() });
    c.once('error', reject);
    c.once('exit', code => resolve(code ?? 0));
  });
}

// ── native games ─────────────────────────────────────────────────────────────
function startNative(exe, args, cwd, env) {
  return spawn(exe, args || [], { cwd, detached: true, stdio: 'ignore', env: { ...process.env, ...(env || {}) } });
}
async function makeExecutable(file) {
  try { const st = await fsp.stat(file); if (st.isFile()) await fsp.chmod(file, st.mode | 0o111); } catch {}
}
const isExecutable = file => { try { const st = fs.statSync(file); return st.isFile() && (st.mode & 0o111) !== 0; } catch { return false; } };
function extractTar(file, dir) {
  return new Promise((resolve, reject) => execFile('tar', ['-xf', file, '-C', dir], { timeout: 10 * 60 * 1000 },
    (e, _o, err) => (e ? reject(new Error(String(err || e.message).trim())) : resolve())));
}
// exeLocation written like a Windows path ("Game\\Game.exe") or with different capitals than the file on disk
function resolveInside(dir, rel) {
  let cur = dir;
  for (const part of String(rel || '').replace(/\\/g, '/').split('/').filter(Boolean)) {
    const direct = path.join(cur, part);
    if (fs.existsSync(direct)) { cur = direct; continue; }
    let hit = null;
    try { hit = fs.readdirSync(cur).find(n => n.toLowerCase() === part.toLowerCase()); } catch {}
    if (!hit) return path.join(dir, String(rel || '').replace(/\\/g, '/'));
    cur = path.join(cur, hit);
  }
  return cur;
}

// ── processes (/proc) ────────────────────────────────────────────────────────
function parentMap() {
  const out = new Map(); // pid -> [child pids]
  let names = [];
  try { names = fs.readdirSync('/proc'); } catch { return out; }
  for (const n of names) {
    if (!/^\d+$/.test(n)) continue;
    try {
      const st = fs.readFileSync(`/proc/${n}/stat`, 'utf8');
      const ppid = Number(st.slice(st.lastIndexOf(')') + 2).split(' ')[1]); // (fields after the "(name)": state, ppid, ...)
      if (!out.has(ppid)) out.set(ppid, []);
      out.get(ppid).push(Number(n));
    } catch {}
  }
  return out;
}
function descendants(pid) {
  const kids = parentMap(), out = [], todo = [pid];
  while (todo.length) for (const c of kids.get(todo.pop()) || []) { out.push(c); todo.push(c); }
  return out;
}
function alive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }
// the game's process group (we started it detached, so it leads its own), plus anything that left the group
function killTree(pid, sig) {
  const all = [...descendants(pid), pid];
  try { process.kill(-pid, sig); } catch {}
  for (const p of all) { try { process.kill(p, sig); } catch {} }
}

// ── windows (Hyprland: hyprctl; anywhere else every call just says "can't tell") ─
const hypr = () => !!process.env.HYPRLAND_INSTANCE_SIGNATURE && !!onPath('hyprctl');
function hyprctl(args, json) {
  try { return execFileSync('hyprctl', json ? ['-j', ...args] : args, { timeout: 800, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return null; }
}
const windows = {
  foregroundWindow() {
    if (!hypr()) return null;
    try { const w = JSON.parse(hyprctl(['activewindow'], true) || 'null'); return w && w.address ? w : null; } catch { return null; }
  },
  focusWindow(w) {
    if (!w || !w.address || !hypr()) return false;
    return hyprctl(['dispatch', 'focuswindow', `address:${w.address}`]) !== null;
  },
  // Hyprland reports logical pixels - the same as Electron's DIPs on Wayland
  windowRect(w) {
    if (!w || !Array.isArray(w.at) || !Array.isArray(w.size) || w.size[0] <= 0 || w.size[1] <= 0) return null;
    return { x: w.at[0], y: w.at[1], width: w.size[0], height: w.size[1] };
  },
  leftButtonDown() { return null; },
  // pull our own window to the front (the launcher after a game closed)
  forceForeground() {
    if (!hypr()) return false;
    return hyprctl(['dispatch', 'focuswindow', `pid:${process.pid}`]) !== null;
  },
};

// ── start at login ───────────────────────────────────────────────────────────
const autostartFile = () => path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart', 'hyperfocus.desktop');
function setAutostart(on) {
  const file = autostartFile();
  if (!on) { try { fs.unlinkSync(file); } catch {} return; }
  const exe = process.env.APPIMAGE || process.execPath; // (an AppImage's own path, not the temp mount inside it)
  const q = s => `"${String(s).replace(/(["`$\\])/g, '\\$1')}"`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, [
    '[Desktop Entry]', 'Type=Application', 'Name=Hyperfocus', 'Comment=Hyperfocus - the IKELENE.net launcher',
    `Exec=${q(exe)} --hidden`, 'Icon=hyperfocus', 'Terminal=false', 'Categories=Game;', 'X-GNOME-Autostart-enabled=true', '',
  ].join('\n'));
}

module.exports = {
  installRoot, prefixDir, wineRunner, wineUserDir, expandWinPath, startWine, runWineWait,
  startNative, makeExecutable, isExecutable, extractTar, resolveInside,
  descendants, alive, killTree, windows, setAutostart,
};
