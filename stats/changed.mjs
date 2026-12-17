#!/usr/bin/env node
// Exit 0 if the figures or statuses differ between two live.json files, 1 if not.
// Timestamps (generatedAt, asOf, checkedAt) are ignored: a fresher run alone is not a change.
// A system's uptime counts only as displayed (0.1 % and whole days, nothing under a week), so
// the stored figure moving without changing the page is not a change either.
//   node stats/changed.mjs old.json new.json
import { readFile } from 'node:fs/promises';
import { shownUptime } from './uptime.mjs';

const load = async f => JSON.parse(await readFile(f, 'utf8'));
const essence = d => JSON.stringify({
  metrics: (d.metrics ?? []).map(m => [m.id, m.value, m.public, m.sentence, m.sentenceOne ?? null, m.sentenceAfter ?? null]),
  systems: (d.systems ?? []).map(s => [s.id, s.status, s.checkedAt === null, shownUptime(s.uptime)]),
});

const [a, b] = await Promise.all(process.argv.slice(2, 4).map(load));
process.exit(essence(a) === essence(b) ? 1 : 0);
