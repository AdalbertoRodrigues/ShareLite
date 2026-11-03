// The login and invite code is shared with the desktop app (client/src/shared).
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const shared = path.resolve(__dirname, '../client/src/shared');
config.watchFolders = [...(config.watchFolders ?? []), shared];
module.exports = config;
