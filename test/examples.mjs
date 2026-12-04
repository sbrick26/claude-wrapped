// Builds made-up Claude Code users end to end (fake logs -> real script -> real story) and a
// gallery page showing them side by side.
//   node test/examples.mjs            writes examples/gallery.html and one story per user
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'examples');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-examples-'));
const YEAR = 2026;

function rng(seed) { let a = seed; return () => ((a = Math.imul(a ^ (a >>> 15), a | 1), a ^= a + Math.imul(a ^ (a >>> 7), a | 61), (a ^ (a >>> 14)) >>> 0) / 4294967296); }
const days = (month, day, count, step = 1) => Array.from({ length: count }, (_, i) => { const d = new Date(YEAR, month - 1, day + i * step); return [d.getMonth() + 1, d.getDate()]; }).filter(() => true);
const pick = (r, list) => list[Math.floor(r() * list.length)];
const words = (r, n) => Array.from({ length: n }, () => pick(r, ['refactor', 'the', 'auth', 'module', 'so', 'tests', 'pass', 'and', 'check', 'logs', 'deploy', 'staging', 'build', 'fix', 'bug', 'in', 'parser', 'update', 'docs', 'schema'])).join(' ');

// Each user: which days, how many prompts a day, at what hours, what they say, and how Claude replies.
const USERS = [
  { name: 'Nia', about: 'Works after midnight, says please', expect: 'owl', days: days(1, 5, 120, 2), perDay: 9, hours: [0, 0, 1, 1, 2, 3, 23, 22], say: (r) => `please ${words(r, 8)}`, out: 4000, cache: 9e5, tools: ['Edit', 'Read'], right: 0.05 },
  { name: 'Bo', about: 'Up at dawn, short sessions', expect: 'rooster', days: days(2, 1, 150, 2), perDay: 6, hours: [5, 6, 6, 7, 7, 8], say: (r) => words(r, 10), out: 2500, cache: 4e5, tools: ['Read', 'Grep'], right: 0.03 },
  { name: 'Rex', about: 'Swears, shouts, says no a lot', expect: 'badger', days: days(3, 1, 80, 3), perDay: 12, hours: [10, 11, 14, 15, 16], say: (r) => pick(r, ['no that is wrong', 'wtf is this', 'STILL BROKEN FIX IT NOW PLEASE', 'try again', `${words(r, 6)}`, 'this is stupid']), out: 1500, cache: 3e5, tools: ['Edit'], right: 0.4, interrupt: 0.25, reject: 0.2 },
  { name: 'Goldie', about: 'Thanks Claude for everything', expect: 'retriever', days: days(1, 10, 100, 3), perDay: 7, hours: [9, 10, 11, 13, 14, 15], say: (r) => pick(r, [`please ${words(r, 6)} thank you`, 'thanks so much', `sorry, could you please ${words(r, 5)}`]), out: 3000, cache: 5e5, tools: ['Write'], right: 0.02 },
  { name: 'Newbie', about: 'Installed it last week, 3 prompts', expect: 'octopus', days: [[11, 28]], perDay: 3, hours: [15], say: () => 'how do i start', out: 300, cache: 2e3, tools: ['Read'], right: 0 },
  { name: 'Ghost', about: 'Session logs deleted, prompt history only', expect: null, days: days(4, 1, 60, 4), perDay: 5, hours: [12, 13, 20, 21], say: (r) => words(r, 12), historyOnly: true },
  { name: 'Moby', about: 'Enormous token use, every other day', expect: 'whale', days: days(1, 1, 165, 2), perDay: 28, hours: [9, 10, 11, 14, 15, 16, 20], say: (r) => words(r, 14), out: 9000, cache: 2.5e6, tools: ['Bash', 'Edit', 'Read', 'Agent'], right: 0.06, interrupt: 0.03 },
  { name: 'Pip', about: 'A brand-new session for every prompt', expect: 'squirrel', days: days(2, 3, 110, 2), perDay: 5, hours: [10, 12, 14, 16, 18], say: (r) => words(r, 9), out: 1200, cache: 1e5, tools: ['Read'], perPrompt: true, right: 0.02 },
  { name: 'Tolstoy', about: 'Every prompt is an essay', expect: 'elephant', days: days(3, 2, 70, 4), perDay: 3, hours: [10, 15, 19], say: (r) => words(r, 260), out: 5000, cache: 6e5, tools: ['Write', 'Edit'], right: 0.05 },
  { name: 'Rocky', about: 'Older log format, lives in the terminal', expect: 'raccoon', days: days(5, 1, 90, 2), perDay: 8, hours: [11, 13, 15, 17, 21], say: (r) => words(r, 11), out: 2000, cache: 3e5, tools: ['Bash', 'Bash', 'Bash', 'Bash', 'Read'], oldFormat: true, right: 0.04 },
  { name: 'Mittens', about: 'Three words in, a novel out', expect: 'cat', days: days(6, 1, 60, 3), perDay: 4, hours: [13, 14, 16], say: (r) => pick(r, ['do it', 'make it better', 'ship it']), out: 60000, cache: 8e5, tools: ['Write'], right: 0.01 },
  { name: 'Dana', about: 'A 75-day streak, steady hours', expect: 'beaver', days: days(8, 1, 75), perDay: 5, hours: [9, 11, 14, 16], say: (r) => words(r, 12), out: 2200, cache: 2e5, tools: ['Edit', 'Read'], right: 0.03 },
];

