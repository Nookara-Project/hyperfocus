'use strict';
// Which OS we're on, in one place. Every macOS branch in the launcher hangs off IS_MAC;
// Linux has its own (lib/linux.js). Windows keeps taking exactly the code it always has.
module.exports = { IS_MAC: process.platform === 'darwin', IS_WIN: process.platform === 'win32', IS_LINUX: process.platform === 'linux' };
