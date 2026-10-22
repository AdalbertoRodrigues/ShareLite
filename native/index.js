'use strict';
// Loader for the native audio addon. Pass an explicit path when the binary
// lives outside this package (e.g. the packaged app's resources folder).
const path = require('node:path');

let binding = null;

function load(binaryPath) {
  if (!binding) {
    binding = require(binaryPath || path.join(__dirname, 'build', 'Release', 'sharelite_audio.node'));
  }
  return binding;
}

module.exports = { load };
