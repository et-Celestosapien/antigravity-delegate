// Where a systematic review stands. Reads only: no model, no network, nothing written.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { bodies, biasCommand, biasState, gradeJudged, outcomesOf, trialsOf } from './judgements.mjs';
import { buildReport, databaseKey, kindOf, markedAndJudged, markedOverVerdicts, waiting, wantedAt } from './prisma.mjs';
import { gather, load, stillOpen, SEE_CUT } from './research.mjs';
import { GEMINI, agree, atPass, reviewersOf } from './sheets.mjs';
import { live } from './tables.mjs';
import { findDuplicates, settledBefore } from './duplicates.mjs';

const oneLine = (error) => error.message.replace(/\s*\n\s*/g, ' ');
const some = (ids) => `${ids.slice(0, 10).join(', ')}${ids.length > 10 ? ', ...' : ''}`;

function duplicateStep(review, records) {
  const { certain, uncertain, large = [] } = findDuplicates(Object.values(review.records), review);
  const merged = Object.values(review.records).filter((r) => r.duplicateOf).length;
  const run = `systematic dedupe ${review.topic}`;
  const open = uncertain.length + large.length;
  return {
    done: `${merged} merged, ${records.length} records`,
    waiting: [
      ...(certain.length ? [{ who: 'Claude', what: `${certain.length} certain duplicate(s) not yet merged (run it once all searches are in)`, run }] : []),
      ...(open ? [{ who: 'the user', what: `${uncertain.length} uncertain pair(s)${large.length ? ` and ${large.length} large group(s)` : ''}: the same paper or not?`, run: `${run} lists them; answer with ${run} --merge <idA>,<idB> or --keep-both <idA>,<idB>` }] : []),
    ],
  };
}

function screeningStep(review, pass) {
  const t = review.topic;
  const records = atPass(review, pass);
  if (!records.length) return { done: 'no records yet', waiting: [] };
  // At full text only what was fetched (or already judged) is asked for; the rest waits under "full texts".
  const wanted = wantedAt(review, pass).filter((r) => pass === 1 || r.text || r.human?.[2]);
  if (!wanted.length) return { done: 'nothing to judge yet', waiting: [] };
  const reviewers = reviewersOf(records, pass);
  const sheet = (who, onlyNew) => `systematic sheet ${t} --pass ${pass} --reviewer ${who}${onlyNew ? ' --new' : ''}, then systematic collect ${t} --pass ${pass} --reviewer ${who} --file <the filled sheet>`;
  const todo = [];
  let done = `${wanted.length} records`;
  const stored = (from, r) => from.records[r.id].agreed?.[pass]?.verdict;
  const open = wanted.filter((r) => !stored(review, r));
  if (!reviewers.length) todo.push({ who: 'two reviewers', what: `each judges ${wanted.length} record(s), without seeing the other's answers`, run: sheet('<initials>') });
  if (reviewers.length) {
    const past = (who) => {
      const ids = pass === 2 ? wanted.filter((r) => r.stale?.includes(who)).map((r) => r.id) : [];
      return ids.length ? `; of these judged on another text: ${some(ids)}` : '';
    };
    for (const who of reviewers) {
      const missing = wanted.filter((r) => !r.human?.[pass]?.[who]).map((r) => r.id);
      if (missing.length) todo.push({ who, what: `${missing.length} record(s) not judged: ${some(missing)}${past(who)}`, run: sheet(who, true) });
    }
    done += `; judged: ${reviewers.map((w) => `${w} ${wanted.filter((r) => r.human?.[pass]?.[w]).length} of ${wanted.length}`).join(', ')}`;
    // What agree would do today, on a copy.
    const copy = structuredClone(review);
    const { reply } = agree(copy, pass);
    const run = `systematic agree ${t} --pass ${pass}`;
    for (const [list, what] of [[reply.disagreements, 'disagreement(s)'], [reply.differentTrialNames, 'record(s) with two trial names']]) {
      if (list?.count) todo.push({ who: 'the reviewers', what: `${list.count} ${what} to settle together: ${some(list.ids)}`, run: `${run} writes the sheet; once it is filled in: ${run} --file <that sheet>` });
    }
    done += `; ${wanted.length - open.length} agreed`;
    if ((reviewers.length > 1 || review.oneReviewer) && wanted.some((r) => stored(copy, r) !== stored(review, r))) todo.push({ who: 'Claude', what: 'equal answers not yet settled', run });
  }
  if (pass === 2) {
    for (const { id } of wanted) {
      const by = settledBefore(review, id);
      if (by) done += `; the settlement by ${by} on ${id} was given on another text and no longer applies`;
    }
  }
  if (reviewers.length === 1 && !review.oneReviewer) {
    todo.push({ who: 'a second reviewer', what: `two independent reviewers are the standard; with ${reviewers[0]} alone the report says so`, run: sheet('<initials>') });
    todo.push({ who: 'the user', optional: true, what: 'only if one reviewer is all there will be, and the user has said so: record it', run: `systematic one-reviewer ${t}, then systematic agree ${t} --pass ${pass}` });
  }
  // Suggestions are an aid and never required.
  if (open.length) {
    const second = pass === 2 ? ' --pass 2' : '';
    if (open.some((r) => !r[GEMINI[pass]] && (pass === 1 || ['full', 'pdf'].includes(r.text)))) todo.push({ who: 'Claude', optional: true, what: 'Gemini has not suggested for all records', run: `research suggest ${t}${second}` });
    if (open.some((r) => !r.claude?.[pass])) todo.push({ who: 'Claude', optional: true, what: 'Claude has not suggested for all records', run: `systematic suggest ${t} --pass ${pass} --by claude --decisions <file.json>` });
  }
  return { done, waiting: todo };
}

