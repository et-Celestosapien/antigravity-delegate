#!/usr/bin/env node
// Runs one Antigravity (agy) worker per packet, each in its own git worktree, and reports what Claude must judge.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, matchesGlob, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { AGY, HOME, agy, loadModels, readJson, readLedger } from './models.mjs';

const HELP = `agy-run preflight [--refresh]
agy-run start <id> --packet <file> --allow <path|dir/|glob>... [--check <command>]... [--can-run <command|regex:...>]...
        [--role mechanical|coding|hard | --model <id>] [--base <ref>] [--link <dir>]... [--copy <file>]... [--add-dir <dir>]... [--minutes 30]
agy-run resume <id> --message <text> [--allow ...] [--can-run ...] [--add-dir ...]
agy-run finish <id> --outcome accepted|taken-over|rejected
agy-run auto on|off [--project <path>]`;
const MAX_FIX_ROUNDS = 2;
const JUNK = /(^|\/)(__pycache__|\.pytest_cache|\.mypy_cache|\.ruff_cache|node_modules)\//;
const REPORT = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['done', 'blocked'] },
    summary: { type: 'string' },
    assumptions: { type: 'array', items: { type: 'string' } },
    needs: { type: 'array', items: { type: 'string' } },
  },
  required: ['status', 'summary', 'assumptions', 'needs'],
};

function fail(message) { throw new Error(message); }

function git(cwd, ...args) {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) fail(`git ${args[0]} failed: ${(r.stderr || r.error?.message || '').trim()}`);
  return r.stdout;
}

const statePath = (repo, id) => join(HOME, 'runs', `${basename(repo)}-${createHash('sha256').update(repo).digest('hex').slice(0, 8)}-${id}.json`);
const save = (run) => { mkdirSync(join(HOME, 'runs'), { recursive: true }); writeFileSync(statePath(run.repo, run.id), JSON.stringify(run, null, 2)); };

function repoRoot() {
  const r = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  if (r.status !== 0) fail('not inside a git repository: a worker needs one with at least one commit');
  return resolve(r.stdout.trim());
}

function loadRun(id) {
  const repo = repoRoot();
  return readJson(statePath(repo, id), null) ?? fail(`no run "${id}" for ${repo}`);
}

// Exact strings are escaped; regex: entries are Claude's own pattern. Both are anchored to the whole command.
export function toPattern(entry) {
  return entry.startsWith('regex:') ? `^(?:${entry.slice(6)})$` : `^${entry.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}$`;
}

export function inScope(file, allow) {
  return allow.some((a) => file === a || (a.endsWith('/') ? file.startsWith(a) : matchesGlob(file, a)));
}

