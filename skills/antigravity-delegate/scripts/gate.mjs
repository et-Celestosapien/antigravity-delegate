// agy PreToolUse hook, copied into the worktree for one run. It only makes a refusal graceful: agy ends a headless
// run on an unlisted command, but a hook "deny" lets the worker carry on. The permission itself is the --settings rule.
import { readFileSync } from 'node:fs';

const { toolCall } = JSON.parse(readFileSync(0, 'utf8'));
const command = (toolCall?.args?.CommandLine ?? '').trim();
const patterns = JSON.parse(readFileSync(new URL('./agy-gate.json', import.meta.url), 'utf8'));
console.log(JSON.stringify(patterns.some((p) => new RegExp(p).test(command))
  ? { decision: 'allow' }
  : { decision: 'deny', reason: 'This command is not on the packet\'s list. Do not retry it or a variant. Continue with your file tools and list the command under "needs" in your report.' }));
