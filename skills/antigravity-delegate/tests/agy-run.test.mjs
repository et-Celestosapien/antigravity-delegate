import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { inScope, pickModel, toPattern, workerCap, quotaTable } from '../scripts/agy-run.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const roots = [];
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

function setup() {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'agyrun-')));
  roots.push(root);
  const repo = join(root, 'app');
  mkdirSync(repo);
  const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  git('init', '-q', '-b', 'main');
  writeFileSync(join(repo, 't.js'), 'if(require("./src/add").add(2,3)!==5){console.log("WRONG SUM");process.exit(1)}');
  writeFileSync(join(repo, '.gitignore'), '.env\ndeps/\n');
  git('add', '.'); git('commit', '-qm', 'init');
  writeFileSync(join(root, 'p.md'), 'Create src/add.js');
  const home = join(root, 'home');
  const run = (args, env = {}) => new Promise((done) => execFile('node', [here('../scripts/agy-run.mjs'), ...args], {
    cwd: repo, encoding: 'utf8', env: { ...process.env, AGY_DELEGATE_HOME: home, AGY_CMD: JSON.stringify(['node', here('fake-agy.mjs')]), AGY_MODELS_SOURCE: here('catalog.json'), FAKE_LOG: join(root, 'log'), ...env },
  }, (error, stdout, stderr) => done({ code: error?.code ?? 0, stderr, stdout, get json() { return JSON.parse(stdout); } })));
  const start = (mode, ...extra) => run(['start', 'a', '--packet', join(root, 'p.md'), '--allow', 'src/', '--check', 'node t.js', ...extra], { FAKE: mode });
  return { root, repo, home, git, run, start, tree: join(root, 'app-agy-a') };
}