const normalize = (p) => p.replaceAll('\\', '/').replace(/^\.\//, '');

export function readQuota() {
  try {
    const groups = JSON.parse(agy(['usage', '--json']).stdout).command.data.groups;
    return Object.fromEntries(groups.map((g) => [g.name.startsWith('Gemini') ? 'gemini' : 'claude', Object.fromEntries(
      g.buckets.map((b) => [b.window, { left: b.remaining_fraction, resets: b.reset_time ?? null }]))]));
  } catch { return null; }
}

const percent = (n) => `${+(100 * n).toFixed(1)}%`;

// Quota is per account, so anything else that ran in between is counted too.
export function quotaTable(before, after) {
  if (!after) return ['quota unavailable'];
  return ['| Antigravity quota left | Before | After | Used | Resets |', '|---|---|---|---|---|',
    ...Object.entries(after).flatMap(([pool, windows]) => Object.entries(windows).map(([name, b]) => {
      const was = before?.[pool]?.[name]?.left;
      const used = was === undefined ? '?' : b.left > was ? 'window reset' : percent(was - b.left);
      return `| ${pool} ${name} | ${was === undefined ? '?' : percent(was)} | ${percent(b.left)} | ${used} | ${b.resets ?? '-'} |`;
    }))];
}

const lowest = (pool) => Math.min(...Object.values(pool ?? {}).map((b) => b.left));

export function pickModel(role, roles, quota) {
  const wanted = roles[role] ?? fail(`no model available for role "${role}"`);
  if (!quota || !(lowest(quota.gemini) < 0.1)) return { model: wanted };
  if (lowest(quota.claude) >= 0.2 && roles.fallback) return { model: roles.fallback, note: `Gemini quota under 10%, using ${roles.fallback}` };
  return fail(`quota too low in both pools (Gemini resets ${quota.gemini['5h']?.resets ?? 'unknown'}, weekly ${quota.gemini.weekly?.resets ?? 'unknown'}): do this one directly`);
}

export function workerCap(quota) {
  if (!quota?.gemini) return 1;
  const five = quota.gemini['5h']?.left ?? 0;
  const week = quota.gemini.weekly?.left ?? 0;
  return Math.min(five >= 0.6 ? 3 : five >= 0.3 ? 2 : 1, week >= 0.4 ? 3 : week >= 0.15 ? 2 : 1);
}

const names = (out) => out.split('\0').filter(Boolean);

// Uncommitted files, without the ones the launcher put there and test caches.
function uncommitted(run) {
  const own = [...run.links, ...run.copies];
  return names(git(run.worktree, 'status', '--porcelain', '-z', '-uall', '--no-renames')).map((l) => l.slice(3))
    .filter((f) => !JUNK.test(f) && !own.some((o) => `${f}/`.startsWith(`${o}/`)));
}

function changedFiles(run) {
  return [...new Set([
    ...uncommitted(run),
    ...names(git(run.worktree, 'diff', '--name-only', '--no-renames', '-z', run.base, 'HEAD')),
  ])].sort();
}

function countLines(run, files) {
  const tracked = git(run.worktree, 'diff', '--numstat', run.base).split('\n').filter(Boolean)
    .reduce((n, l) => { const [a, d] = l.split('\t'); return n + (+a || 0) + (+d || 0); }, 0);
  const untracked = new Set(git(run.worktree, 'ls-files', '-o', '--exclude-standard', '-z').split('\0'));
  return tracked + files.filter((f) => untracked.has(f)).reduce((n, f) => n + readFileSync(join(run.worktree, f), 'utf8').split('\n').length, 0);
}

// What the work looks like now, to tell whether a follow-up changed anything.
function fingerprint(run) {
  const hash = createHash('sha256').update(git(run.worktree, 'diff', '--binary', run.base));
  for (const f of changedFiles(run)) if (existsSync(join(run.worktree, f))) hash.update(f).update(readFileSync(join(run.worktree, f)));
  return hash.digest('hex');
}

// One file per round: a resumed worker does not reread a file name it has already seen.
const packetName = (run) => `.agy-packet-${run.fixRounds}.md`;

// The hook and packet exist only while the worker runs, so they never show up in the diff.
function installGate(run, prompt) {
  const dir = join(run.worktree, '.agents');
  const hooks = join(dir, 'hooks.json');
  const original = existsSync(hooks) ? readFileSync(hooks) : null;
  const ours = [join(dir, 'agy-gate.mjs'), join(dir, 'agy-gate.json'), join(run.worktree, packetName(run))];
  mkdirSync(dir, { recursive: true });
  copyFileSync(fileURLToPath(new URL('./gate.mjs', import.meta.url)), ours[0]);
  writeFileSync(ours[1], JSON.stringify(run.patterns));
  writeFileSync(ours[2], prompt);
  writeFileSync(hooks, JSON.stringify({
    ...(original ? JSON.parse(original) : {}),
    'agy-delegate-gate': { PreToolUse: [{ matcher: 'run_command', hooks: [{ type: 'command', command: 'node agy-gate.mjs', timeout: 10 }] }] },
  }));
  return () => {
    for (const f of ours) rmSync(f, { force: true });
    if (original) writeFileSync(hooks, original); else rmSync(hooks, { force: true });
    try { rmdirSync(dir); } catch { /* the repo or the worker has other files there */ }
  };
}

function launch(run, prompt) {
  const args = ['-p', `${run.fixRounds ? 'Your work needs changes. Read the new instructions in' : 'Read'} ${packetName(run)} in the current folder and do exactly what they say. Do not edit or mention that file.`,
    '--mode', 'accept-edits', '--model', run.model, '--output-format', 'json', '--json-schema', JSON.stringify(REPORT),
    '--print-timeout', `${run.minutes}m`, '--settings', JSON.stringify({ permissions: { allow: run.patterns.map((p) => `command(regex:${p})`) } }),
    ...run.addDirs.flatMap((d) => ['--add-dir', d]), ...(run.conversation ? ['--conversation', run.conversation] : [])];
  const removeGate = installGate(run, prompt);
  return new Promise((done) => {
    const child = spawn(AGY[0], [...AGY.slice(1), ...args], { cwd: run.worktree, stdio: ['ignore', 'pipe', 'pipe'], timeout: (run.minutes + 1) * 60_000 });
    let out = ''; let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { err += e.message; });
    child.on('close', () => done({ out, err }));
  }).finally(removeGate).then(({ out, err }) => {
    try { return JSON.parse(out); } catch { return { status: 'ERROR', error: (err || out || 'agy printed nothing (signed out?)').trim().slice(-1500) }; }
  });
}

