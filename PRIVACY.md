# Privacy

Last updated 29 December 2026. Applies to the `antigravity-delegate` plugin.

**The author collects nothing.** The plugin has no telemetry and no server.

**Google.** When work is delegated, the Antigravity CLI (`agy`) runs on your machine under your own Google sign-in. It sends the task description and the files the worker reads (code in the worktree, PDFs you asked to have digested, or, for an evidence review, your question, the web searches, the abstracts, the text of the papers, including PDFs you supply, and the sentences of its summary) to Google. Google's terms and privacy policy for your Antigravity account apply: <https://policies.google.com/privacy>. Do not delegate material you may not share with Google, such as patient identifiers or confidential client code.

**Europe PMC.** For an evidence review, search terms and paper identifiers are sent to `https://www.ebi.ac.uk/europepmc` (EMBL-EBI), and open-access full text is downloaded from it. No name, email or account is sent. EMBL-EBI sees your IP address: <https://www.ebi.ac.uk/data-protection/privacy-notice/embl-ebi-public-website/>. Keep patient details out of your question.

**PubMed and ClinicalTrials.gov.** For a systematic review that searches them, the search words and record identifiers are sent to `https://eutils.ncbi.nlm.nih.gov` (US National Library of Medicine) and `https://clinicaltrials.gov`. No name, email, account or key is sent. They see your IP address: <https://www.nlm.nih.gov/web_policies.html>. Exports you import from other databases are read on your machine, but what is in them does not all stay there: `fetch` sends the records' identifiers to Europe PMC, and `suggest` sends their abstracts to Google.

**OpenRouter.** At most once a day, when work is delegated, a review uses a worker, or you run `preflight`, the plugin downloads the public list at `https://openrouter.ai/api/v1/models`. The request has no account, key, code or prompt in it. OpenRouter sees your IP address, as any website does: <https://openrouter.ai/privacy>.

**On your machine.** `~/.agy-delegate/` holds model data, settings (including the paths of projects you excluded), the state of unfinished runs, and a log of outcomes: date, project folder name, task id, model, file and line counts, duration, tokens. It holds no code. It stays until you delete it. An evidence review is saved in `research/<topic>/` inside your project: the question, records, tables, summary and the text of the papers (`papers/`, which git ignores). A systematic review also keeps there the protocol and its earlier versions, the screening and judgement sheets with the reviewers' initials, and the report files. The reviewers' decisions stay on your machine; during a systematic review the question, abstracts and paper text still go to Google when Gemini suggests, extracts or drafts. `agy` keeps its own conversation history under `~/.gemini/`.

**Automatic use is off by default.** Turn it on with `agy-run auto on` and off with `agy-run auto off`.

Questions: <https://github.com/et-Celestosapien/antigravity-delegate/issues>
