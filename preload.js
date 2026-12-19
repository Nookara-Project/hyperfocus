'use strict';
// Shared by every Hyperfocus window (launcher, overlay, notifications, messages).
const { contextBridge, ipcRenderer } = require('electron');

async function call(channel, ...args) {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (!r || !r.ok) throw new Error(r?.error || 'Something went wrong');
  return r.value;
}

const EVENTS = ['state', 'fx', 'login', 'toast', 'visible', 'confirmClose', 'selectApp',
  'social', 'notify', 'overlay', 'openMail', 'im', 'imEdited', 'imReactions', 'imError', 'typing', 'voice', 'voiceCmd', 'voiceLevels',
  'openProfile', 'openChat', 'shots', 'openShot', 'gameInvite', 'media', 'notifyDismiss', 'groupMessage', 'groupUpdate', 'achievement', 'cloudConflict', 'joinWhich', 'gamePerms', 'gamePermsState', 'storePage'];

// macOS: tag the page (<html class="mac">) as early as it can be so renderer/mac.css hides the custom window
// buttons and leaves room for the native traffic lights
if (process.platform === 'darwin') {
  const mark = () => document.documentElement.classList.add('mac');
  if (document.documentElement) mark();
  else new MutationObserver((_m, o) => { if (document.documentElement) { o.disconnect(); mark(); } }).observe(document, { childList: true });
}

