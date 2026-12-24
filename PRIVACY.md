# Privacy

Last updated 24 December 2026. Applies to the `antigravity-delegate` plugin.

**The author collects nothing.** The plugin has no telemetry and no server.

**Google.** When work is delegated, the Antigravity CLI (`agy`) runs on your machine under your own Google sign-in. It sends the task description and the files the worker reads (code in the worktree, or PDFs you asked to have digested) to Google. Google's terms and privacy policy for your Antigravity account apply: <https://policies.google.com/privacy>. Do not delegate material you may not share with Google, such as patient identifiers or confidential client code.

**OpenRouter.** At most once a day, when work is delegated or you run `preflight`, the plugin downloads the public list at `https://openrouter.ai/api/v1/models`. The request has no account, key, code or prompt in it. OpenRouter sees your IP address, as any website does: <https://openrouter.ai/privacy>.

**On your machine.** `~/.agy-delegate/` holds model data, settings (including the paths of projects you excluded), the state of unfinished runs, and a log of outcomes: date, project folder name, task id, model, file and line counts, duration, tokens. It holds no code. It stays until you delete it. `agy` keeps its own conversation history under `~/.gemini/`.

**Automatic use is off by default.** Turn it on with `agy-run auto on` and off with `agy-run auto off`.

Questions: <https://github.com/et-Celestosapien/antigravity-delegate/issues>