describe('agy-run', { concurrency: 4 }, () => {
  test('good work: review, commit, finish keeps the branch and logs it', async () => {
    const s = setup();
    const r = (await s.start('good')).json;
    assert.equal(r.verdict, 'review');
    assert.deepEqual(r.files, ['src/add.js']);
    assert.equal(r.model, 'gemini-4-hydrogen-high');
    assert.ok(!existsSync(join(s.tree, '.agents')) && !existsSync(join(s.tree, '.agy-packet-0.md')));
    assert.match((await s.run(['finish', 'a', '--outcome', 'accepted'])).stderr, /Commit it first/);
    execFileSync('git', ['-C', s.tree, 'add', 'src/add.js']);
    execFileSync('git', ['-C', s.tree, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'add']);
    const done = await s.run(['finish', 'a', '--outcome', 'accepted']);
    assert.equal(done.code, 0);
    assert.match(done.stdout, /\| Antigravity quota left \| Before \| After \| Used \| Resets \|/);
    assert.match(done.stdout, /\| gemini 5h \| \d/);
    assert.ok(!existsSync(s.tree));
    assert.match(s.git('branch', '--list', 'agy/a'), /agy\/a/);
    const row = JSON.parse(readFileSync(join(s.home, 'ledger.jsonl'), 'utf8'));
    assert.equal(row.firstPass, true);
    assert.equal(row.outcome, 'accepted');
  });

  test('launch passes a pinned model, anchored rules and the packet', async () => {
    const s = setup();
    await s.start('good');
    const { args, packet } = JSON.parse(readFileSync(join(s.root, 'log'), 'utf8'));
    assert.equal(args[args.indexOf('--model') + 1], 'gemini-4-hydrogen-high');
    assert.deepEqual(JSON.parse(args[args.indexOf('--settings') + 1]).permissions.allow, ['command(regex:^node t\\.js$)']);
    assert.match(packet, /Create src\/add\.js[\s\S]*Create or edit only: src\//);
  });

  test('failing check: fix, then resume the same conversation, at most twice', async () => {
    const s = setup();
    const r = (await s.start('bug')).json;
    assert.equal(r.verdict, 'fix');
    assert.match(r.checks[0].output, /WRONG SUM/);
    const again = (round = 1) => s.run(['resume', 'a', '--message', 'sum is wrong'], { FAKE: 'bug', FAKE_ROUND: String(round) });
    const fixed = (await again()).json;
    assert.equal(fixed.verdict, 'review');
    assert.equal(fixed.fixRoundsLeft, 1);
    assert.match(readFileSync(join(s.root, 'log'), 'utf8').trim().split('\n').at(-1), /"--conversation","c1"/);
    await again(2);
    assert.match((await again(3)).stderr, /2 fix rounds used/);
    await s.run(['finish', 'a', '--outcome', 'rejected']);
    assert.equal(JSON.parse(readFileSync(join(s.home, 'ledger.jsonl'), 'utf8')).firstPass, false);
    assert.equal(s.git('branch', '--list', 'agy/a'), '');
  });

  test('a follow-up that changes nothing is not reported as ready', async () => {
    const s = setup();
    await s.start('good');
    const r = (await s.run(['resume', 'a', '--message', 'rename it'], { FAKE: 'good' })).json;
    assert.equal(r.verdict, 'no_change');
  });

  test('a file outside the list is flagged and nothing is executed', async () => {
    const r = (await setup().start('stray')).json;
    assert.equal(r.verdict, 'out_of_scope');
    assert.deepEqual(r.outOfScope, ['other file.txt']);
    assert.deepEqual(r.checks, []);
  });

  test('no edits, unreadable output and timeouts are not success', async () => {
    const [none, garbage, timeout] = await Promise.all(['nothing', 'garbage', 'timeout'].map(async (m) => (await setup().start(m)).json));
    assert.equal(none.verdict, 'no_change');
    assert.equal(garbage.verdict, 'failed');
    assert.match(garbage.error, /boom/);
    assert.equal(timeout.verdict, 'failed');
  });

  test('finishing never deletes through a linked folder', async () => {
    const s = setup();
    mkdirSync(join(s.repo, 'deps'));
    writeFileSync(join(s.repo, 'deps/real.txt'), 'keep');
    writeFileSync(join(s.repo, '.env'), 'A=1');
    mkdirSync(join(s.repo, 'fixtures'));
    writeFileSync(join(s.repo, 'fixtures/f.txt'), 'x');
    const r = (await s.start('link', '--link', 'deps', '--copy', '.env', '--copy', 'fixtures/', '--allow', 'linked.txt')).json;
    assert.equal(r.verdict, 'review');
    assert.deepEqual(r.files, ['linked.txt', 'src/add.js']);
    assert.equal(readFileSync(join(s.tree, 'linked.txt'), 'utf8'), 'true');
    assert.equal((await s.run(['finish', 'a', '--outcome', 'rejected'])).code, 0);
    assert.equal(readFileSync(join(s.repo, 'deps/real.txt'), 'utf8'), 'keep');
    assert.ok(!existsSync(s.tree));
  });

  test("the repo's own agy hooks survive a run", async () => {
    const s = setup();
    mkdirSync(join(s.repo, '.agents'));
    writeFileSync(join(s.repo, '.agents/hooks.json'), '{"mine":{}}');
    s.git('add', '.'); s.git('commit', '-qm', 'hooks');
    assert.deepEqual((await s.start('good')).json.files, ['src/add.js']);
    assert.equal(readFileSync(join(s.tree, '.agents/hooks.json'), 'utf8'), '{"mine":{}}');
  });

  test('the gate allows only the listed command', async () => {
    const s = setup();
    await s.start('gate');
    assert.equal(readFileSync(join(s.root, 'log'), 'utf8'), 'allow,deny,deny');
  });

  test('a model retired mid-day is replaced and relaunched', async () => {
    const s = setup();
    await s.run(['preflight'], { FAKE_MODELS: 'gemini-4-neon-high,claude-sonnet-5-5-high' });
    const r = (await s.start('retired')).json;
    assert.equal(r.model, 'gemini-4-hydrogen-high');
    assert.match(r.warnings.join(), /gone from agy/);
  });

  test('low Gemini quota falls back; uncommitted work is called out', async () => {
    const s = setup();
    writeFileSync(join(s.repo, 'wip.txt'), 'x');
    const r = (await s.run(['start', 'a', '--packet', join(s.root, 'p.md'), '--allow', 'src/'], { FAKE: 'good', FAKE_GEMINI: '0.05' })).json;
    assert.equal(r.model, 'claude-sonnet-5-5-high');
    assert.match(r.warnings.join(), /uncommitted changes.*nothing has been tested/);
  });

  test('bad input fails before anything is created', async () => {
    const s = setup();
    const p = join(s.root, 'p.md');
    for (const args of [['start', '../x', '--packet', p, '--allow', 'src/'], ['start', 'a', '--packet', p], ['start', 'a', '--packet', p, '--allow', 'src/', '--copy', '../secret'], ['start', 'a', '--packet', p, '--allow', 'src/', '--minutes', 'x']]) {
      assert.equal((await s.run(args)).code, 1, args.join(' '));
    }
    assert.equal(s.git('worktree', 'list').trim().split('\n').length, 1);
  });

  test('auto switch drives the session hook', async () => {
    const s = setup();
    const hook = (cwd) => execFileSync('node', [here('../../../hooks/auto-delegate.mjs')], { input: JSON.stringify({ cwd }), encoding: 'utf8', env: { ...process.env, AGY_DELEGATE_HOME: s.home } });
    assert.equal(hook(s.repo), '');
    await s.run(['auto', 'on']);
    assert.match(hook(s.repo), /load the skill antigravity-delegate/);
    assert.match(hook(s.repo), /antigravity-delegate:antigravity-research before answering/);
    await s.run(['auto', 'off', '--project', s.repo]);
    assert.equal(hook(join(s.repo, 'src')), '');
    assert.notEqual(hook(`${s.repo}2`), '');
    await s.run(['auto', 'off']);
    assert.equal(hook(`${s.repo}2`), '');
  });
});

test('patterns, scope, quota rules', () => {
  assert.ok(new RegExp(toPattern('.venv\\Scripts\\python.exe -m pytest -q')).test('.venv\\Scripts\\python.exe -m pytest -q'));
  assert.ok(!new RegExp(toPattern('regex:npm test|npm run lint')).test('npm test && rm x'));
  assert.ok(inScope('a/b/c.py', ['a/']) && inScope('a/b/c.py', ['a/**/*.py']) && !inScope('ab/c.py', ['a/']) && !inScope('a.py.bak', ['a.py']));
  const quota = (g, c) => ({ gemini: { weekly: { left: g }, '5h': { left: g } }, claude: { weekly: { left: c }, '5h': { left: c } } });
  const roles = { coding: 'g', fallback: 'c' };
  assert.equal(pickModel('coding', roles, null).model, 'g');
  assert.equal(pickModel('coding', roles, quota(0.05, 0.5)).model, 'c');
  assert.throws(() => pickModel('coding', roles, quota(0.05, 0.1)), /do this one directly/);
  assert.deepEqual([workerCap(quota(0.7, 1)), workerCap(quota(0.35, 1)), workerCap(quota(0.1, 1)), workerCap(null)], [3, 2, 1, 1]);
});

test('quota table: use, a window that reset, missing data', () => {
  const q = (left) => ({ gemini: { '5h': { left, resets: 'T' } } });
  assert.equal(quotaTable(q(0.94), q(0.925))[2], '| gemini 5h | 94% | 92.5% | 1.5% | T |');
  assert.match(quotaTable(q(0.1), q(1))[2], /window reset/);
  assert.match(quotaTable(null, q(1))[2], /\| \? \| 100% \| \? \|/);
  assert.deepEqual(quotaTable(q(1), null), ['quota unavailable']);
});
