#!/usr/bin/env node
// Claude Wrapped: reads your local Claude Code logs and builds a shareable year-in-review.
// Zero dependencies. Nothing leaves your machine.
//
//   node wrapped.mjs stats [--year 2026] [--out stats.json]     scan logs, print a summary
//   node wrapped.mjs build [--stats stats.json] [--roasts r.json] [--name "Sam"] [--out file.html] [--no-open]
//   node wrapped.mjs                                             both, in one go

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SITE = process.env.CLAUDE_WRAPPED_SITE || 'https://sbrick26.github.io/claude-wrapped/';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');

const args = process.argv.slice(2);
const cmd = args[0] && !args[0].startsWith('--') ? args.shift() : 'all';
const opt = (name, fallback) => {
  const i = args.indexOf('--' + name);
  return i === -1 ? fallback : args[i + 1];
};
const flag = (name) => args.includes('--' + name);

// ---------- scanning ----------

function* walk(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.name.endsWith('.jsonl')) yield p;
  }
}

const RE = {
  please: /\b(please|pls|plz)\b/g,
  thanks: /\b(thanks|thank you|thx|ty)\b/g,
  sorry: /\b(sorry|my bad)\b/g,
  swear: /\b(wtf|fuck\w*|shit\w*|damn\w*|bullshit|crap|stupid|idiot\w*)\b/g,
  nope: /^(no+|nope|wrong|stop)\b|\b(that'?s wrong|not what i|still (broken|wrong|not working|doesn'?t work)|i (said|told you)|try again)\b/g,
  right: /you(?:'|’)?re (?:absolutely |completely |totally )?right/i,
};
const STOP = new Set('a an the and or but if then so to of in on at for with from by is are was were be been it its this that these those i you we they he she me my your our can could would should will do does did not no yes just like as up out about into what when how why which also have has had there here them their than too very more some any all get got let make now'.split(' '));

function isHumanPrompt(r, text) {
  if (r.isMeta || r.isSidechain || !text.trim()) return false;
  if (text.trimStart().startsWith('<')) return false; // injected command / notification wrappers
  const origin = r.origin && typeof r.origin === 'object' ? r.origin.kind : r.origin;
  if (origin) return origin === 'human';
  // Older Claude Code versions have no `origin`; trust anything not marked as automated.
  return r.promptSource !== 'system' && r.promptSource !== 'sdk';
}

