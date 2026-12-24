// Claude Code SessionStart hook. Silent unless the user turned automatic delegation on (`agy-run auto on`).
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, isAbsolute } from 'node:path';

const inside = (child, parent) => { const r = relative(parent, child); return !r || (!r.startsWith('..') && !isAbsolute(r)); };

try {
  const config = JSON.parse(readFileSync(join(process.env.AGY_DELEGATE_HOME || join(homedir(), '.agy-delegate'), 'config.json'), 'utf8').replace(/^\uFEFF/, ''));
  const cwd = JSON.parse(readFileSync(0, 'utf8')).cwd ?? process.cwd();
  if (config.auto === true && !(config.offProjects ?? []).some((p) => inside(cwd, p))) {
    console.log(`The user turned on automatic delegation to the Antigravity CLI for all projects (antigravity-delegate plugin).
For coding work here, load the antigravity-delegate skill before writing the code yourself, without waiting to be asked, whenever the change is roughly 40+ lines or touches several files and its result can be checked by tests or exact criteria. When you execute a plan, apply this to each task.
Do it directly, without mentioning delegation, when the change is small, needs a design decision first, is debugging with an unknown cause, or involves secrets or production access. Questions, reviews and research are not coding work.
The user's own instructions in this conversation win. If they say not to use Antigravity, don't.`);
  }
} catch { /* no config or no input: automatic delegation is off */ }
