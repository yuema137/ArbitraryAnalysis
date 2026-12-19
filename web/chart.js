/* Original AA vertical report: provider-colored columns and an aligned benchmark mix. */
(() => {
  'use strict';
  const xml = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[char]));
  const palettes = {
    editorial: {background: '#f5f3ed', card: '#fffefa', ink: '#282923', muted: '#7c7d71', line: '#e3e3d9', accent: '#b54c2e', wash: '#f0eee6', pill: '#eaf0e7'},
    midnight: {background: '#17242c', card: '#20313a', ink: '#f6f2e8', muted: '#a2b1b4', line: '#35464e', accent: '#efab84', wash: '#293e47', pill: '#293f3c'},
  };
  function wrap(value, limit, maxLines = 2) {
    const words = value.trim().split(/\s+/), lines = [''];
    for (const word of words) {
      if (lines.at(-1) && lines.at(-1).length + word.length + 1 > limit && lines.length < maxLines) lines.push(word);
      else lines[lines.length - 1] += (lines.at(-1) ? ' ' : '') + word;
    }
    return lines;
  }
  function createReport(answer, data, options = {}) {
    const p = palettes[options.theme] || palettes.editorial;
    const title = (options.title || 'My Awesome Index').trim().slice(0, 72) || 'My Awesome Index';
    const width = 1440, height = 840;
    const models = new Map(data.models.map(model => [model.id, model]));
    const benchmarks = new Map(data.benchmarks.map(benchmark => [benchmark.id, benchmark]));
    const parts = [];
    const context = document.createElement('canvas').getContext('2d');
    const fitSize = (value, size, maxWidth, family = 'Arial') => {
      context.font = `${size}px ${family}`;
      return Math.min(size, size * maxWidth / Math.max(1, context.measureText(value).width));
    };
    const text = (x, y, content, {size = 22, color = p.ink, weight = 400, anchor = 'start', spacing = 0, family = 'Arial, Helvetica, sans-serif'} = {}) => parts.push(`<text x="${x}" y="${y}" font-family="${family}" font-size="${size}" font-weight="${weight}" fill="${color}" text-anchor="${anchor}" letter-spacing="${spacing}">${xml(content)}</text>`);
    const rect = (x, y, w, h, fill, radius = 0, stroke = '') => parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${radius}" fill="${fill}"${stroke ? ` stroke="${stroke}"` : ''}/>`);
    const line = (x1, y1, x2, y2, color = p.line, dashed = false) => parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}"${dashed ? ' stroke-dasharray="3 6"' : ''}/>`);
    const image = (x, y, w, h, uri) => parts.push(`<image x="${x}" y="${y}" width="${w}" height="${h}" href="${xml(uri)}"/>`);
    const freeModelIds = answer.freeModelIds || answer.settings?.freeModelIds || [];
    const rankingMode = answer.rankingMode || (freeModelIds.length === answer.actual.length ? 'free' : freeModelIds.length ? 'partial' : 'full');
    const manual = rankingMode === 'benchmarks';
    const expanded = (answer.addedModelIds || []).length > 0;
    const displayed = answer.actual.slice(0, 12);
    const displayedWeights = answer.weights.slice(0, 12);
    const targetPositions = answer.targetPositions || (answer.targetRanking || []).flatMap((id, index) => freeModelIds.includes(id) ? [] : [{id, position: index + 1}]);
    const status = manual ? 'YOUR BENCHMARKS. YOUR WEIGHTS.' : expanded ? 'MODELS ADDED · SAME INDEX' : rankingMode === 'free' ? 'ALL POSITIONS FREE' : rankingMode === 'partial' ? (answer.realized ? 'FIXED POSITIONS REALIZED' : 'FIXED POSITIONS NOT REALIZED') : (answer.realized ? 'TARGET ORDER REALIZED' : 'TARGET ORDER NOT REALIZED');
    const metadata = {
      schemaVersion: 2, project: 'Arbitrary Analysis', datasetId: data.id,
      sourceUrl: data.source_url, sourceSha256: data.source_sha256, retrievedAt: data.retrieved_at,
      sourceUrls: [...new Set(answer.weights.flatMap(entry => benchmarks.get(entry.benchmarkId)?.source_urls || []))],
      measurements: answer.weights.map(entry => ({benchmarkId: entry.benchmarkId, models: answer.actual.map(item => ({modelId: item.id, ...benchmarks.get(entry.benchmarkId)?.score_provenance?.[item.id]}))})),
      normalization: data.normalization, weights: answer.weights, constraints: answer.settings,
      targetRanking: answer.targetRanking, actualRanking: answer.actual, rankingMode, targetPositions, freeModelIds,
      modelConfigurations: answer.actual.map(item => models.get(item.id)),
      logoSources: answer.actual.map(item => window.AABrands.forModel(models.get(item.id)).source_url).filter(Boolean),
      targetRealized: answer.realized, minimumTargetGap: answer.margin, weightSource: answer.weightSource || 'program',
      originalTargetActual: answer.originalTargetActual, addedModelIds: answer.addedModelIds || [],
      optimization: {policy: answer.optimizationPolicy, minimumGap: answer.minimumGap, averagePairwiseGap: answer.averagePairwiseGap, primaryMinimumGap: answer.primaryMinimumGap, tolerance: answer.optimizationTolerance, secondaryStatus: answer.secondaryOptimizationStatus, primaryApplicable: !manual && rankingMode !== 'free', slopeMagnitude: answer.slopeMagnitude, regressionSlope: answer.regressionSlope, scoreStandardDeviation: answer.scoreStandardDeviation, scoreVariance: answer.scoreVariance},
      presentation: {title, theme: options.theme || 'editorial', layout: 'vertical-bars-with-benchmark-sidebar', brandMasthead: 'original-rheostat-seal-and-editorial-wordmark', displayedModelIds: displayed.map(item => item.id), totalRankedModels: answer.actual.length, displayedBenchmarkIds: displayedWeights.map(entry => entry.benchmarkId), totalBenchmarks: answer.weights.length},
    };
    parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="report-title report-desc"><title id="report-title">${xml(title)}</title><desc id="report-desc">Actual model scores sorted in descending order. Vertical columns use model-provider display colors. The aligned sidebar lists the benchmarks and ${manual ? 'user-selected' : 'program-selected'} weights. ${answer.actual.length > displayed.length ? `The chart shows the top ${displayed.length}; complete rankings are retained in metadata and JSON.` : ''} ${xml(status)}. ${manual ? 'No target order was requested.' : expanded ? 'Target constraints refer only to the original lineup; added models are inserted without refitting weights.' : rankingMode === 'partial' ? 'Only the declared fixed positions constrain this result; the other models fill the remaining positions.' : rankingMode === 'free' ? 'No target positions constrain this result.' : 'Every target position is fixed.'}</desc><metadata>${xml(JSON.stringify(metadata))}</metadata>`);
    rect(0, 0, width, height, p.background);
    // The AA seal and wordmark repeat the website masthead at publication scale.
    parts.push('<g id="aa-report-brand" aria-label="Arbitrary Analysis">');
    rect(43, 25, 78, 72, p.pill, 10);
    rect(40, 22, 78, 72, '#fffefa', 10, p.line);
    image(47, 27, 64, 59, document.getElementById('aa-mark').src);
    text(137, 71, 'Arbitrary Analysis', {size: 36, family: 'Georgia, Times New Roman, serif', weight: 700, spacing: -.9});
    parts.push('</g>');
    text(1400, 49, '100% Customized analysis of AI', {size: 19, color: p.muted, anchor: 'end'});
    text(1400, 78, 'LET THE COMMUNITY DEFINE WHAT IS “GOOD”.', {size: 12, color: p.accent, weight: 700, anchor: 'end', spacing: 1.2});
    text(40, 156, title, {size: fitSize(title, 55, 1358, 'Georgia'), family: 'Georgia, Times New Roman, serif'});
    text(42, 190, `${answer.actual.length > displayed.length ? `Top ${displayed.length} of ${answer.actual.length}` : answer.actual.length} models. ${answer.weights.length} benchmarks. One very convenient index.`, {size: 23, color: p.muted});
    text(1398, 190, status, {size: 15, color: answer.realized ? '#6b8a6a' : p.accent, weight: 700, anchor: 'end', spacing: 1});
    const panelTop = 215, panelHeight = 529;
    rect(40, panelTop, 950, panelHeight, p.card, 12, p.line);
    rect(1010, panelTop, 390, panelHeight, p.card, 12, p.line);
    text(68, 253, 'THE RANKING', {size: 17, weight: 700, spacing: 1.5});
    text(962, 253, 'COMPOSITE SCORE / 100', {size: 14, color: p.muted, anchor: 'end', spacing: .7});
    line(68, 272, 962, 272);
    const plot = {left: 100, right: 959, top: 310, bottom: 610};
    for (let tick = 0; tick <= 100; tick += 20) {
      const y = plot.bottom - (plot.bottom - plot.top) * tick / 100;
      line(plot.left, y, plot.right, y, p.line, tick > 0);
      text(83, y + 6, String(tick), {size: 16, color: p.muted, anchor: 'end'});
    }
    const slot = (plot.right - plot.left) / displayed.length;
    const barWidth = Math.min(56, slot * .56);
    displayed.forEach((item, index) => {
      const model = models.get(item.id);
      if (!model || !Number.isFinite(item.score)) throw new Error('Report contains an unknown model or invalid score.');
      for (const entry of answer.weights) if (!Number.isFinite(benchmarks.get(entry.benchmarkId)?.scores[item.id])) throw new Error('Report contains a missing score.');
      const brand = window.AABrands.forModel(model);
      const x = plot.left + slot * (index + .5);
      const barHeight = (plot.bottom - plot.top) * Math.max(0, Math.min(100, item.score)) / 100;
      const y = plot.bottom - barHeight;
      // Provider color encodes the model; weights are separate in the sidebar.
      rect(x - barWidth / 2, y, barWidth, barHeight, brand.color, 4);
      text(x, y - 13, item.score.toFixed(1), {size: fitSize(item.score.toFixed(1), 26, slot - 5), weight: 700, anchor: 'middle'});
      rect(x - 16, 627, 32, 32, '#fff', 6);
      if (brand.data_uri) image(x - 12, 631, 24, 24, brand.data_uri);
      const name = (model.foundation_name || model.name.replace(/\s*\([^)]*\)$/, ''))
        .replace(/^Claude\s+/, '').replace(/^GPT-/, '').replace(/^Gemini\s+/, '').replace(/^DeepSeek\s+/, 'DS ');
      const labels = wrap(name, Math.max(9, Math.floor(slot / 9)), 2);
      labels.forEach((label, i) => text(x, 680 + i * 22, label, {size: fitSize(label, 20, slot - 8), anchor: 'middle', weight: 600}));
      const records = answer.weights.map(entry => benchmarks.get(entry.benchmarkId)?.score_provenance?.[model.id]);
      const effortInfo = window.AAEffort.describe(model, records);
      if (effortInfo.label) text(x, 729, effortInfo.label, {size: fitSize(effortInfo.label, 15, slot - 8), color: p.muted, anchor: 'middle'});

    });
    // The benchmark mix is its own aligned card, not a second chart legend.
    text(1036, 253, answer.weights.length > displayedWeights.length ? `BENCHMARK MIX / ${displayedWeights.length} OF ${answer.weights.length}` : 'THE BENCHMARK MIX', {size: 17, weight: 700, spacing: 1.1});
    line(1036, 272, 1374, 272);
    const rowHeight = Math.min(62, 382 / Math.max(1, displayedWeights.length));
    displayedWeights.forEach((entry, index) => {
      const y = 290 + index * rowHeight;
      const labels = wrap(entry.name, 25, 2);
      const nameSize = rowHeight < 38 ? 17 : 20;
      const lineGap = rowHeight < 38 ? 13 : 20;
      const baseline = rowHeight < 38 ? 12 : 20;
      labels.forEach((label, i) => text(1036, y + baseline + i * lineGap, label, {size: fitSize(label, nameSize, 255), color: p.ink}));
      text(1373, y + (rowHeight < 38 ? 23 : labels.length === 1 ? 21 : 30), `${Math.round(entry.weight * 100)}%`, {size: rowHeight < 38 ? 22 : 28, weight: 700, anchor: 'end', color: p.accent});
      if (index < displayedWeights.length - 1) line(1036, y + rowHeight - 3, 1374, y + rowHeight - 3);
    });
    line(1036, 687, 1374, 687);
    text(1036, 715, answer.weights.length > displayedWeights.length ? 'FULL BENCHMARK MIX IN JSON / METADATA' : manual ? 'WEIGHTS SELECTED BY YOU' : 'WEIGHTS SELECTED BY THE PROGRAM', {size: 12, color: p.muted, spacing: .6});
    text(1373, 715, '100%', {size: 20, weight: 700, anchor: 'end'});
    line(40, 773, 1400, 773);
    text(40, 799, 'PUBLISHED SCORES. ADJUSTABLE CONCLUSIONS.', {size: 13, color: p.accent, weight: 700, spacing: 1.1});
    const fallback = answer.weights.some(entry => answer.actual.some(item => benchmarks.get(entry.benchmarkId)?.score_provenance?.[item.id]?.configuration_variant === 'default-fallback')) || answer.actual.some(item => models.get(item.id)?.configuration_variant === 'default-fallback');
    text(40, 822, `${fallback ? 'Default fallback used for some scores · ' : ''}Scores © their benchmark authors · credits at yuema137.github.io/arbitraryanalysis`, {size: 13, color: p.muted});
    text(1400, 799, `SNAPSHOT ${data.retrieved_at.slice(0, 10)} / ${data.source_sha256.slice(0, 8).toUpperCase()}`, {size: 13, color: p.muted, anchor: 'end'});
    const metrics = Number.isFinite(answer.margin) ? `Smallest gap between neighbours: ${answer.margin.toFixed(1)} pts` : '';
    text(1400, 822, metrics, {size: 13, color: p.muted, anchor: 'end'});
    parts.push('</svg>');
    return {svg: parts.join(''), width, height};
  }
  window.AAChart = {createReport};
})();
