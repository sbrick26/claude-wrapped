// A watcher for the tests, loaded before the real script:
//   CW_WATCH=log.txt node --require ./test/watch.cjs scripts/wrapped.mjs
// It blocks every way out to the network, stops programs from being started, and writes down
// each file the script reads or writes, so the tests can prove what a run does and does not touch.
const fs = require('node:fs');
const LOG = process.env.CW_WATCH ? fs.openSync(process.env.CW_WATCH, 'a') : null; // opened before anything is watched
const note = (kind, what) => { if (LOG !== null) fs.writeSync(LOG, kind + '\t' + what + '\n'); };

// Network: any attempt is written down and refused.
const refuse = (name) => function () { note('net', name); throw new Error('Network use blocked by the test watcher: ' + name); };
const NET = { net: ['connect', 'createConnection', 'createServer'], http: ['request', 'get'], https: ['request', 'get'], http2: ['connect'], tls: ['connect'], dgram: ['createSocket'], dns: ['lookup', 'resolve'] };
for (const [mod, names] of Object.entries(NET)) { const m = require('node:' + mod); for (const name of names) m[name] = refuse(mod + '.' + name); }
require('node:net').Socket.prototype.connect = refuse('net.Socket.connect');
for (const name of ['fetch', 'WebSocket', 'EventSource']) if (name in globalThis) globalThis[name] = refuse(name);

// Programs: written down, never started (so the tests do not open a browser).
const cp = require('node:child_process');
for (const name of ['exec', 'execSync', 'execFile', 'execFileSync', 'spawn', 'spawnSync', 'fork']) cp[name] = (bin, args) => { note('run', [bin].concat(Array.isArray(args) ? args : []).join(' ')); };

// Files: written down, then allowed.
const READS = ['readFileSync', 'readFile', 'readdirSync', 'readdir', 'createReadStream', 'openSync', 'open', 'opendirSync'];
const WRITES = ['writeFileSync', 'writeFile', 'appendFileSync', 'appendFile', 'createWriteStream', 'unlinkSync', 'rmSync', 'renameSync', 'mkdirSync', 'copyFileSync', 'symlinkSync'];
for (const [kind, names] of [['read', READS], ['write', WRITES]]) for (const name of names) {
  const real = fs[name];
  fs[name] = function (file, ...rest) { note(kind, String(file)); return real.call(this, file, ...rest); };
}

require('node:module').syncBuiltinESMExports(); // so `import { execFile } from 'node:child_process'` gets the watched version too
