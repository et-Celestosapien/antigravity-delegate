// Which model does which job. Availability: `agy models`. Price, context, scores: OpenRouter's public model list
// (no key; it relays Artificial Analysis indexes). Fetched at most once a day, when a delegation needs it.
// Only ids and numbers are copied from the web, never descriptions.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const HOME = process.env.AGY_DELEGATE_HOME || join(homedir(), '.agy-delegate');
export const AGY = process.env.AGY_CMD ? JSON.parse(process.env.AGY_CMD) : ['agy'];
const SOURCE = process.env.AGY_MODELS_SOURCE || 'https://openrouter.ai/api/v1/models';
const FILE = join(HOME, 'models.json');
const DAY = 24 * 60 * 60 * 1000;
const MARGIN = 2; // index points a challenger needs, so benchmark noise does not flip a role
const EFFORT = { hard: 'high', coding: 'high', mechanical: 'medium', fallback: 'high' };
// Used only until the first successful refresh (chosen 2026-12-24).
const SEED = { hard: 'gemini-4-neon-high', coding: 'gemini-4-hydrogen-high', mechanical: 'gemini-4-hydrogen-medium', fallback: 'claude-sonnet-5-5-high' };

const baseOf = (id) => id.replace(/-(none|minimal|low|medium|high|xhigh|max)$/, '');
const isNum = (n) => typeof n === 'number' && Number.isFinite(n);

export function agy(args, options = {}) {
  return spawnSync(AGY[0], [...AGY.slice(1), ...args], { encoding: 'utf8', timeout: 60_000, ...options });
}

export function readJson(path, fallback) {
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')) : fallback;
}

export function readLedger() {
  const path = join(HOME, 'ledger.jsonl');
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8').split('\n').flatMap((line) => {
    try { const row = JSON.parse(line); return typeof row.model === 'string' ? [row] : []; } catch { return []; }
  });
}

export function listedIds() {
  const { stdout } = agy(['models']);
  return (stdout || '').split(/\r?\n/).map((l) => l.split('\t')).filter((p) => p.length >= 2 && /^[a-z0-9][a-z0-9.-]{2,60}$/.test(p[0])).map((p) => p[0]);
}

export function parseCatalog(json, ids) {
  const bySlug = new Map(json.data.map((m) => [m.id.replace(/^[^/]+\//, '').replaceAll('.', '-'), m]));
  const models = {};
  for (const base of new Set(ids.map(baseOf))) {
    const m = bySlug.get(base);
    if (!m) continue;
    const scores = m.benchmarks?.artificial_analysis ?? {};
    const design = (m.benchmarks?.design_arena ?? []).find((d) => d.category === 'fullstack')?.elo;
    models[base] = {
      codingIndex: isNum(scores.coding_agent_index) ? scores.coding_agent_index : null,
      intelligenceIndex: isNum(scores.intelligence_index) ? scores.intelligence_index : null,
      fullstackElo: isNum(design) ? design : null,
      inputUsd: +(Number(m.pricing?.prompt) * 1e6).toFixed(4),
      outputUsd: +(Number(m.pricing?.completion) * 1e6).toFixed(4),
      context: Number(m.context_length) || null,
      tools: (m.supported_parameters ?? []).includes('tools'),
    };
  }
  return models;
}

export function chooseRoles(models, ids, previous, ledger = []) {
  const roles = {};
  const poor = (base) => {
    const rows = ledger.filter((r) => baseOf(r.model) === base);
    return rows.length >= 5 && rows.filter((r) => r.firstPass).length / rows.length < 0.6;
  };
  const candidates = (prefix, role) => Object.entries(models)
    .map(([base, m]) => ({ base, id: `${base}-${EFFORT[role]}`, ...m }))
    .filter((m) => m.base.startsWith(prefix) && ids.includes(m.id) && m.tools && m.codingIndex !== null && m.outputUsd > 0 && !poor(m.base));
  const best = (list, role) => {
    const top = list.toSorted((a, b) => b.codingIndex - a.codingIndex || a.outputUsd - b.outputUsd)[0];
    const current = list.find((m) => m.id === previous[role]);
    return current && top.codingIndex - current.codingIndex < MARGIN ? current : top;
  };
  const cheapest = (list) => list.toSorted((a, b) => a.outputUsd - b.outputUsd || b.codingIndex - a.codingIndex)[0];

  const hard = candidates('gemini-', 'hard');
  if (hard.length) {
    const top = best(hard, 'hard');
    roles.hard = top.id;
    const affordable = candidates('gemini-', 'coding').filter((m) => m.outputUsd <= top.outputUsd * 0.6);
    roles.coding = affordable.length ? best(affordable, 'coding').id : top.id;
  }
  roles.mechanical = cheapest(candidates('gemini-', 'mechanical'))?.id;
  roles.fallback = cheapest(candidates('claude-', 'fallback'))?.id;
  // No scored candidate: keep what worked if agy still lists it, else any listed model of the same family.
  for (const role of Object.keys(EFFORT)) {
    if (roles[role]) continue;
    const prefix = role === 'fallback' ? 'claude-' : 'gemini-';
    roles[role] = ids.includes(previous[role]) ? previous[role]
      : ids.find((id) => id.startsWith(prefix) && id.endsWith(`-${EFFORT[role]}`)) ?? null;
  }
  return roles;
}

async function fetchCatalog() {
  if (existsSync(SOURCE)) return JSON.parse(readFileSync(SOURCE, 'utf8'));
  const response = await fetch(SOURCE, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

export async function loadModels({ force = false } = {}) {
  const saved = readJson(FILE, null);
  if (!force && saved && Date.now() - Date.parse(saved.checked) < DAY) return saved;
  const previous = saved?.roles ?? SEED;
  const ids = listedIds();
  if (!ids.length) return { ...(saved ?? { roles: SEED, models: {}, changes: [] }), warning: 'agy listed no models (signed out, or agy missing)' };

  const db = { checked: new Date().toISOString(), fetched: saved?.fetched ?? null, source: SOURCE, ids, models: saved?.models ?? {}, changes: saved?.changes ?? [] };
  try {
    db.models = parseCatalog(await fetchCatalog(), ids);
    db.fetched = db.checked;
  } catch (error) {
    db.warning = `benchmark source unreachable (${error.message}); using data from ${db.fetched ?? 'the built-in defaults'}`;
  }
  db.roles = chooseRoles(db.models, ids, previous, readLedger());
  db.unscored = [...new Set(ids.map(baseOf))].filter((b) => db.models[b]?.codingIndex == null);
  const day = db.checked.slice(0, 10);
  const known = new Set((saved?.ids ?? ids).map(baseOf));
  const now = new Set(ids.map(baseOf));
  db.changes = [
    ...Object.keys(EFFORT).filter((r) => db.roles[r] !== previous[r]).map((r) => `${day} ${r}: ${previous[r]} -> ${db.roles[r]}`),
    ...[...now].filter((b) => !known.has(b)).map((b) => `${day} new model: ${b}`),
    ...[...known].filter((b) => !now.has(b)).map((b) => `${day} retired: ${b}`),
    ...db.changes,
  ].slice(0, 20);
  mkdirSync(HOME, { recursive: true });
  writeFileSync(FILE, JSON.stringify(db, null, 2));
  return db;
}
