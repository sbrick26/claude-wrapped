// Runs the real script against made-up Claude Code folders that mimic different setups.
//   node test/test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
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

fs.rmSync(TMP, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
