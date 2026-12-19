'use strict';
/* global hf, ICONS, VoiceUI */
// Voice Chat window - the same voice panel as the overlay widget. The call itself
// runs in the hidden voice window, so closing this one keeps you in the room.
const btnMin = document.querySelector('#btn-min');
const btnClose = document.querySelector('#btn-close');
btnMin.innerHTML = ICONS.min;
btnClose.innerHTML = ICONS.close;
btnMin.onclick = () => hf.selfMin();
btnClose.onclick = () => hf.selfClose();
VoiceUI.mount(document.querySelector('#voice-root'));
