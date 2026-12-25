// Claude Code SessionStart hook. Silent unless the user turned automatic delegation on (`agy-run auto on`).
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, isAbsolute } from 'node:path';

const inside = (child, parent) => { const r = relative(parent, child); return !r || (!r.startsWith('..') && !isAbsolute(r)); };

const INSTRUCTION = `Automatic delegation is ON. The user set this for all projects: they want Antigravity (agy) to type the code and Claude to specify and review it.

Before writing any code for a request, with any tool, estimate its size, counting the tests. If it is about 40 lines or more, or touches several files, load the skill antigravity-delegate:antigravity-delegate and follow it instead of writing the code yourself. The user will not mention Antigravity; this setting is the request. The same goes for each task when you execute a plan.

Write it yourself, without mentioning delegation, only when the change is smaller than that, you are still looking for the cause of a bug, a design decision is open, or it needs secrets or production access. Questions, reviews and research are not coding work. For a clinical or scientific question whose answer rests on published studies ("do X help patients with Y", "is A better than B", "which dose is better"), load the skill antigravity-delegate:antigravity-research before answering, even when the answer seems known: numbers from memory have no source. Not for a definition, a quick fact wanted from general knowledge, or a question about one patient.

What the user says in the conversation wins: if they do not want Antigravity, do not use it.`;

try {
  const config = JSON.parse(readFileSync(join(process.env.AGY_DELEGATE_HOME || join(homedir(), '.agy-delegate'), 'config.json'), 'utf8').replace(/^\uFEFF/, ''));
  const { cwd = process.cwd() } = JSON.parse(readFileSync(0, 'utf8'));
  if (config.auto === true && !(config.offProjects ?? []).some((p) => inside(cwd, p))) {
    console.log(INSTRUCTION);
  }
} catch { /* no config or no input: automatic delegation is off */ }