function textStep(review) {
  const t = review.topic;
  const going = atPass(review, 2).filter((r) => !r.retracted && r.status !== 'excluded');
  const marked = live(review).filter((r) => r.notRetrieved).length;
  const of = (test) => going.filter(test).map((r) => r.id);
  const unfetched = of((r) => !r.text);
  const none = of((r) => r.text === 'none');
  const abstract = of((r) => r.text === 'abstract');
  const agreed = live(review).every((r) => r.agreed?.[1]?.verdict);
  const both = markedAndJudged(review);
  const supply = `research fetch ${t} --paper <id> --file <paper.pdf>`;
  const cannot = `${supply}, or if it cannot be got: research fetch ${t} --paper <id> --not-retrieved`;
  return {
    done: `${going.length - unfetched.length} of ${going.length} fetched${none.length ? `; ${none.length} with no text at all` : ''}${marked ? `; ${marked} marked not retrieved` : ''}`,
    waiting: [
      ...(both.length ? [{ who: 'the user', what: `${markedOverVerdicts(t)}: ${some(both)}`, run: `research fetch ${t} --paper <id>` }] : []),
      ...(unfetched.length ? [{ who: 'Claude', optional: !agreed, what: `${unfetched.length} record(s) to fetch${agreed ? '' : ', once pass 1 is agreed'}`, run: `research fetch ${t}` }] : []),
      ...(none.length ? [{ who: 'the user', optional: true, what: `no text: supply the PDF, or the report counts them as not retrieved: ${some(none)}`, run: supply }] : []),
      ...(abstract.length ? [{ who: 'the user', optional: true, what: `abstract only, assessed on the abstract unless a PDF comes or it is marked: ${some(abstract)}`, run: cannot }] : []),
    ],
  };
}

function extractionStep(review, papers) {
  const missing = papers.filter((p) => !p.form);
  return {
    done: `${papers.length - missing.length} of ${papers.length} included papers extracted`,
    waiting: missing.length ? [{ who: 'Claude', what: missing.map((p) => `${p.record.id}: ${p.why}`).slice(0, 10).join('; '), run: `research extract ${review.topic}` }] : [],
  };
}

// Draft (Claude) or confirm (a person), from where each judgement stands.
function judgementStep(review, kind) {
  const t = review.topic;
  if (!trialsOf(review).length) return { done: 'no study is included yet', waiting: [] };
  const outcomes = outcomesOf(review);
  if (!outcomes.length) return { done: 'no outcome is named', waiting: kind === 'bias' ? [{ who: 'the user', what: 'name the outcomes to assess', run: `systematic bias ${t} --tool rob2|robins-i --outcome "<outcome>" --reviewer <initials>` }] : [] };
  const todo = [];
  let confirmed = 0;
  const single = [];
  const wait = (label, why, command) => {
    const drafting = /^(not drafted|open again)/.test(why);
    todo.push({
      who: drafting ? 'Claude' : 'the reviewers', what: `${label}: ${why}`,
      run: drafting ? `${command} --reviewer <initials>` : `${command} --reviewer <initials> writes the sheet; once filled in: systematic confirm ${t} --reviewer <initials> --file <that sheet>`,
    });
  };
  for (const outcome of outcomes) {
    if (kind === 'bias') {
      for (const trial of biasState(review, outcome)) {
        if (!trial.why) { confirmed++; if (trial.by.length === 1) single.push(`"${outcome}", ${trial.label} (${trial.by[0]})`); continue; }
        wait(`"${outcome}", ${trial.label}`, trial.why, biasCommand(review, outcome, trial) ?? `systematic bias ${t} --tool rob2|robins-i --outcome "${outcome}"`);
      }
    } else {
      const found = bodies(review, outcome);
      if (found.waiting.length) continue;
      for (const body of found.bodies.filter((b) => b.trials.length)) {
        const { why, by } = gradeJudged(review, outcome, body);
        if (why) wait(`"${outcome}", ${body.design}`, why, `systematic grade ${t} --outcome "${outcome}"`);
        else { confirmed++; if (by.length === 1) single.push(`"${outcome}", ${body.design} (${by[0]})`); }
      }
    }
  }
  if (single.length && !review.oneReviewer) {
    const again = kind === 'bias' ? `systematic bias ${t} --tool rob2|robins-i` : `systematic grade ${t}`;
    todo.push({ who: 'a second assessor', what: `${single.length} judgement(s) rest on one person: ${some(single)}`, run: `${again} --outcome "<outcome>" --reviewer <initials>, then systematic confirm` });
    todo.push({ who: 'the user', optional: true, what: 'only if one assessor is all there will be, and the user has said so: record it', run: `systematic one-reviewer ${t}` });
  }
  return { done: `${confirmed} confirmed${kind === 'grade' && !confirmed && !todo.length ? ' (waits for the risk of bias)' : ''}`, waiting: todo };
}

