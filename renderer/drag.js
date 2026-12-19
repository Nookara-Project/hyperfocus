'use strict';
/* global hf */
// Moving the window. The CSS drag region makes frameless transparent windows jump
// around when you drag fast (and worse across monitors with different scaling), so
// while you hold the mouse down on a [data-drag] area the launcher itself follows
// the cursor. Buttons and inputs inside a drag area still work normally.
(() => {
  let held = false;
  addEventListener('mousedown', e => {
    if (e.button !== 0 || held) return;
    const t = e.target;
    if (!(t instanceof Element) || !t.closest('[data-drag]')) return;
    if (t.closest('button, a, input, select, textarea, label, [role="button"], .no-drag')) return;
    held = true;
    hf.win?.drag?.().catch(() => {});
  }, true);
  const stop = () => {
    if (!held) return;
    held = false;
    hf.win?.dragEnd?.().catch(() => {});
  };
  addEventListener('mouseup', stop, true);
  addEventListener('blur', stop);
})();
