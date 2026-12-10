// Undoing an Organize from the change list it offered to download (echo-library-changes.csv:
// a "from","to" row per file moved). Pure: tested in test/undoplan.test.js.

/** Rows of a CSV file (quoted fields, "" for a quote, CRLF or LF). */
export function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}

/**
 * The moves that put files back where a change list says they were: [{ track, from, to }] for
 * applyPlan, from where each file is now (the list's "to") to where it was ("from").
 * Returns { plan, gone, blocked, bad }:
 *   gone:    files no longer where the list put them (moved, renamed or deleted since)
 *   blocked: files whose old place is taken by a file that stays
 *   bad:     true when the text isn't a change list
 */
export function undoMoves(text, tracks) {
  const rows = parseCsv(text);
  const head = rows[0]?.map((h) => h.trim().toLowerCase());
  if (!head || head[0] !== 'from' || head[1] !== 'to') return { plan: [], gone: 0, blocked: 0, bad: true };
  const at = new Map(tracks.map((t) => [t.path.toLowerCase(), t]));
  const plan = [];
  let gone = 0;
  for (const [from, to] of rows.slice(1)) {
    if (!from || !to || from === to) continue;
    const track = at.get(to.toLowerCase());
    if (!track) { gone++; continue; }
    plan.push({ track, from: track.path, to: from });
  }
  // A file staying where another one goes back to blocks it; one that moves away doesn't.
  const leaving = new Set(plan.map((m) => m.from.toLowerCase()));
  const ok = plan.filter((m) => {
    const there = at.get(m.to.toLowerCase());
    return !there || leaving.has(there.path.toLowerCase());
  });
  // Two rows sending files to one place: only the first goes.
  const seen = new Set();
  const out = ok.filter((m) => !seen.has(m.to.toLowerCase()) && seen.add(m.to.toLowerCase()));
  return { plan: out, gone, blocked: plan.length - out.length, bad: false };
}
