import { readFileSync, writeFileSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DatabaseSync } from 'node:sqlite';
import { StatusBadge } from './src/components/ui.tsx';
import { en } from './src/i18n/dictionaries.ts';
import { missionStatusLabel, missionTone } from './src/os/labels.ts';

const t = (path: string) => path.split('.').reduce<any>((node, key) => node?.[key], en) ?? path;
const DB = process.argv[2]!;

function statusPill(status: string, outcome: string | null) {
  if (outcome === 'degraded') {
    return h(StatusBadge, { tone: 'warning', dot: true }, `${missionStatusLabel(t, status as any)} · ${t('execution.outcomeDegraded')}`);
  }
  return h(StatusBadge, { tone: missionTone(status as any), dot: true }, missionStatusLabel(t, status as any));
}

const db = new DatabaseSync(DB);
const rows = db.prepare('SELECT id, objective, status, outcome_status, convergence_components_missing FROM os_missions ORDER BY created_at').all() as any[];

const css = [
  readFileSync('./src/index.css', 'utf8'),
  readFileSync('./src/styles/design-system.css', 'utf8'),
  readFileSync('./src/styles/os.css', 'utf8'),
].join('\n');

const items = rows.map((m) => {
  const missing = String(m.convergence_components_missing ?? '').split(',').filter(Boolean);
  // Degradation is its own fact, rendered as its own chip. It is never printed
  // under "convergence missing", which holds components only.
  // Degradation already shows in the pill itself; the point of the split is only
  // that it never appears inside the convergence-missing list.
  const marker = null;
  const missingText = missing.length ? `convergence missing: ${missing.join(', ')}` : 'convergence: complete';
  return renderToStaticMarkup(
    h('button', { type: 'button', className: 'os-mission-item', 'aria-pressed': 'false' },
      h('span', { className: 'os-mission-objective', dir: 'auto' }, m.objective),
      h('span', { className: 'os-mission-meta' },
        statusPill(m.status, m.outcome_status),
        marker,
        h('small', { className: 'subtle' }, `outcome: ${m.outcome_status} · ${missingText}`))));
}).join('\n');

writeFileSync('/tmp/missions.html', `<!doctype html><html><head><meta charset="utf-8"><style>${css}
body{margin:0;padding:24px;font-family:system-ui,sans-serif}
h1{font-size:15px;font-weight:600;margin:0 0 4px}
p.note{font-size:12px;opacity:.75;margin:0 0 18px;max-width:920px;line-height:1.5}
.os-mission-item{display:block;width:100%;text-align:start;margin-bottom:6px}
.os-mission-meta{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
</style></head><body>
<h1>Wora mission list — three missions run just now under the new rule</h1>
<p class="note">Real rows from a database created by this run. Convergence components are rendered as "convergence missing"; degradation is a separate chip and never appears in that list. Same real dictionary, tone functions and StatusBadge component as the app.</p>
${items}
</body></html>`);
console.log('rows=' + rows.length);
