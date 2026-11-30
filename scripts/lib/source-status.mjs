import path from 'node:path';
import { readJson } from './storage.mjs';

export async function readRankingPolicy(root) {
  const editorial = await readJson(path.join(root, 'config/editorial.json'), {});
  const since = new Map();
  for (const [name, entry] of Object.entries(editorial)) {
    if (!entry.ranking_excluded_from) continue;
    const date = new Date(entry.ranking_excluded_from);
    if (entry.status !== 'deprecated' || !Number.isFinite(+date) || date.toISOString().slice(0,10) !== entry.ranking_excluded_from || date.getUTCDay() !== 1) throw new Error('Invalid ranking cutoff for ' + name);
    since.set(name.toLowerCase(), entry.ranking_excluded_from);
  }
  return { editorial, eligible: (name, week) => !since.has(name.toLowerCase()) || week < since.get(name.toLowerCase()) };
}

export function retainSnapshot(record, now, reason) {
  const checkedAt = now.toISOString();
  return { ...record, availability: 'unavailable', availability_reason: reason, availability_checked_at: checkedAt, unavailable_since: record.unavailable_since || checkedAt };
}