contextBridge.exposeInMainWorld('hf', {
  platform: process.platform, // 'win32' | 'darwin' - the pages only use it for wording and the "Windows only" tag
  getState: () => call('state:get'),
  refresh: () => call('state:refresh'),
  setOfflineMode: on => call('offline:set', on), // installed games only, no Nookara
  install: (id, root) => call('app:install', id, root),   // root = a folder picked in the install window
  installWhere: (id, root) => call('install:where', id, root),
  pickInstallFolder: current => call('install:pick', current),
  pause: id => call('app:pause', id),
  cancel: id => call('app:cancel', id),
  launch: id => call('app:launch', id),
  uninstall: id => call('app:uninstall', id),
  openFolder: id => call('app:folder', id),
  setSettings: patch => call('settings:set', patch),
  pickFolder: kind => call('settings:pickFolder', kind),

  communityRemove: id => call('community:remove', id), // community game -> out of the library

  // the store tab (community api.php a=store / like / wishlist / drops) + your library
  storeGet: () => call('store:get'),                               // -> { games: [STORE_GAME], categories: [{ id, title, ids }] }
  storeLike: (id, on) => call('store:like', id, on),               // -> { likes, liked }
  storeWishlist: (id, on, notify) => call('store:wishlist', id, on, notify), // notify 'email' | 'ember' | 'both' -> { wishlisted, notify, wishlists }
  storeDrops: () => call('store:drops'),                           // -> [{ appId, at }] newest first
  libraryAdd: id => call('library:add', id),                       // official id or "c-<id>" -> { id, name }
  libraryRemove: id => call('library:remove', id),                 // uninstalls it too

  // game betas (a game's chosen beta also runs through pause/cancel/openFolder as "<appId>#beta")
  betaRefresh: () => call('beta:refresh'),
  betaJoin: id => call('beta:join', id),                       // a public beta -> { ...PLAYER_BETA }
  betaLeave: id => call('beta:leave', id),
  betaRedeem: code => call('beta:redeem', code),               // (older name for redeemCode)
  redeemCode: code => call('code:redeem', code),               // a game key or a beta code -> { kind: 'key'|'beta', app: { id, name }, beta?, chosen? }
  betaChoose: (appId, betaId) => call('beta:choose', appId, betaId), // betaId null = release only
  betaInstall: appId => call('beta:install', appId),           // install / update / repair the chosen beta
  betaLaunch: appId => call('beta:launch', appId),
  betaUninstall: appId => call('beta:uninstall', appId),

  // now playing (overlay music widget): state + play/pause/skip
  mediaGet: () => call('media:get'),
  mediaCmd: cmd => call('media:cmd', cmd),

  // multiplayer invites (a running game turns them on through the Scratch extension)
  inviteState: () => call('invite:state'),
  inviteSend: name => call('invite:send', name),
  inviteJoin: (appId, code, from) => call('invite:join', appId, code, from),

  // screenshots (F12 in-game)
  shotsList: id => call('shots:list', id),
  shotThumb: file => call('shots:thumb', file),
  shotView: file => call('shots:view', file),
  shotOpen: file => call('shots:open', file),
  shotReveal: file => call('shots:reveal', file),
  shotFolder: id => call('shots:folder', id),
  shotUpload: file => call('shots:upload', file),
  login: () => call('auth:login'),
  reopenLogin: () => call('auth:reopen'),
  cancelLogin: () => call('auth:cancel'),
  logout: () => call('auth:logout'),
  accountCenter: () => call('auth:center'),
  openUrl: url => call('open:url', url),
  resolveMusic: url => call('music:resolve', url),
  updateLauncher: () => call('launcher:update'),
  setLauncherChannel: beta => call('launcher:channel', beta), // true = beta builds
  focusLauncher: () => call('launcher:show'),

  // Nookara social: friends + instant messages (the Bonfire /im API)
  social: () => call('social:get'),
  imConversations: () => call('im:conversations'),
  imThread: (name, before) => call('im:thread', name, before), // -> { messages (oldest first), hasMore }
  imRead: name => call('im:read', name),
  imSend: (to, message) => call('im:send', to, message),
  dmStatus: () => call('dm:status'),                            // { state: loading | none | locked | ready, type, passcodeLocked, triesLeft }
  dmUnlock: value => call('dm:unlock', value),
  dmRecovery: code => call('dm:recovery', code),
  dmLink: () => call('dm:link'),                                // -> { code }, 'dmUnlocked' when approved
  dmFile: (dataUrl, name, mime) => call('dm:file', dataUrl, name, mime), // a DM's file, encrypted first -> the line for the message
  imFind: id => call('im:find', id),                            // a popup's message id -> who it's with
  // group chats
  groups: () => call('groups:list'),
  groupMessages: room => call('groups:messages', room),
  groupSend: (room, message) => call('groups:send', room, message),
  groupCreate: (name, members) => call('groups:create', name, members),
  groupAdd: (room, name) => call('groups:add', room, name),
  groupRemove: (room, name) => call('groups:remove', room, name),
  groupRename: (room, name) => call('groups:rename', room, name),
  groupDelete: room => call('groups:delete', room),
  openMessages: mailId => call('messages:open', mailId),
  openPanel: (kind, arg) => call('panel:open', kind, arg), // 'friends' | 'voice' windows
  chatTyping: (to, typing) => call('chat:typing', to, typing),
  mediaUpload: dataUrl => call('media:upload', dataUrl),

  // voice chat (the call itself runs in the hidden voice window)
  voiceCmd: cmd => call('voice:cmd', cmd),
  voiceGet: () => call('voice:get'),
  voiceState: state => call('voice:state', state),
  voiceLevels: levels => call('voice:levels', levels),
  voiceInvite: (to, room) => call('voice:invite', to, room),
  voiceToken: () => call('voice:token'),                 // voice window only
  cloudCheck: (id, force) => call('cloud:check', id, force), // save data cloud status (force = back up now)
  cloudResolve: (reqId, choice) => call('cloud:resolve', reqId, choice), // 'local' | 'cloud' | 'cancel'
  joinResolve: (reqId, choice) => call('join:resolve', reqId, choice), // 'release' | 'beta' | 'cancel'
  gamePermsResolve: (reqId, choice) => call('gameperms:resolve', reqId, choice), // 'allow' | 'limited' | 'cancel'
  gamePermsCancel: () => call('gameperms:cancel'), // stop waiting for the Nookara approval
  gameLoginForget: id => call('gamelogin:forget', id), // a community game's remembered Nookara login answer: ask again next time
  cloudToggle: (id, on) => call('cloud:toggle', id, on),
  cloudOpen: id => call('cloud:open', id),
  cloudBackups: id => call('cloud:backups', id),
  achDone: () => call('ach:done'),                       // the achievement popup finished
  achStats: game => call('ach:stats', game),             // { players, achievements: { id: { count, percent } } }
  ownerStats: () => call('owner:stats'),                 // owner dashboard (usage)
  devTool: (name, arg) => call('dev:tool', name, arg),   // settings > developer (+ 'copy')
  voiceCallEvent: ev => call('voice:callEvent', ev),     // how a call we placed went

  // people: profiles + friends
  profile: name => call('people:profile', name),
  profilePage: name => call('people:page', name),        // the Profile tab: { user, hyperfocus, badges, friendStatus, requestId, me, ... } | { notFound }
  joinFriend: name => call('friend:join', name),         // their game lets friends join -> { joined } | { needsGame }
  showProfile: name => call('people:show', name),
  friendRequests: () => call('people:requests'),
  userInfo: name => call('user:info', name),
  addFriend: name => call('friend:add', name),
  acceptFriend: id => call('friend:accept', id),
  declineFriend: id => call('friend:decline', id),
  removeFriend: name => call('friend:remove', name),
  openChat: name => call('messages:chat', name),

  // overlay + notification windows
  overlayHide: () => call('overlay:hide'),
  closeGame: id => call('app:close', id),        // end a running game (overlay)
  setConsole: on => call('console:set', on),     // console (big screen) mode
  padSeen: info => call('pad:seen', info),       // a non-XInput controller the window saw
  padGuide: () => call('pad:guide'),             // its guide / PS button
  notifMouse: inside => call('notif:mouse', inside),
  notifEmpty: () => call('notif:empty'),
  notifClick: action => call('notif:click', action),

  // the calling window itself (messages window titlebar)
  selfMin: () => call('self:min'),
  selfClose: () => call('self:close'),

  win: {
    drag: () => call('win:drag'),        // hold-to-move (see renderer/drag.js)
    dragEnd: () => call('win:dragEnd'),
    minimize: () => call('win:min'),
    close: force => call('win:close', force),
  },
  on: (event, cb) => {
    if (!EVENTS.includes(event)) return;
    ipcRenderer.on('hf:' + event, (_e, data) => cb(data));
  },
});
