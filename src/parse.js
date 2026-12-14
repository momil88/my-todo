// Turns pasted text (e.g. a Google Keep note) into tasks.
// One task per line. Lines indented under a task (tab or 2+ spaces) become its subtasks.
// Checkboxes, bullets and numbers are removed; ticked lines are skipped.
const CHECKED = /^\s*(?:[-*+]\s*)?(?:\[[xX]\]|[☑☒✓✔✅])/;
const HEADER = /^(to ?do|todo list|to-do( list)?)\s*:?$/i;

function cleanLine(raw){
  return raw
    .replace(/^\s*(?:[-*+•·]\s*)?(?:\[ ?\]|[☐□○◯▢⬜])\s*/, '')   // checkbox with optional bullet
    .replace(/^\s*(?:[-*+•·▪►]|\d{1,3}[.)])\s+/, '')               // bullet or number
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
}
const indentOf = raw => raw.match(/^[\t ]*/)[0].replace(/\t/g, '    ').length;

export function parseList(text){
  let skipped = 0;
  const tasks = [];
  const lines = String(text).split(/\r?\n/).filter(l => l.trim());
  const base = lines.length ? Math.min(...lines.map(indentOf)) : 0;
  lines.forEach((raw, i) => {
    const t = cleanLine(raw);
    // A plain title line like "To do" at the very top isn't a task.
    if (i === 0 && HEADER.test(t) && !/\[|☐/.test(raw)) return;
    if (CHECKED.test(raw)){ skipped++; return; }
    if (!t) return;
    const parent = tasks[tasks.length - 1];
    if (parent && indentOf(raw) >= base + 2) parent.subs.push(t);
    else tasks.push({ text: t, subs: [] });
  });
  return { tasks, skipped };
}