async function scan(year) {
  const inYear = (d) => d.getFullYear() === year;
  const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  const usage = new Map();           // message id -> [in, out, cacheRead, cacheWrite, model]
  const prompts = new Map();         // dedupe key -> {t, text}
  const sessions = new Map();        // session id -> {last, active}
  const tools = {}, models = {};
  let right = 0, interrupts = 0, rejected = 0, lines = 0, thinkingMs = 0, files = 0;

  for (const file of walk(path.join(CLAUDE_DIR, 'projects'))) {
    files++;
    const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
    for await (const line of rl) {
      const isUser = line.includes('"type":"user"'), isAsst = line.includes('"type":"assistant"');
      if (!isUser && !isAsst) continue;
      let r; try { r = JSON.parse(line); } catch { continue; }
      const m = r.message;
      if (!m || typeof m !== 'object' || !r.timestamp) continue;
      const d = new Date(r.timestamp);
      if (!inYear(d)) continue;
      const c = m.content;

      if (r.sessionId && !r.isSidechain) { // active time: sum of gaps under 5 minutes
        const s = sessions.get(r.sessionId) || { last: 0, active: 0 };
        const t = d.getTime();
        if (s.last && t > s.last && t - s.last < 5 * 60e3) s.active += t - s.last;
        if (t > s.last) s.last = t;
        sessions.set(r.sessionId, s);
      }

      if (r.type === 'user') {
        const text = typeof c === 'string' ? c
          : Array.isArray(c) ? c.filter((b) => b && b.type === 'text').map((b) => b.text).join(' ') : '';
        if (text.includes('[Request interrupted by user')) { interrupts++; continue; }
        if (r.toolDenialKind === 'user-rejected') rejected++;
        if (Array.isArray(c) && c.some((b) => b && b.type === 'tool_result')) continue;
        if (!isHumanPrompt(r, text)) continue;
        // Resumed sessions copy earlier records into a new file, so key on the record id.
        prompts.set(r.uuid || `${r.sessionId}|${r.timestamp}|${text.slice(0, 60)}`, { t: d, text, s: r.sessionId });
      } else if (r.type === 'assistant') {
        if (m.id && m.usage) {
          const u = m.usage;
          usage.set(m.id, [u.input_tokens || 0, u.output_tokens || 0, u.cache_read_input_tokens || 0, u.cache_creation_input_tokens || 0, m.model]);
        }
        if (r.thinkingDurationMs) thinkingMs += r.thinkingDurationMs;
        if (Array.isArray(c)) for (const b of c) {
          if (!b) continue;
          if (b.type === 'text' && RE.right.test(b.text || '')) right++;
          if (b.type === 'tool_use') {
            const name = String(b.name || '').startsWith('mcp__') ? 'MCP tools' : b.name;
            tools[name] = (tools[name] || 0) + 1;
            const inp = b.input || {};
            const written = b.name === 'Write' ? inp.content : b.name === 'Edit' ? inp.new_string
              : b.name === 'MultiEdit' ? (inp.edits || []).map((e) => e.new_string).join('\n') : null;
            if (typeof written === 'string') lines += written.split('\n').length;
          }
        }
      }
    }
  }

  // Prompt history outlives the 30-day transcript cleanup, so it fills in the older months.
  const logged = new Set([...prompts.values()].map((p) => p.s));
  try {
    for (const line of fs.readFileSync(path.join(CLAUDE_DIR, 'history.jsonl'), 'utf8').split('\n')) {
      if (!line) continue;
      let h; try { h = JSON.parse(line); } catch { continue; }
      const d = new Date(h.timestamp);
      if (!h.display || isNaN(d) || !inYear(d)) continue;
      // A session that still has its log is already fully counted above.
      if (logged.has(h.sessionId)) continue;
      prompts.set(`hist|${h.sessionId}|${h.timestamp}|${h.display.slice(0, 60)}`, { t: d, text: h.display, s: h.sessionId, hist: true });
    }
  } catch {}

  // ---------- aggregate ----------
  const tok = { in: 0, out: 0, cr: 0, cw: 0 };
  for (const [i, o, cr, cw, model] of usage.values()) {
    tok.in += i; tok.out += o; tok.cr += cr; tok.cw += cw;
    if (model && !model.startsWith('<')) {
      const fam = (model.match(/(opus|sonnet|haiku|fable|mythos)/) || [model])[0];
      models[fam] = (models[fam] || 0) + o;
    }
  }

  const list = [...prompts.values()].sort((a, b) => a.t - b.t);
  const hours = Array(24).fill(0), days = {}, man = { please: 0, thanks: 0, sorry: 0, swear: 0, caps: 0, nope: 0 };
  const grams = new Map(), sessionSet = new Set();
  let words = 0, latest = null, shortest = null;
  for (const p of list) {
    hours[p.t.getHours()]++;
    days[dayKey(p.t)] = (days[dayKey(p.t)] || 0) + 1;
    sessionSet.add(p.s);
    // "Latest night" = closest to 4am from the evening side.
    const late = (p.t.getHours() * 60 + p.t.getMinutes() + 20 * 60) % 1440;
    if (!latest || late > latest.late) latest = { late, h: p.t.getHours(), m: p.t.getMinutes(), dow: p.t.getDay() };
    if (p.text.startsWith('/')) continue;
    const lo = p.text.toLowerCase();
    const w = lo.split(/\s+/).filter(Boolean);
    words += w.length;
    for (const k of ['please', 'thanks', 'sorry', 'swear', 'nope']) man[k] += (lo.match(RE[k]) || []).length;
    const letters = p.text.replace(/[^a-zA-Z]/g, '');
    if (letters.length > 8 && letters.replace(/[^A-Z]/g, '').length / letters.length > 0.7) man.caps++;
    if (w.length <= 300) {
      const clean = w.map((x) => x.replace(/[^a-z0-9']/g, '')).filter(Boolean);
      if (clean.length && clean.length <= 4 && (!shortest || p.text.trim().length < shortest.length) && p.text.trim().length > 1) shortest = p.text.trim().slice(0, 40);
      const seen = new Set();
      for (let n = 2; n <= 4; n++) for (let i = 0; i + n <= clean.length; i++) {
        const g = clean.slice(i, i + n);
        if (STOP.has(g[0]) || STOP.has(g[n - 1]) || g.some((x) => x.length > 18)) continue;
        const key = g.join(' ');
        if (!seen.has(key)) { seen.add(key); grams.set(key, (grams.get(key) || 0) + 1); }
      }
    }
  }
  const phrases = [];
  for (const [g, n] of [...grams].filter(([, n]) => n >= 3).sort((a, b) => b[1] * b[0].split(' ').length - a[1] * a[0].split(' ').length)) {
    if (phrases.some(([p]) => p.includes(g) || g.includes(p))) continue;
    phrases.push([g, n]);
    if (phrases.length === 5) break;
  }

  // Calendar: one base-36 char per day of the year.
  const start = new Date(year, 0, 1), heat = [];
  let streak = 0, run = 0, gap = 0, gapRun = 0, seenFirst = false, busiest = null;
  const end = new Date(Math.min(Date.now(), new Date(year, 11, 31, 23, 59).getTime()));
  for (let d = new Date(start); d.getFullYear() === year; d.setDate(d.getDate() + 1)) {
    const n = days[dayKey(d)] || 0;
    heat.push(Math.min(35, n).toString(36));
    if (d > end) continue;
    if (n) {
      run++; streak = Math.max(streak, run);
      if (seenFirst) gap = Math.max(gap, gapRun);
      gapRun = 0; seenFirst = true;
      if (!busiest || n > busiest[1]) busiest = [dayKey(d), n];
    } else { run = 0; gapRun++; }
  }

  const nPrompts = list.length || 1;
  const polite = man.please + man.thanks + man.sorry, rude = man.swear + man.caps + man.nope;
  const score = Math.round(Math.max(0, Math.min(100, 50 + 150 * (polite - rude) / nPrompts)));
  const marathon = Math.round(Math.max(0, ...[...sessions.values()].map((s) => s.active)) / 60e3);
  const toolTotal = Object.values(tools).reduce((a, b) => a + b, 0) || 1;
  const total = tok.in + tok.out + tok.cr + tok.cw;
  const share = (from, to) => hours.slice(from, to).reduce((a, b) => a + b, 0) / nPrompts;

  const traits = {
    owl: share(0, 5) / 0.12,
    rooster: share(5, 9) / 0.2,
    badger: (rude / nPrompts) / 0.08,
    retriever: (polite / nPrompts) / 0.25,
    camel: marathon / 240,
    squirrel: list.length > 50 ? (sessionSet.size / nPrompts) / 0.7 : 0,
    raccoon: ((tools.Bash || 0) / toolTotal) / 0.5,
    cat: (tok.out * 0.75 / (words || 1)) / 400,
    beaver: streak / 14,
    whale: total / 5e9,
    elephant: (words / nPrompts) / 120,
  };
  const [animal, best] = Object.entries(traits).sort((a, b) => b[1] - a[1])[0];
  const top = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n);

  return {
    v: 1, y: year,
    from: list[0] ? dayKey(list[0].t) : null, to: list.length ? dayKey(list[list.length - 1].t) : null,
    tok, prompts: list.length, words, sessions: sessionSet.size, activeDays: Object.keys(days).length,
    hours, latest: latest && [latest.h, latest.m, latest.dow],
    heat: heat.join(''), streak, gap, busiest,
    man, score, right, interrupts, rejected, lines, marathon,
    thinkMin: Math.round(thinkingMs / 60e3),
    models: top(models, 3), tools: top(tools, 4),
    animal: best >= 1 ? animal : 'octopus',
    // Local only: never put in the share link.
    priv: { phrases, shortest, first: list.find((p) => !p.text.startsWith('/'))?.text.trim().slice(0, 90) || null },
    meta: { files, transcriptPrompts: list.filter((p) => !p.hist).length, historyPrompts: list.filter((p) => p.hist).length },
  };
}

// ---------- share code + build ----------

// The stats file and the story quote a few of your own prompts, so only you can read them.
function writePrivate(file, data) {
  try { if (fs.lstatSync(file).isSymbolicLink()) fs.unlinkSync(file); } catch {} // never write through a planted link
  fs.writeFileSync(file, data, { mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch {}
}

function shareCode(stats, name, roasts) {
  const { priv, meta, ...pub } = stats;
  if (name) pub.n = String(name).slice(0, 24);
  if (roasts) pub.r = roasts;
  return zlib.deflateRawSync(Buffer.from(JSON.stringify(pub)), { level: 9 }).toString('base64url');
}

function build(stats, { roasts, name, out, open }) {
  const code = shareCode(stats, name, roasts);
  const local = { ...stats, n: name || undefined, r: roasts || undefined };
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')
    .replace('window.__WRAPPED__ = null', () => 'window.__WRAPPED__ = ' + JSON.stringify({ stats: local, code, site: SITE }).replace(/</g, '\\u003c'));
  writePrivate(out, html);
  console.log(`Story:      ${out}`);
  console.log(`Share link: ${SITE}#${code}`);
  if (open) {
    const [bin, a] = process.platform === 'darwin' ? ['open', [out]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', out]] : ['xdg-open', [out]];
    execFile(bin, a, () => {});
  }
}

// In January you most likely want the year that just ended.
const today = new Date();
const year = Number(opt('year', today.getMonth() === 0 ? today.getFullYear() - 1 : today.getFullYear()));
if (!Number.isInteger(year) || year < 2020 || year > 2100) { console.error('Use --year with a four-digit year, for example --year 2026.'); process.exit(1); }
const statsPath = opt('stats', path.join(os.tmpdir(), `claude-wrapped-${year}.json`));

let scanned = null;
if (cmd === 'stats' || cmd === 'all') {
  const stats = scanned = await scan(year);
  if (!stats.prompts && !stats.tok.out) {
    console.error(`No Claude Code activity found for ${year} in ${CLAUDE_DIR}.\nIf you used Claude Code in another year, try --year ${year - 1}.`);
    process.exit(1);
  }
  // The one-step run keeps the numbers in memory; it writes a stats file only if you ask with --stats.
  const statsOut = cmd === 'stats' ? opt('out', statsPath) : statsPath; // in the one-step run, --out names the story
  if (cmd === 'stats' || opt('stats')) writePrivate(statsOut, JSON.stringify(stats));
  if (cmd === 'stats') {
    const { heat, priv, ...summary } = stats; // prompt text stays out of the summary
    console.log(JSON.stringify(summary, null, 1));
    console.log(`\nSaved to ${statsOut}`);
  }
}
if (cmd === 'build' || cmd === 'all') {
  const stats = scanned || JSON.parse(fs.readFileSync(statsPath, 'utf8'));
  const roastFile = opt('roasts');
  build(stats, {
    roasts: roastFile ? JSON.parse(fs.readFileSync(roastFile, 'utf8')) : null,
    name: opt('name'),
    out: path.resolve(opt('out', `claude-wrapped-${year}.html`)),
    open: !flag('no-open'),
  });
}
