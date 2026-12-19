/* Describe measured effort honestly: an undisclosed level is not an unsupported harness. */
(() => {
  const unknown = new Set(['', 'undisclosed', 'unknown', 'source-reported']);
  const unsupported = new Set(['not-applicable', 'not applicable', 'unsupported', 'n/a', 'no-effort-parameter']);
  function describe(model, records = []) {
    const effort = String(model?.effort || '').trim();
    if (effort !== 'source-reported') {
      if (unsupported.has(effort)) return {label: '', title: 'This source has no effort parameter.', levels: []};
      if (unknown.has(effort)) return {label: 'Not reported', title: 'The source did not report the effort level.', levels: []};
      const label = model.effective_effort ? `${effort} → ${model.effective_effort}` : effort;
      return {label, title: `Recorded effort: ${label}`, levels: [effort]};
    }
    const counts = new Map(); let undisclosed = 0, noParameter = 0;
    for (const record of records) {
      const value = String(record?.effort || '').trim();
      if (unsupported.has(value)) noParameter++;
      else if (unknown.has(value)) undisclosed++;
      else counts.set(value, (counts.get(value) || 0) + 1);
    }
    const levels = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(entry => entry[0]);
    const label = levels.length ? levels.slice(0, 2).join(' / ') + (levels.length > 2 ? '…' : '') : noParameter && !undisclosed ? '' : 'Not reported';
    const title = levels.length ? `Recorded source levels: ${levels.map(level => `${level} (${counts.get(level)})`).join(', ')}.${undisclosed ? ` ${undisclosed} source records did not disclose a level.` : ''}` : noParameter && !undisclosed ? 'These sources have no effort parameter.' : 'The sources did not report an effort level; this does not mean the harness has no effort control.';
    return {label, title, levels, undisclosed, noParameter};
  }
  window.AAEffort = Object.freeze({describe});
})();
