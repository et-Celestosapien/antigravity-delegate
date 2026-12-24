// Stand-in for agy. FAKE names what the "worker" does in the current folder.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const value = (f) => args[args.indexOf(f) + 1];
const MODELS = (process.env.FAKE_MODELS ?? 'gemini-4-neon-high,gemini-4-hydrogen-high,gemini-4-hydrogen-medium,claude-sonnet-5-5-high').split(',');
if (args[0] === '--version') console.log('9.9.9');
else if (args[0] === 'models') { console.error('Fetching...'); for (const m of MODELS) console.log(`${m}\tName`); }
else if (args[0] === 'usage') {
  const bucket = (left) => [{ window: 'weekly', remaining_fraction: left }, { window: '5h', remaining_fraction: left }];
  console.log(JSON.stringify({ command: { data: { groups: [{ name: 'Gemini Models', buckets: bucket(+(process.env.FAKE_GEMINI ?? 0.9)) }, { name: 'Claude and GPT models', buckets: bucket(1) }] } } }));
} else {
  const mode = process.env.FAKE;
  const packet = readFileSync(`.agy-packet-${has('--conversation') ? process.env.FAKE_ROUND ?? 1 : 0}.md`, 'utf8');
  if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, `${JSON.stringify({ args, packet })}\n`);
  const reply = (o) => console.log(JSON.stringify({ conversation_id: 'c1', status: 'SUCCESS', duration_seconds: 60, usage: { total_tokens: 100 }, structured_output: { status: 'done', summary: 's', assumptions: [], needs: [] }, ...o }));
  if (mode === 'retired' && value('--model') !== 'gemini-4-hydrogen-high') { reply({ status: 'ERROR', structured_output: undefined, error: 'model x is not recognized as a known model' }); process.exit(1); }
  if (mode === 'garbage') { console.error('boom'); process.exit(0); }
  if (mode === 'nothing') reply({ denied_actions: [{ action: 'command' }] });
  else {
    const fixing = has('--conversation');
    mkdirSync('src', { recursive: true });
    writeFileSync('src/add.js', mode === 'bug' && !fixing ? 'module.exports={add:()=>0}' : `module.exports={add:(a,b)=>a+b}//${mode === 'bug' ? packet.length + (process.env.FAKE_ROUND ?? '') : ''}`);
    if (mode === 'stray') writeFileSync('other file.txt', 'x');
    if (mode === 'link') writeFileSync('linked.txt', String(existsSync('deps/real.txt')));
    if (mode === 'gate') writeFileSync(process.env.FAKE_LOG, ['node t.js', 'node t.js && del x', 'node -e 1'].map((c) => JSON.parse(spawnSync('node', ['agy-gate.mjs'], { cwd: '.agents', encoding: 'utf8', input: JSON.stringify({ toolCall: { args: { CommandLine: c } } }) }).stdout).decision).join());
    if (mode === 'timeout') reply({ finished_reason: 'print_timeout' });
    else reply({});
  }
}
