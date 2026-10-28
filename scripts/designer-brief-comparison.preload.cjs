// Prevent transitive dotenv loaders from reading the application's secrets.
// Only the runner reads configuration; its child receives the selected model in memory.
const fs = require('node:fs');
const path = require('node:path');
const dotenv = file => /^\.env(?:\.|$)/i.test(path.basename(String(file)));
const exists = fs.existsSync;
fs.existsSync = function(file) { return dotenv(file) ? false : exists.call(this, file); };
for (const method of ['readFileSync', 'readFile', 'openSync', 'open']) {
  const original = fs[method];
  fs[method] = function(file, ...args) { if (dotenv(file)) throw Error('COMPARISON_DOTENV_READ_FORBIDDEN'); return original.call(this, file, ...args); };
}
for (const method of ['readFile', 'open']) {
  const original = fs.promises[method];
  fs.promises[method] = function(file, ...args) { if (dotenv(file)) return Promise.reject(Error('COMPARISON_DOTENV_READ_FORBIDDEN')); return original.call(this, file, ...args); };
}
require('node:module').syncBuiltinESMExports();