export function status(topic) {
  const review = load(topic);
  const records = live(review);
  const papers = gather(topic, review);
  const versions = review.protocol?.versions ?? [];
  const blockers = [...waiting(review)];
  const databases = [...new Map(review.searches.filter((s) => s.source && kindOf(s.source) === 'database').map((s) => [databaseKey(s.source), s.source])).values()];
  const { cutOff, alsoSeenNotFound } = stillOpen(review);
  const t = review.topic;
  const steps = [
    {
      step: 'protocol', done: versions.length ? `stored ${versions[0].date}, ${versions.length - 1} amendment(s)${versions[0].afterScreening ? '; stored after screening had begun' : versions[0].afterSuggestions ? '; stored after AI suggestions for screening' : ''}` : 'none stored',
      waiting: versions.length ? [] : [{ who: 'Claude and the user', what: 'write the protocol; the user approves and registers it', run: `systematic protocol ${t} --file <protocol.md>` }],
    },
    {
      step: 'search', done: `${records.length} records; databases: ${databases.join(', ') || 'none'}`,
      waiting: [
        ...(databases.length < 2 ? [{ who: 'Claude and the user', what: `${databases.length} database(s) searched; a systematic review needs at least two (PubMed and Europe PMC count as one)`, run: `research search ${t} --query "<query>"; for Embase, CENTRAL, Scopus or Web of Science the user searches and exports, then: systematic import ${t} --file <export> --database "<name>" --query "<strategy>" --date <yyyy-mm-dd>` }] : []),
        ...(cutOff ? [{ who: 'Claude', optional: true, what: `${cutOff.length} search(es) took fewer records than they found`, run: `${SEE_CUT}: ${some(cutOff.map((c) => `${c.source} "${c.query}"`))}` }] : []),
        ...(alsoSeenNotFound ? [{ who: 'Claude', optional: true, what: `seen in the web search but not found: ${some(alsoSeenNotFound)}`, run: `research search ${t} --query "<name>"` }] : []),
      ],
    },
    { step: 'duplicates', ...duplicateStep(review, records) },
    { step: 'screening pass 1', ...screeningStep(review, 1) },
    { step: 'full texts', ...textStep(review) },
    { step: 'screening pass 2', ...screeningStep(review, 2) },
    { step: 'extraction', ...extractionStep(review, papers) },
    { step: 'risk of bias', ...judgementStep(review, 'bias') },
    { step: 'certainty', ...judgementStep(review, 'grade') },
  ].map((s) => {
    const refused = blockers.filter((b) => b.step === s.step).map((b) => b.text);
    return { ...s, ...(refused.length ? { reportRefuses: refused } : {}) };
  });
  // Whether report would run is asked of the report itself.
  const report = (() => {
    try {
      const { name, missing } = buildReport(review, papers, { summary: false });
      return { ready: true, called: name, ...(missing.length ? { notSystematicBecause: missing } : {}), ...(review.judgements?.bias || review.judgements?.grade ? {} : { note: 'risk of bias and certainty would be reported as not assessed' }) };
    } catch (error) { return { ready: false, refusedBecause: oneLine(error) }; }
  })();
  const next = steps.find((s) => s.waiting.some((w) => !w.optional) || s.reportRefuses);
  steps.push({
    step: 'report', done: existsSync(join('research', t, 'prisma.svg')) ? 'written (run it again after any change)' : 'not written',
    waiting: report.ready ? [{ who: 'Claude', what: 'write the report files', run: `systematic report ${t}` }] : [],
  });
  return { topic: t, step: next?.step ?? 'report', report, steps };
}