function makeLogs(u, seed) {
  const r = rng(seed), lines = {}, history = [];
  let msg = 0, sess = 0;
  for (const [mo, d] of u.days) {
    sess++;
    const dayHours = Array.from({ length: u.perDay }, () => pick(r, u.hours)).sort((a, b) => a - b);
    dayHours.forEach((h, i) => {
      if (u.perPrompt && i) sess++;
      const sid = `${u.name}-${sess}`, t = new Date(YEAR, mo - 1, d, h, i * 3 + Math.floor(r() * 2), Math.floor(r() * 50)), text = u.say(r);
      if (u.historyOnly) { history.push({ display: text, timestamp: t.getTime(), sessionId: sid, project: '/x' }); return; }
      const file = `proj/${sid}.jsonl`, L = (lines[file] ||= []), ts = (plus) => new Date(t.getTime() + plus * 1000).toISOString();
      const base = u.oldFormat ? {} : { origin: { kind: 'human' }, promptSource: 'typed', uuid: `u${msg}` };
      L.push({ type: 'user', sessionId: sid, timestamp: ts(0), message: { role: 'user', content: u.oldFormat ? [{ type: 'text', text }] : text }, ...base });
      if (u.interrupt && r() < u.interrupt) L.push({ type: 'user', sessionId: sid, timestamp: ts(20), message: { role: 'user', content: '[Request interrupted by user]' } });
      if (u.reject && r() < u.reject) L.push({ type: 'user', sessionId: sid, timestamp: ts(25), toolDenialKind: 'user-rejected', message: { role: 'user', content: [{ type: 'tool_result', content: 'rejected' }] } });
      const content = [{ type: 'text', text: r() < (u.right || 0) ? "You're absolutely right! Fixing it." : 'Done.' }, { type: 'tool_use', name: pick(r, u.tools), input: { content: 'line\n'.repeat(1 + Math.floor(r() * 40)), new_string: 'x\ny' } }];
      const usage = { input_tokens: 40, output_tokens: Math.round(u.out * (0.5 + r())), cache_read_input_tokens: Math.round(u.cache * (0.5 + r())), cache_creation_input_tokens: Math.round(u.cache * 0.02) };
      // Real logs repeat the same usage on each content block's line; the script must count it once.
      content.forEach((block, k) => L.push({ type: 'assistant', sessionId: sid, timestamp: ts(40 + k), message: { id: `m${msg}`, model: pick(r, ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5']), role: 'assistant', content: [block], usage } }));
      L.push({ type: 'user', sessionId: sid, timestamp: ts(60), origin: { kind: 'task-notification' }, promptSource: 'system', message: { role: 'user', content: '<task-notification>background job finished</task-notification>' } });
      msg++;
    });
  }
  return { lines, history };
}

fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
const gallery = []; let bad = 0;
console.log(['user', 'prompts', 'tokens', 'manners', 'streak', 'animal', 'expected', ''].join('\t'));
USERS.forEach((u, i) => {
  const dir = path.join(TMP, u.name), { lines, history } = makeLogs(u, 1000 + i);
  for (const [f, L] of Object.entries(lines)) { const p = path.join(dir, 'projects', f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, L.map((l) => JSON.stringify(l)).join('\n')); }
  fs.mkdirSync(dir, { recursive: true });
  if (history.length) fs.writeFileSync(path.join(dir, 'history.jsonl'), history.map((h) => JSON.stringify(h)).join('\n'));
  const statsFile = path.join(dir, 'stats.json'), html = path.join(OUT, `${u.name.toLowerCase()}.html`);
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'wrapped.mjs'), '--year', String(YEAR), '--stats', statsFile, '--name', u.name, '--out', html, '--no-open'], { env: { ...process.env, CLAUDE_CONFIG_DIR: dir }, encoding: 'utf8' });
  if (r.status !== 0) { bad++; console.log(`${u.name}\tFAILED: ${r.stderr.trim()}`); return; }
  const s = JSON.parse(fs.readFileSync(statsFile, 'utf8')), expectedPrompts = u.days.length * u.perDay;
  const ok = s.prompts === expectedPrompts && (!u.expect || s.animal === u.expect);
  if (!ok) bad++;
  console.log([u.name, `${s.prompts}/${expectedPrompts}`, s.tok.in + s.tok.out + s.tok.cr + s.tok.cw, s.score, s.streak, s.animal, u.expect || 'any', ok ? 'ok' : 'MISMATCH'].join('\t'));
  delete s.priv; s.n = u.name;
  gallery.push({ about: u.about, stats: s });
});

// Optional: put a real stats file first in the gallery (stays on this machine; examples/ is git-ignored).
const mine = process.argv[2];
if (mine && fs.existsSync(mine)) { const s = JSON.parse(fs.readFileSync(mine, 'utf8')); delete s.priv; s.n = process.argv[3] || 'You'; gallery.unshift({ about: 'Real history from this machine', stats: s }); }

const page = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace('</body>', () => `<script>
(async () => {
  await fontsReady; held = true;
  const users = ${JSON.stringify(gallery).replace(/</g, '\\u003c')};
  // Film grain is stripped below: 78 copies of that filter stall the browser.
  document.body.className = ''; document.body.style.cssText = 'display:block;overflow:auto;padding:24px;background:#151413;color:#F0EEE6';
  document.body.innerHTML = '<h1 style="font:italic 800 40px var(--serif);margin-bottom:6px">Example gallery</h1><p style="color:#a8a49b;margin-bottom:24px">Each row is a made-up user whose logs were generated, scanned and built by the real script.</p>' +
    users.map(({ about, stats }) => { const s = clean(stats);
      return '<h2 style="font:700 20px var(--sans);margin:22px 0 2px">' + esc(s.n) + '</h2><p style="color:#a8a49b;font-size:14px;margin-bottom:8px">' + esc(about) + '</p><div style="display:grid;grid-template-columns:repeat(6,1fr);gap:8px">' +
        [tokens, manners, clockCard, streak, animal, (x) => summary(x, site)].map((f) => f(s)).filter(Boolean).map((c) => frame(c).replace(/<rect[^>]*url\(#grain\)[^>]*>/, '')).join('') + '</div>'; }).join('') +
    '<h1 style="font:italic 800 40px var(--serif);margin:40px 0 6px">Head to head</h1><p style="color:#a8a49b;margin-bottom:16px">Each user against the next one in the list.</p><div style="display:grid;grid-template-columns:repeat(6,1fr);gap:8px">' +
    users.map(({ stats }, i) => frame(versus(clean(stats), clean(users[(i + 1) % users.length].stats))).replace(/<rect[^>]*url\(#grain\)[^>]*>/, '')).join('') + '</div>';
  document.querySelectorAll('svg').forEach((el) => { el.style.cssText = 'width:100%;height:auto;border-radius:10px;display:block'; });
})();
</script></body>`);
fs.writeFileSync(path.join(OUT, 'gallery.html'), page);
fs.rmSync(TMP, { recursive: true, force: true });
console.log(bad ? `\n${bad} user(s) did not match` : `\nAll ${USERS.length} users built. Gallery: examples/gallery.html`);
process.exit(bad ? 1 : 0);