function runChecks(run) {
  return run.checks.map((command) => {
    const r = spawnSync(command, { cwd: run.worktree, shell: true, encoding: 'utf8', timeout: 10 * 60_000, maxBuffer: 1 << 28 });
    const passed = r.status === 0;
    return { command, passed, ...(passed ? {} : { output: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error?.message ?? ''}`.trim().slice(-3000) }) };
  });
}

async function work(run, prompt, warnings) {
  const before = fingerprint(run);
  const started = Date.now();
  let result = await launch(run, prompt);
  if (run.role && /not recognized as a known model/.test(result.error ?? '')) {
    const old = run.model;
    run.model = pickModel(run.role, (await loadModels({ force: true })).roles, readQuota()).model;
    warnings.push(`${old} is gone from agy; relaunched on ${run.model}`);
    result = await launch(run, prompt);
  }
  run.conversation = result.conversation_id || run.conversation;
  run.seconds += (Date.now() - started) / 1000;
  run.tokens += result.usage?.total_tokens ?? 0;

  const report = result.structured_output ?? {};
  const needs = report.needs ?? [];
  const files = changedFiles(run);
  const outOfScope = files.filter((f) => !inScope(f, run.allow));
  // A finished_reason means the turn was cut short (timeout, interrupt, error), whatever the status says.
  const unchanged = !files.length || fingerprint(run) === before;
  const broken = result.status !== 'SUCCESS' || result.finished_reason;
  const checks = broken || outOfScope.length || unchanged ? [] : runChecks(run);
  const passed = checks.every((c) => c.passed);
  const verdict = broken ? 'failed' : outOfScope.length ? 'out_of_scope' : unchanged ? 'no_change'
    : report.status === 'blocked' || (!passed && needs.length) ? 'needs' : !passed ? 'fix' : 'review';
  if (!run.checks.length) warnings.push('no --check was given: nothing has been tested');
  run.files = files.length;
  run.lines = countLines(run, files);
  if (run.fixRounds === 0) run.firstPass = verdict === 'review';
  run.verdict = verdict;
  save(run);
  return {
    verdict, id: run.id, model: run.model, worktree: run.worktree, branch: run.branch, base: run.base, files, lines: run.lines,
    ...(outOfScope.length ? { outOfScope } : {}), checks, needs, summary: report.summary ?? result.response ?? '', assumptions: report.assumptions ?? [],
    ...(result.denied_actions ? { denied: result.denied_actions } : {}), ...(broken ? { error: result.error ?? result.finished_reason } : {}),
    fixRoundsLeft: MAX_FIX_ROUNDS - run.fixRounds, minutes: +(run.seconds / 60).toFixed(1), tokens: run.tokens, warnings,
  };
}

const RULES = (run) => `

---
Rules for this run (they win over anything above):
- Create or edit only: ${run.allow.join(', ')}. Every other file is off limits, including tests you were not told to write.
- ${run.commands.length ? `Shell commands you may run, exactly as listed (regex: entries are patterns): ${run.commands.map((c) => `\`${c}\``).join(', ')}. No others.` : 'Do not run any shell command; use your file tools.'}
- Write the least code that meets the packet, in the style of the surrounding code.
- Do not commit, push, install packages or change dependencies.
- If you need another file, folder or command, do what you can without it and list the exact need, with the reason, under "needs".
- In your report, list every assumption you made. Claude checks the diff and re-runs the tests.
`;

function insideRepo(repo, path) {
  const rel = relative(repo, resolve(repo, path));
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) fail(`${path} is not inside the repository`);
  return normalize(rel);
}

async function start(id, o) {
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(id ?? '')) fail('id must be lower-case letters, digits and hyphens');
  if (!o.packet || !o.allow?.length) fail('--packet and at least one --allow are required');
  const packet = readFileSync(o.packet, 'utf8');
  const repo = repoRoot();
  if (existsSync(statePath(repo, id))) fail(`run "${id}" already exists: finish it or use another id`);
  const minutes = Number(o.minutes ?? 30);
  if (!(minutes > 0)) fail('--minutes must be a positive number');
  const base = git(repo, 'rev-parse', '--verify', `${o.base ?? 'HEAD'}^{commit}`).trim();
  const links = (o.link ?? []).map((p) => insideRepo(repo, p));
  const copies = (o.copy ?? []).map((p) => insideRepo(repo, p));
  for (const p of [...links, ...copies]) if (!existsSync(join(repo, p))) fail(`${p} does not exist`);
  const warnings = [];
  if (!o.base && git(repo, 'status', '--porcelain').trim()) warnings.push('the main checkout has uncommitted changes; the worker started from the last commit and cannot see them');

  const role = o.model ? null : o.role ?? 'coding';
  let model = o.model;
  const quota = readQuota();
  if (role) {
    const db = await loadModels();
    if (db.warning) warnings.push(db.warning);
    const pick = pickModel(role, db.roles, quota);
    model = pick.model;
    if (pick.note) warnings.push(pick.note);
  }
  const commands = [...new Set([...(o.check ?? []), ...(o['can-run'] ?? [])])];
  const run = {
    id, repo, base, branch: `agy/${id}`, worktree: join(dirname(repo), `${basename(repo)}-agy-${id}`), role, model, minutes,
    allow: o.allow.map(normalize), checks: o.check ?? [], commands, patterns: commands.map(toPattern), addDirs: (o['add-dir'] ?? []).map((d) => resolve(d)),
    links, copies, quota, conversation: null, fixRounds: 0, firstPass: false, seconds: 0, tokens: 0,
  };
  git(repo, 'worktree', 'add', '-b', run.branch, run.worktree, base);
  save(run);
  for (const p of copies) cpSync(join(repo, p), join(run.worktree, p), { recursive: true });
  for (const p of links) { mkdirSync(dirname(join(run.worktree, p)), { recursive: true }); symlinkSync(join(repo, p), join(run.worktree, p), 'junction'); }
  return work(run, packet + RULES(run), warnings);
}

async function resume(id, o) {
  const run = loadRun(id);
  if (!o.message) fail('--message is required');
  if (!run.conversation) fail('this run has no conversation to resume: finish it as rejected and start again');
  if (run.fixRounds >= MAX_FIX_ROUNDS) fail(`${MAX_FIX_ROUNDS} fix rounds used: take the work over in ${run.worktree}, or reject it`);
  run.fixRounds += 1;
  run.allow.push(...(o.allow ?? []).map(normalize));
  run.addDirs.push(...(o['add-dir'] ?? []).map((d) => resolve(d)));
  run.commands.push(...(o['can-run'] ?? []));
  run.patterns = run.commands.map(toPattern);
  return work(run, o.message + RULES(run), []);
}

function finish(id, o) {
  const run = loadRun(id);
  if (!['accepted', 'taken-over', 'rejected'].includes(o.outcome)) fail('--outcome must be accepted, taken-over or rejected');
  const keep = o.outcome !== 'rejected';
  if (existsSync(run.worktree)) {
    const dirty = uncommitted(run);
    if (keep && dirty.length) fail(`uncommitted work in ${run.worktree}: ${dirty.join(', ')}. Commit it first`);
    if (keep && git(run.worktree, 'rev-parse', 'HEAD').trim() === run.base) fail(`${run.branch} has no commits to keep: commit the work, or use --outcome rejected`);
    // Remove links first: a recursive delete through a junction would empty the real folder.
    for (const p of run.links) {
      const link = join(run.worktree, p);
      if (!existsSync(link)) continue;
      if (!lstatSync(link).isSymbolicLink()) fail(`${link} is no longer a link; remove the worktree by hand`);
      try { unlinkSync(link); } catch { rmdirSync(link); }
    }
    git(run.repo, 'worktree', 'remove', '--force', run.worktree);
  }
  if (!keep) git(run.repo, 'branch', '-D', run.branch);
  appendFileSync(join(HOME, 'ledger.jsonl'), `${JSON.stringify({
    date: new Date().toISOString(), project: basename(run.repo), task: run.id, outcome: o.outcome, role: run.role, model: run.model, files: run.files ?? 0,
    lines: run.lines ?? 0, firstPass: run.firstPass, fixRounds: run.fixRounds, minutes: +(run.seconds / 60).toFixed(1), tokens: run.tokens,
  })}\n`);
  rmSync(statePath(run.repo, run.id));
  return { finished: id, outcome: o.outcome, ...(keep ? { branch: run.branch, next: `git merge --no-ff ${run.branch}` } : {}), quota: quotaTable(run.quota, readQuota()) };
}

async function preflight(o) {
  const version = agy(['--version']);
  if (version.error) fail('agy is not installed or not on PATH');
  const db = await loadModels({ force: o.refresh });
  const quota = readQuota();
  const pct = (b) => (b ? `${Math.round(b.left * 100)}%${b.resets ? ` (resets ${b.resets})` : ''}` : 'unknown');
  const lines = [`agy ${version.stdout.trim()}; benchmarks fetched ${db.fetched ?? 'never (built-in defaults)'}`];
  if (db.warning) lines.push(`WARNING: ${db.warning}`);
  lines.push('', '| Role | Model | Coding index | $ out / 1M |', '|---|---|---|---|');
  for (const [role, id] of Object.entries(db.roles)) {
    const m = db.models[id?.replace(/-[a-z]+$/, '')];
    lines.push(`| ${role} | ${id ?? 'none'} | ${m?.codingIndex ?? '?'} | ${m?.outputUsd ?? '?'} |`);
  }
  lines.push('', '| Quota pool | Weekly left | 5-hour left |', '|---|---|---|');
  if (quota) for (const [pool, b] of Object.entries(quota)) lines.push(`| ${pool} | ${pct(b.weekly)} | ${pct(b['5h'])} |`);
  else lines.push('| quota unavailable | ? | ? |');
  lines.push('', `Workers at once: ${workerCap(quota)}`);
  if (db.changes?.length) lines.push(`Recent model changes: ${db.changes.slice(0, 5).join('; ')}`);
  if (db.unscored?.length) lines.push(`No coding score yet, never picked automatically: ${db.unscored.join(', ')}`);
  const ledger = Object.entries(Object.groupBy(readLedger(), (r) => r.model));
  for (const [model, rows] of ledger) {
    const avg = (key) => { const v = rows.map((r) => r[key]).filter((n) => typeof n === 'number'); return v.length ? Math.round((10 * v.reduce((a, b) => a + b, 0)) / v.length) / 10 : '?'; };
    lines.push(`Track record ${model}: ${rows.length} tasks, ${Math.round((100 * rows.filter((r) => r.firstPass).length) / rows.length)}% first pass, ${avg('minutes')} min average`);
  }
  return lines.join('\n');
}

function auto(value, o) {
  if (!['on', 'off'].includes(value)) fail('use: auto on|off [--project <path>]');
  const path = join(HOME, 'config.json');
  const config = readJson(path, {});
  if (o.project) {
    const project = resolve(o.project);
    config.offProjects = (config.offProjects ?? []).filter((p) => p !== project);
    if (value === 'off') config.offProjects.push(project);
  } else config.auto = value === 'on';
  mkdirSync(HOME, { recursive: true });
  writeFileSync(path, JSON.stringify(config, null, 2));
  return { auto: config.auto === true, offProjects: config.offProjects ?? [] };
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const many = { type: 'string', multiple: true };
  const one = { type: 'string' };
  try {
    const { positionals: [command, arg], values } = parseArgs({
      allowPositionals: true,
      options: { packet: one, allow: many, check: many, 'can-run': many, role: one, model: one, base: one, link: many, copy: many, 'add-dir': many, minutes: one, message: one, outcome: one, project: one, refresh: { type: 'boolean' } },
    });
    const commands = { preflight: () => preflight(values), start: () => start(arg, values), resume: () => resume(arg, values), finish: () => finish(arg, values), auto: () => auto(arg, values) };
    const result = commands[command] ? await commands[command]() : HELP;
    console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(`agy-run: ${error.message}`);
    process.exitCode = 1;
  }
}
