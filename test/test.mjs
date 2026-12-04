// Runs the real script against made-up Claude Code folders that mimic different setups.
//   node test/test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'wrapped.mjs');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-test-'));
let n = 0, failed = 0;

const at = (y, mo, d, h = 12, mi = 0, s = 0) => new Date(y, mo - 1, d, h, mi, s).toISOString();
const user = (text, ts, extra = {}) => ({ type: 'user', sessionId: 's1', timestamp: ts, origin: { kind: 'human' }, message: { role: 'user', content: text }, ...extra });
const asst = (id, ts, content, usage = { input_tokens: 10, output_tokens: 100, cache_read_input_tokens: 1000, cache_creation_input_tokens: 50 }) =>
  ({ type: 'assistant', sessionId: 's1', timestamp: ts, message: { id, model: 'claude-opus-5-5', role: 'assistant', content, usage } });

function setup({ sessions, history, raw } = {}) {
  const dir = path.join(TMP, 'case' + ++n);
  fs.mkdirSync(dir, { recursive: true });
  if (sessions) Object.entries(sessions).forEach(([name, lines]) => {
    const f = path.join(dir, 'projects', name);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n'));
  });
  if (raw) Object.entries(raw).forEach(([name, data]) => { const f = path.join(dir, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); });
  if (history) fs.writeFileSync(path.join(dir, 'history.jsonl'), history.map((h) => JSON.stringify(h)).join('\n'));
  return dir;
}
function run(dir, args) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { env: { ...process.env, CLAUDE_CONFIG_DIR: dir }, cwd: fs.existsSync(dir) ? dir : TMP, encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
function stats(dir, year = 2026) {
  const file = path.join(dir, 'stats.json'), r = run(dir, ['stats', '--year', String(year), '--out', file]);
  assert.equal(r.code, 0, r.err);
  return { s: JSON.parse(fs.readFileSync(file, 'utf8')), file, out: r.out };
}
function build(dir, file, extra = []) {
  const html = path.join(dir, 'out.html'), r = run(dir, ['build', '--stats', file, '--out', html, '--no-open', ...extra]);
  assert.equal(r.code, 0, r.err);
  const code = r.out.match(/#([A-Za-z0-9_-]+)\s*$/m)[1];
  return { html: fs.readFileSync(html, 'utf8'), shared: JSON.parse(zlib.inflateRawSync(Buffer.from(code, 'base64url')).toString()), code };
}
function test(name, fn) {
  try { fn(); console.log('  ok  ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + String(e.message).split('\n').join('\n      ')); }
}

test('no Claude folder at all: clear message, no crash', () => {
  const r = run(path.join(TMP, 'missing'), ['--year', '2026', '--no-open']);
  assert.equal(r.code, 1); assert.match(r.err, /No Claude Code activity found for 2026/);
});
test('empty projects folder and empty files', () => {
  const r = run(setup({ sessions: { 'p/empty.jsonl': [] } }), ['stats', '--year', '2026']);
  assert.equal(r.code, 1); assert.match(r.err, /No Claude Code activity/);
});
test('history only (session logs already cleaned up)', () => {
  const dir = setup({ history: [{ display: 'please fix the tests', timestamp: Date.parse(at(2026, 3, 1, 9)), sessionId: 'a' }, { display: 'thanks', timestamp: Date.parse(at(2026, 3, 2, 23)), sessionId: 'a' }, { display: '/clear', timestamp: Date.parse(at(2026, 3, 2, 23, 5)), sessionId: 'a' }] });
  const { s, file } = stats(dir);
  assert.equal(s.prompts, 3); assert.equal(s.tok.out, 0); assert.equal(s.man.please, 1); assert.equal(s.man.thanks, 1); assert.equal(s.streak, 2);
  assert.equal(s.hours[9], 1); assert.equal(s.hours[23], 2);
  build(dir, file);
});
test('session logs only, no history file', () => {
  const { s } = stats(setup({ sessions: { 'p/a.jsonl': [user('hello there', at(2026, 5, 5, 10)), asst('m1', at(2026, 5, 5, 10, 0, 5), [{ type: 'text', text: 'hi' }])] } }));
  assert.equal(s.prompts, 1); assert.equal(s.tok.out, 100); assert.equal(s.tok.cr, 1000); assert.deepEqual(s.models[0], ['opus', 100]);
});
test('automated prompts are not counted as yours', () => {
  const t = at(2026, 5, 5, 10);
  const { s } = stats(setup({ sessions: { 'p/a.jsonl': [
    user('real one', t),
    user('sdk injected ' + 'word '.repeat(500), t, { origin: undefined, promptSource: 'sdk' }),
    user('<task-notification>done</task-notification>', t, { origin: { kind: 'task-notification' }, promptSource: 'system' }),
    user('<command-name>/x</command-name>', t, { origin: undefined }),
    user('meta', t, { isMeta: true }), user('subagent', t, { isSidechain: true }),
    { type: 'user', sessionId: 's1', timestamp: t, message: { content: [{ type: 'tool_result', content: 'x' }] } },
  ] } }));
  assert.equal(s.prompts, 1); assert.equal(s.words, 2);
});
test('older log format without origin fields still counts prompts', () => {
  const { s } = stats(setup({ sessions: { 'p/a.jsonl': [{ type: 'user', sessionId: 'old', timestamp: at(2026, 2, 2, 8), message: { role: 'user', content: 'old style prompt' } },
    { type: 'user', sessionId: 'old', timestamp: at(2026, 2, 2, 8, 1), message: { role: 'user', content: [{ type: 'text', text: 'list style prompt' }] } }] } }));
  assert.equal(s.prompts, 2);
});
test('corrupt, truncated and binary lines are skipped', () => {
  const { s } = stats(setup({ sessions: { 'p/a.jsonl': ['{"type":"user","message":', 'not json at all', '', '{"type":"user"}', '{"type":"user","timestamp":"garbage","message":{"content":"x"}}', '\u0000\u0001\u0002"type":"user"', user('survivor', at(2026, 6, 1))] },
    raw: { 'projects/p/b.jsonl': Buffer.from([0xff, 0xfe, 0x00, 0x22, 0x74, 0x79]) } }));
  assert.equal(s.prompts, 1);
});
test('a 6 MB single line does not break the scan', () => {
  const { s } = stats(setup({ sessions: { 'p/a.jsonl': [{ type: 'api-request-blob', blob: 'x'.repeat(6e6) }, user('after the blob', at(2026, 6, 1))] } }));
  assert.equal(s.prompts, 1);
});
test('token usage is counted once per message, not once per log line', () => {
  const t = at(2026, 6, 1);
  const { s } = stats(setup({ sessions: { 'p/a.jsonl': [user('go', t), asst('same', t, [{ type: 'thinking', thinking: '' }]), asst('same', t, [{ type: 'text', text: 'a' }]), asst('same', t, [{ type: 'tool_use', name: 'Bash', input: {} }]), asst('other', t, [{ type: 'text', text: 'b' }])] } }));
  assert.equal(s.tok.out, 200); assert.equal(s.tools[0][0], 'Bash');
});
test('only the requested year is counted, and other years work with --year', () => {
  const dir = setup({ sessions: { 'p/a.jsonl': [user('last year', at(2025, 12, 31, 23, 59)), user('this year', at(2026, 1, 1, 0, 1)), user('next year', at(2027, 1, 1, 0, 1))] } });
  assert.equal(stats(dir, 2026).s.prompts, 1); assert.equal(stats(dir, 2025).s.prompts, 1);
  assert.equal(stats(dir, 2026).s.heat.length, 365);
  const leap = setup({ sessions: { 'p/a.jsonl': [user('leap day', at(2024, 2, 29))] } });
  const l = stats(leap, 2024).s; assert.equal(l.heat.length, 366); assert.equal(l.heat[59], '1');
});
test('manners, interruptions, refusals, "absolutely right" and lines written', () => {
  const t = (m) => at(2026, 4, 4, 10, m);
  const { s } = stats(setup({ sessions: { 'p/a.jsonl': [
    user('please please help, thanks', t(0)), user('no that is wrong, wtf', t(1)), user('WHY IS THIS STILL BROKEN', t(2)), user('sorry my bad', t(3)),
    user('[Request interrupted by user]', t(4)), user('[Request interrupted by user for tool use]', t(5)),
    { type: 'user', sessionId: 's1', timestamp: t(6), toolDenialKind: 'user-rejected', message: { content: [{ type: 'tool_result', content: 'no' }] } },
    asst('m1', t(7), [{ type: 'text', text: "You're absolutely right! Let me fix that." }, { type: 'tool_use', name: 'Write', input: { content: 'a\nb\nc' } }]),
    asst('m2', t(8), [{ type: 'text', text: 'You’re right, sorry.' }, { type: 'tool_use', name: 'Edit', input: { new_string: 'x\ny' } }]),
  ] } }));
  assert.deepEqual(s.man, { please: 2, thanks: 1, sorry: 2, swear: 1, caps: 1, nope: 2 });
  assert.equal(s.interrupts, 2); assert.equal(s.rejected, 1); assert.equal(s.right, 2); assert.equal(s.lines, 5); assert.equal(s.prompts, 4);
});
test('repeats, resumed sessions and history overlap are each counted exactly once', () => {
  const t = (m) => at(2026, 8, 1, 9, m), ms = (m) => Date.parse(t(m));
  const a = user('continue', t(1), { uuid: 'u1' }), b = user('continue', t(2), { uuid: 'u2' }), c = user('continue', t(3), { uuid: 'u3' });
  const { s } = stats(setup({ sessions: { 'p/first.jsonl': [a, b], 'p/resumed.jsonl': [a, b, c] },
    history: [{ display: 'continue', timestamp: ms(1), sessionId: 's1' }, { display: 'continue', timestamp: ms(2), sessionId: 's1' },
      { display: 'continue', timestamp: ms(10), sessionId: 'gone' }, { display: 'continue', timestamp: ms(11), sessionId: 'gone' }] }));
  assert.equal(s.prompts, 5);
});
test('streak, longest gap, busiest day and latest night', () => {
  const p = [[3, 1], [3, 2], [3, 3], [3, 10], [3, 10], [3, 10], [4, 20]].map(([m, d], i) => user('p' + i, at(2026, m, d, 14, i)));
  p.push(user('late one', at(2026, 3, 3, 3, 30)));
  const { s } = stats(setup({ sessions: { 'p/a.jsonl': p } }));
  assert.equal(s.streak, 3); assert.equal(s.gap, 40); assert.deepEqual(s.busiest, ['2026-03-10', 3]); assert.deepEqual(s.latest.slice(0, 2), [3, 30]);
  assert.equal(s.activeDays, 5);
});
test('prompt text and secrets never reach the share link or the printed summary', () => {
  const secret = 'FAKE-KEY-SECRET123', lines = [1, 2, 3, 4].map((i) => user(`deploy using ${secret} right now`, at(2026, 7, i)));
  const dir = setup({ sessions: { 'p/a.jsonl': lines } }), { s, file, out } = stats(dir), b = build(dir, file, ['--name', 'Sam']);
  assert.ok(!out.includes(secret) && !out.includes('deploy using'), 'summary leaked prompt text');
  assert.ok(!JSON.stringify(b.shared).includes('deploy') && !JSON.stringify(b.shared).includes('SECRET'), 'share link leaked prompt text');
  assert.equal(b.shared.priv, undefined); assert.equal(b.shared.meta, undefined); assert.equal(b.shared.n, 'Sam'); assert.equal(b.shared.prompts, 4);
  assert.ok(!JSON.stringify(s.priv.phrases).includes(secret), 'a secret was picked as a catchphrase');
});
test('hostile name and roasts cannot break out of the page', () => {
  const dir = setup({ sessions: { 'p/a.jsonl': [user('hi', at(2026, 7, 1))] } }), { file } = stats(dir);
  fs.writeFileSync(path.join(dir, 'r.json'), JSON.stringify({ tokens: '</script><script>alert(1)</script>' }));
  const b = build(dir, file, ['--name', '</script><img src=x onerror=alert(1)>', '--roasts', path.join(dir, 'r.json')]);
  assert.equal((b.html.match(/<\/script>/g) || []).length, 2, 'injected text closed a script tag');
  assert.ok(!b.html.includes('<img src=x'));
  assert.equal(b.shared.r.tokens.includes('alert'), true); // carried as data, escaped when drawn
});
test('one command does scan and build together', () => {
  const dir = setup({ sessions: { 'p/a.jsonl': [user('hi', at(2026, 7, 1))] } }), r = run(dir, ['--year', '2026', '--no-open']);
  assert.equal(r.code, 0, r.err); assert.ok(fs.existsSync(path.join(dir, 'claude-wrapped-2026.html'))); assert.match(r.out, /Share link: https:\/\//);
});
test('one-step run with --out and --stats keeps the story and the stats apart', () => {
  const dir = setup({ sessions: { 'p/a.jsonl': [user('hi', at(2026, 7, 1))] } }), html = path.join(dir, 'story.html'), st = path.join(dir, 'st.json');
  const r = run(dir, ['--year', '2026', '--no-open', '--out', html, '--stats', st]);
  assert.equal(r.code, 0, r.err); assert.ok(fs.readFileSync(html, 'utf8').startsWith('<!doctype html>')); assert.equal(JSON.parse(fs.readFileSync(st, 'utf8')).prompts, 1);
});
test('bad --year is rejected', () => { assert.equal(run(setup({}), ['--year', 'abc']).code, 1); });
test('the script has no network or shell code', () => {
  const src = fs.readFileSync(SCRIPT, 'utf8');
  assert.ok(!/\bfetch\(|node:https?|node:net|node:dgram|node:tls|\beval\(|new Function|\bexec\(|\bspawn\(/.test(src));
  assert.equal((src.match(/^import .*$/gm) || []).length, 7);
});

// ---------- safety: what a run touches, proven by watching it ----------
const REPO = path.join(path.dirname(SCRIPT), '..');
const real = (p) => { if (String(p).startsWith('file:')) p = fileURLToPath(p); try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
const within = (p, dir) => real(p) === real(dir) || real(p).startsWith(real(dir) + path.sep);

test('watched run: no network, no secrets read, one file written, nothing started but your browser', () => {
  // A pretend home folder full of things a malicious tool would want.
  const home = path.join(TMP, 'home' + ++n), claude = path.join(home, '.claude'), work = path.join(home, 'work'), log = path.join(TMP, 'watch' + n + '.txt');
  const decoys = { '.ssh/id_rsa': 'DECOY-SSH-KEY', '.aws/credentials': 'DECOY-AWS-KEY', '.env': 'DECOY-DOTENV', '.claude.json': 'DECOY-CLAUDE-JSON',
    '.claude/.credentials.json': 'DECOY-CLAUDE-LOGIN', '.claude/settings.json': 'DECOY-SETTINGS', '.claude/projects/p/notes.txt': 'DECOY-NOT-A-LOG', 'work/.env': 'DECOY-PROJECT-ENV' };
  for (const [f, text] of Object.entries(decoys)) { fs.mkdirSync(path.dirname(path.join(home, f)), { recursive: true }); fs.writeFileSync(path.join(home, f), text); }
  fs.writeFileSync(path.join(claude, 'projects', 'p', 'a.jsonl'), [user('please fix it', at(2026, 7, 1)), asst('m1', at(2026, 7, 1, 12, 1), [{ type: 'text', text: 'ok' }])].map((l) => JSON.stringify(l)).join('\n'));
  fs.writeFileSync(path.join(claude, 'history.jsonl'), JSON.stringify({ display: 'hello again', timestamp: +new Date(at(2026, 7, 2)), project: '/x' }));
  const before = fs.readdirSync(work).sort();

  const r = spawnSync(process.execPath, ['--require', path.join(REPO, 'test', 'watch.cjs'), SCRIPT, '--year', '2026', '--name', 'Sam'], { cwd: work, encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: claude, CW_WATCH: log, ANTHROPIC_API_KEY: 'DECOY-ENV-KEY', GITHUB_TOKEN: 'DECOY-ENV-TOKEN' } });
  assert.equal(r.status, 0, r.stderr);
  const seen = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => l.split('\t')), of = (kind) => seen.filter((l) => l[0] === kind).map((l) => l[1]);
  const story = path.join(work, 'claude-wrapped-2026.html');

  assert.deepEqual(of('net'), [], 'the script tried to use the network');
  for (const f of of('read')) assert.ok(within(f, path.join(claude, 'projects')) || real(f) === real(path.join(claude, 'history.jsonl')) || within(f, REPO) || real(f) === real(story), 'read something it should not: ' + f); // (writing the story opens it)
  assert.ok(!of('read').some((f) => /credentials|settings|id_rsa|\.env|notes\.txt|\.claude\.json/.test(f)), 'opened a decoy secret');
  assert.deepEqual([...new Set(of('write').map(real))], [real(story)], 'wrote something other than the story');
  assert.equal(of('run').length, 1, 'started more than one program'); assert.ok(of('run')[0].endsWith(story) || real(of('run')[0].split(' ').pop()) === real(story), 'opened something other than the story: ' + of('run')[0]);
  assert.deepEqual(fs.readdirSync(work).filter((f) => !before.includes(f)), ['claude-wrapped-2026.html']);
  const made = fs.readFileSync(story, 'utf8') + r.stdout + r.stderr;
  assert.ok(!/DECOY/.test(made), 'a decoy secret ended up in the output');
  if (process.platform !== 'win32') assert.equal(fs.statSync(story).mode & 0o077, 0, 'the story is readable by other users of this computer');
});
test('the stats file is private and is not written through a planted link', () => {
  if (process.platform === 'win32') return;
  const dir = setup({ sessions: { 'p/a.jsonl': [user('hi', at(2026, 7, 1))] } }), target = path.join(dir, 'victim.txt'), link = path.join(dir, 'stats.json');
  fs.writeFileSync(target, 'do not overwrite me'); fs.symlinkSync(target, link);
  assert.equal(run(dir, ['stats', '--year', '2026', '--out', link]).code, 0);
  assert.equal(fs.readFileSync(target, 'utf8'), 'do not overwrite me'); assert.ok(!fs.lstatSync(link).isSymbolicLink());
  assert.equal(fs.statSync(link).mode & 0o077, 0);
});
test('the page cannot phone home: locked-down policy, no network code, no outside resources', () => {
  const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8').replace(/base64,[A-Za-z0-9+/=]{200,}/g, 'base64,FONT');
  assert.ok(html.includes(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src blob: data:; font-src data:; base-uri 'none'; form-action 'none'">`), 'the Content-Security-Policy changed');
  assert.ok(!/\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|importScripts|\bimport\(|\beval\(|new Function|document\.write|document\.cookie|window\.open|postMessage|<iframe|<img|<script[^>]+src|<form[^>]+action/.test(html), 'network or risky code in the page');
  const urls = [...new Set(html.match(/https?:\/\/[^\s"'<>`)]+/g))].filter((u) => !u.includes('…')).sort();
  assert.deepEqual(urls, ['http://www.w3.org/2000/svg', 'https://github.com/sbrick26', 'https://github.com/sbrick26/claude-wrapped', 'https://imsway.dev',
    'https://sbrick26.github.io/claude-wrapped/', 'https://www.linkedin.com/in/swayam-barik/', 'https://x.com/sway__ai'], 'an address was added to the page');
  assert.equal((html.match(/target="_blank"/g) || []).length, (html.match(/target="_blank" rel="noopener noreferrer"/g) || []).length);
});
test('nothing is installed: no dependencies and no install scripts', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
  for (const k of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'bundledDependencies', 'scripts']) assert.equal(pkg[k], undefined, 'package.json gained ' + k);
  assert.deepEqual(Object.keys(pkg.bin), ['claude-wrapped']);
  assert.ok(!fs.existsSync(path.join(REPO, 'node_modules')) && !fs.existsSync(path.join(REPO, 'package-lock.json')));
});

// ---------- the page itself: cards and head to head ----------
// The card code from index.html runs here with a stand-in for the browser's text measuring,
// so every card and every head-to-head pairing can be checked without opening a browser.
const PAGE = fs.readFileSync(path.join(path.dirname(SCRIPT), '..', 'index.html'), 'utf8');
const cardCode = PAGE.slice(PAGE.indexOf("'use strict';"), PAGE.indexOf('// ---------- story player ----------'));
const fakeCanvas = { font: '', measureText(t) { return { width: String(t).length * (parseFloat(this.font.match(/([\d.]+)px/)?.[1]) || 16) * 0.5 }; } };
const page = vm.runInNewContext(cardCode + '\n;({ clean, decode, versus, frame, STYLES, C, cards: [intro, tokens, manners, right, trust, clockCard, streak, phrases, delegate, animal, (s) => summary(s, "https://example.test/")] })', {
  document: { head: { appendChild() {} }, createElement: () => ({ getContext: () => fakeCanvas }), fonts: { load: async () => {} } },
  atob, Blob, DecompressionStream, Uint8Array, console,
});
const hasRawInflate = (() => { try { new DecompressionStream('deflate-raw'); return true; } catch { return false; } })();
async function testAsync(name, fn) {
  try { await fn(); console.log('  ok  ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + String(e.message).split('\n').join('\n      ')); }
}
// A card is sound when it is one closed SVG with no broken numbers and nothing unescaped inside it.
function sound(card, label) {
  const svg = page.frame(card);
  assert.ok(svg.startsWith('<svg') && svg.endsWith('</svg>'), label + ': not one svg');
  assert.ok(!/NaN|undefined|Infinity|\[object/.test(svg.replace(/@font-face[^}]*}/g, '')), label + ': broken value in ' + (svg.match(/.{40}(NaN|undefined|Infinity|\[object).{40}/) || [''])[0]);
  for (const tag of ['text', 'g', 'filter', 'pattern', 'defs']) assert.equal((svg.match(new RegExp('<' + tag + '[ >]', 'g')) || []).length, (svg.match(new RegExp('</' + tag + '>', 'g')) || []).length, label + ': unbalanced <' + tag + '>');
  assert.ok(!/<script|<img|<b[ >]|<i>|<svg\/|<\/text><script/i.test(svg), label + ': markup leaked in'); // hostile text must arrive escaped, as text
  assert.equal(card.orb.length, 4); assert.ok(card.orb.slice(0, 3).every(Number.isFinite), label + ': dot position');
  return svg;
}
const heat = (f) => Array.from({ length: 365 }, (_, i) => f(i).toString(36)).join('');
const PROFILES = {
  empty: {},
  oneDay: { y: 2026, n: 'Uno', prompts: 1, words: 2, sessions: 1, activeDays: 1, streak: 1, heat: heat((i) => (i === 40 ? 1 : 0)), hours: Object.assign(Array(24).fill(0), { 9: 1 }), tok: { in: 5, out: 40, cr: 0, cw: 0 }, score: 50, animal: 'octopus' },
  historyOnly: { y: 2026, n: 'Ghost', prompts: 240, words: 3100, sessions: 20, activeDays: 30, streak: 6, gap: 80, hours: Array(24).fill(10), score: 71, animal: 'retriever', man: { please: 60, thanks: 20 } },
  typical: { y: 2026, n: 'Sam', prompts: 4210, words: 96000, sessions: 610, activeDays: 201, streak: 23, gap: 9, heat: heat((i) => i % 20), hours: Array.from({ length: 24 }, (_, h) => h * 13 % 97), latest: [3, 47, 2], busiest: ['2026-03-14', 188],
    tok: { in: 4e5, out: 2.1e7, cr: 6.8e9, cw: 9e7 }, man: { please: 412, thanks: 96, sorry: 12, swear: 41, caps: 9, nope: 133 }, score: 66, right: 318, interrupts: 207, rejected: 64, lines: 84210, marathon: 412, models: [['opus', 9]], tools: [['Bash', 9]], animal: 'raccoon' },
  huge: { y: 2026, n: 'Moby', prompts: 9e8, words: 9e11, sessions: 4e6, activeDays: 366, streak: 366, gap: 0, heat: heat(() => 35), hours: Array(24).fill(9e7), latest: [4, 59, 6], busiest: ['2026-12-31', 9e6],
    tok: { in: 1e15, out: 1e15, cr: 1e15, cw: 1e15 }, man: { please: 9e8, thanks: 9e8, sorry: 9e8, swear: 9e8, caps: 9e8, nope: 9e8 }, score: 100, right: 9e8, interrupts: 9e8, rejected: 9e8, lines: 9e12, marathon: 5e5, models: [['opus', 1]], tools: [['x'.repeat(60), 1]], animal: 'whale' },
  hostile: { y: 2026, n: '<script>alert(1)</script>', prompts: 50, words: 400, sessions: 5, activeDays: 4, streak: 2, hours: Array(24).fill(2), tok: { in: 1, out: 900, cr: 5, cw: 5 }, score: 3, right: 2, animal: '__proto__',
    r: { tokens: '"><img src=x onerror=alert(1)>', animal: '</text><script>x</script>' }, tools: [['<b onload=x>', 3]], models: [['<svg/onload=1>', 2]], busiest: ['<i>', 3], heat: '<<<', latest: ['a', {}, -4] },
  longName: { y: 2026, n: 'Wolfeschlegelsteinhausenbergerdorff the Third of Somewhere', prompts: 800, words: 20000, sessions: 60, activeDays: 90, streak: 12, hours: Array(24).fill(30), tok: { in: 1e4, out: 3e6, cr: 2e8, cw: 1e6 }, score: 22, right: 40, interrupts: 3, rejected: 1, animal: 'badger' },
};

test('every card renders for every kind of user, in every style', () => {
  let count = 0;
  for (const style of Object.keys(page.STYLES)) {
    Object.assign(page.C, page.STYLES[style]);
    for (const [name, raw] of Object.entries(PROFILES)) {
      const s = page.clean(JSON.parse(JSON.stringify(raw)));
      for (const make of page.cards) { const card = make(s); if (card) { sound(card, `${style}/${name}/${card.id}`); count++; } }
    }
  }
  Object.assign(page.C, page.STYLES.Clay);
  assert.ok(count >= 3 * 7 * 8, 'only ' + count + ' cards rendered');
});
test('head to head: every pairing renders, in both orders, in every style', () => {
  const names = Object.keys(PROFILES); let count = 0;
  for (const style of Object.keys(page.STYLES)) {
    Object.assign(page.C, page.STYLES[style]);
    for (const x of names) for (const y of names) {
      const a = page.clean(JSON.parse(JSON.stringify(PROFILES[x]))), b = page.clean(JSON.parse(JSON.stringify(PROFILES[y])));
      const svg = sound(page.versus(a, b), `${style}/${x} vs ${y}`); count++;
      if (x === y) assert.match(svg, /A dead heat/, x + ' against itself should tie');
    }
  }
  Object.assign(page.C, page.STYLES.Clay);
  assert.equal(count, 3 * names.length ** 2);
});
test('head to head: the verdict follows the rows', () => {
  const a = page.clean({ n: 'Ana', prompts: 100, score: 80, streak: 9, right: 5, interrupts: 4, tok: { out: 9e6 }, hours: Object.assign(Array(24).fill(0), { 1: 50, 14: 50 }) });
  const b = page.clean({ n: 'Bo', prompts: 10, score: 20, streak: 2, right: 1, interrupts: 1, tok: { out: 1e6 }, hours: Object.assign(Array(24).fill(0), { 14: 10 }) });
  assert.match(page.frame(page.versus(a, b)), /Ana takes it, 7 rows to 0/);
  assert.match(page.frame(page.versus(b, a)), /Ana takes it, 7 rows to 0/);
  const c = page.clean({ ...JSON.parse(JSON.stringify(a)), n: 'Cy', prompts: 5, score: 10, streak: 1 }); // Ana leads 3 rows, Cy leads after midnight, 3 tie
  assert.match(page.frame(page.versus(c, a)), /Ana takes it, 3 rows to 1/);
  assert.match(page.frame(page.versus(page.clean({}), page.clean({}))), /A dead heat/);
  assert.match(page.frame(page.versus(page.clean({ prompts: 2 }), page.clean({}))), /You take it/);
  assert.match(page.frame(page.versus(page.clean({}), page.clean({ prompts: 2 }))), /They take it/);
});
await testAsync('head to head: two real share links decode in the page and meet on one card', async () => {
  if (!hasRawInflate) { console.log('      (skipped the in-page decoder: this Node cannot inflate raw deflate; browsers can)'); }
  const mk = (who, word, n) => {
    const dir = setup({ sessions: { 'p/a.jsonl': Array.from({ length: n }, (_, i) => [user(`${word} fix it SECRET-${who}-${i}`, at(2026, 4, 1 + (i % 20), 1 + (i % 20)), { uuid: who + i }), asst(who + i, at(2026, 4, 1 + (i % 20), 1 + (i % 20), 1), [{ type: 'text', text: 'ok' }])]).flat() } });
    return build(dir, stats(dir).file, ['--name', who]);
  };
  const A = mk('Ana', 'please', 30), B = mk('Bo', 'no, wrong', 12);
  const link = `https://example.test/#${A.code}.${B.code}`;
  assert.ok(!/SECRET/.test(link) && !A.shared.priv && !B.shared.priv, 'private text in a head-to-head link');
  const [ca, cb] = link.split('#')[1].split('.');
  const a = hasRawInflate ? await page.decode(ca) : page.clean(A.shared), b = hasRawInflate ? await page.decode(cb) : page.clean(B.shared);
  assert.equal(a.n, 'Ana'); assert.equal(b.n, 'Bo'); assert.equal(a.prompts, 30); assert.equal(b.prompts, 12);
  assert.ok(a.score > b.score, 'the polite one should outscore the blunt one');
  const svg = sound(page.versus(a, b), 'Ana vs Bo');
  assert.match(svg, />Ana</); assert.match(svg, />Bo</); assert.match(svg, /Ana takes it/);
});
await testAsync('head to head: a bad or oversized friend link is refused', async () => {
  for (const bad of ['', 'short', 'not a link!', '../../etc/passwd', 'a'.repeat(9000)]) await assert.rejects(page.decode(bad), /share link/, 'accepted ' + bad.slice(0, 20));
  if (!hasRawInflate) return;
  await assert.rejects(page.decode(zlib.deflateRawSync(Buffer.from('not json at all')).toString('base64url')));
  await assert.rejects(page.decode('QUJDREVGR0hJSktMTU5PUA')); // valid characters, not compressed data
  await assert.rejects(page.decode(zlib.deflateRawSync(Buffer.from(JSON.stringify({ n: 'x'.repeat(300000) }))).toString('base64url')), /too large/);
  const odd = await page.decode(zlib.deflateRawSync(Buffer.from('[1,2,3]')).toString('base64url')); // wrong shape becomes an empty profile, not a crash
  assert.equal(odd.prompts, 0); sound(page.versus(odd, odd), 'odd');
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
