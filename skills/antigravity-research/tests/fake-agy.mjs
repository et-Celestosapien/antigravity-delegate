// Stand-in for agy for the two research jobs. FAKE_REPLIES is a JSON file of what the "worker" answers.
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
const args = process.argv.slice(2);
const value = (f) => args[args.indexOf(f) + 1];
const log = process.env.FAKE_LOG;
if (process.env.FAKE_HANG) setTimeout(() => {}, 60_000);
else if (args[0] === '--version') console.log('9.9.9');
else if (args[0] === 'models') { for (const m of ['gemini-4-neon-high', 'gemini-4-hydrogen-high', 'gemini-4-hydrogen-medium', 'claude-sonnet-5-5-high']) console.log(`${m}\tName`); }
else if (args[0] === 'usage') {
  if (process.env.FAKE_GEMINI === 'unreadable') process.exit(1);
  const started = log && existsSync(log) ? readFileSync(log, 'utf8').split('\n').length - 1 : 0;
  const gemini = started >= +(process.env.FAKE_LOW_AFTER ?? Infinity) ? 0.05 : +(process.env.FAKE_GEMINI ?? 0.9);
  const group = (name, left) => ({ name, buckets: ['weekly', '5h'].map((window) => ({ window, remaining_fraction: left, reset_time: `reset-${window}` })) });
  console.log(JSON.stringify({ command: { data: { groups: [group('Gemini Models', gemini), group('Claude and GPT models', 1)] } } }));
} else {
  const replies = JSON.parse(readFileSync(process.env.FAKE_REPLIES, 'utf8'));
  const file = value('-p').match(/\S+\.md/)[0];
  const read = (f) => (existsSync(f) ? readFileSync(f, 'utf8') : '');
  const paper = read('paper.txt');
  const papers = readdirSync('.').filter((f) => f.endsWith('.txt')).map((f) => f.slice(0, -4)).sort();
  if (log) appendFileSync(log, `${JSON.stringify({ args, papers, trials: read('trials.json'), cwd: process.cwd(), file, prompt: read(file), paper, known: read('known.txt'), records: read('records.json') })}\n`);
  const turn = log ? readFileSync(log, 'utf8').trim().split('\n').length : 0;
  const denied = replies.denied === true || replies.denied?.includes(turn); // true, or the numbers of the refused turns
  const asked = JSON.parse(value('--json-schema')).properties;
  // Second screener: every record it was given is excluded unless replies.suggest says otherwise.
  const suggest = () => ({ records: [...JSON.parse(read('records.json')).filter((r) => !replies.skip?.includes(r.id))
    .map((r) => ({ id: r.id, verdict: 'exclude', reason: 'single arm', trial: '', report: 'other', ...replies.suggest?.[r.id] })), ...(replies.invented ?? [])] });
  // Risk of bias: by the trial's first paper id, else "*".
  const data = asked.answers ? replies.bias?.[papers[0]] ?? replies.bias?.['*'] : asked.factors ? replies.grade : asked.records ? suggest() : asked.papers ? replies.search : asked.statements ? replies.audit : args.includes('--conversation') ? replies.followup ?? { corrections: [] } : replies.form;
  const broken = replies.failOn?.some((w) => paper.includes(w));
  console.log(JSON.stringify({ conversation_id: 'c1', status: 'SUCCESS', usage: { total_tokens: args.includes('--conversation') ? 200 : 100 }, ...(denied ? { denied_actions: [{ action: 'command' }] } : { structured_output: data }), ...(broken ? { finished_reason: 'print_timeout' } : {}) }));
}
