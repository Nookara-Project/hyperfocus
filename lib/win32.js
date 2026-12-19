'use strict';
// Tiny bit of Win32 the overlay needs and Electron doesn't expose: remember which
// window (the game) was in front when the overlay opened, and hand focus back to
// it when the overlay closes - otherwise Windows leaves the taskbar up and the
// game unfocused until you click it. Also: where that window is (screenshots).

let user32 = null, dwmRect = null, koffiRef = null;
try {
  if (process.platform !== 'win32') throw new Error('not Windows'); // (macOS never loads koffi at all)
  const koffi = require('koffi');
  koffiRef = koffi;
  const lib = koffi.load('user32.dll');
  koffi.struct('RECT', { left: 'int32', top: 'int32', right: 'int32', bottom: 'int32' });
  user32 = {
    GetForegroundWindow: lib.func('void * __stdcall GetForegroundWindow()'),
    SetForegroundWindow: lib.func('bool __stdcall SetForegroundWindow(void *hWnd)'),
    IsWindow: lib.func('bool __stdcall IsWindow(void *hWnd)'),
    GetAsyncKeyState: lib.func('int16 __stdcall GetAsyncKeyState(int vKey)'),
    keybd_event: lib.func('void __stdcall keybd_event(uint8 bVk, uint8 bScan, uint32 dwFlags, uintptr dwExtraInfo)'),
    ShowWindow: lib.func('bool __stdcall ShowWindow(void *hWnd, int nCmdShow)'),
    GetWindowRect: lib.func('bool __stdcall GetWindowRect(void *hWnd, _Out_ RECT *lpRect)'),
  };
  // the visible frame, without the invisible resize borders GetWindowRect includes
  try { dwmRect = koffi.load('dwmapi.dll').func('long __stdcall DwmGetWindowAttribute(void *hwnd, uint32 attr, _Out_ RECT *pv, uint32 cb)'); } catch {}
} catch {
  // not Windows / koffi missing: overlay still works, focus just won't be restored
}

function foregroundWindow() {
  try { return user32 ? user32.GetForegroundWindow() : null; } catch { return null; }
}
function focusWindow(hwnd) {
  try { return !!(user32 && hwnd && user32.IsWindow(hwnd) && user32.SetForegroundWindow(hwnd)); } catch { return false; }
}
// screen rect of a window in physical pixels ({ x, y, width, height }) or null
function windowRect(hwnd) {
  if (!user32 || !hwnd) return null;
  try {
    const r = {};
    let ok = false;
    if (dwmRect) ok = dwmRect(hwnd, 9 /* DWMWA_EXTENDED_FRAME_BOUNDS */, r, 16) === 0;
    if (!ok) ok = user32.GetWindowRect(hwnd, r);
    if (!ok || r.right <= r.left || r.bottom <= r.top) return null;
    return { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top };
  } catch { return null; }
}

// is the left mouse button held right now? (null = we can't tell)
function leftButtonDown() {
  if (!user32) return null;
  try { return (user32.GetAsyncKeyState(1) & 0x8000) !== 0; } catch { return null; }
}

// Pull one of OUR windows (Electron's getNativeWindowHandle() buffer) in front of
// everything. Windows normally refuses SetForegroundWindow from a background app
// (the launcher then just flashes behind the game that closed); a synthetic Alt
// tap is the long-standing way to be allowed to take the foreground.
function forceForeground(handleBuf) {
  if (!user32 || !koffiRef || !handleBuf) return false;
  try {
    const hwnd = koffiRef.decode(handleBuf, 'void *');
    user32.keybd_event(0x12, 0, 0, 0);     // Alt down
    user32.keybd_event(0x12, 0, 0x0002, 0); // Alt up (KEYEVENTF_KEYUP)
    user32.ShowWindow(hwnd, 5);             // SW_SHOW
    return !!user32.SetForegroundWindow(hwnd);
  } catch { return false; }
}

module.exports = { foregroundWindow, focusWindow, windowRect, leftButtonDown, forceForeground };
