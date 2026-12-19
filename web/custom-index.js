/* Fixed, whole-percent indices. Missing measurements never receive a score or rank. */
(function (root) {
  'use strict';
  const WEIGHT_TOLERANCE = 1e-8;
  const RANK_TOLERANCE = 1e-6;
  const owns = (object, key) => Object.prototype.hasOwnProperty.call(object || {}, key);

  function validateWeights(data, entries) {
    if (!Array.isArray(entries) || !entries.length) throw new Error('Select at least one benchmark.');
    const cards = new Map(data.benchmarks.map(card => [card.id, card]));
    const seen = new Set(), families = new Set();
    const weights = entries.map(entry => {
      const card = cards.get(entry?.benchmarkId);
      if (!card) throw new Error('Every selected benchmark must exist in the repository.');
      if (seen.has(card.id)) throw new Error('Each benchmark card can be selected only once.');
      seen.add(card.id);
      const family = card.family_id || card.id;
      if (families.has(family)) throw new Error('Select at most one card from each benchmark family.');
      families.add(family);
      let percent = entry.weightPercent;
      // Solver results use fractions. Only remove floating point representation noise;
      // do not round a genuinely fractional percentage into an admissible weight.
      if (percent === undefined && typeof entry.weight === 'number') {
        const value = entry.weight * 100;
        if (Number.isFinite(value) && Math.abs(value - Math.round(value)) < WEIGHT_TOLERANCE) percent = Math.round(value);
      }
      if (!Number.isInteger(percent) || percent < 1 || percent > 100) throw new Error('Use positive whole-number percentage weights from 1 to 100.');
      if (entry.weight !== undefined && (!Number.isFinite(entry.weight) || Math.abs(entry.weight * 100 - percent) >= WEIGHT_TOLERANCE)) throw new Error('Weight and percentage must describe the same weight.');
      return {benchmarkId: card.id, name: card.name, weightPercent: percent, weight: percent / 100};
    });
    if (weights.reduce((sum, entry) => sum + entry.weightPercent, 0) !== 100) throw new Error('Benchmark weights must total exactly 100%.');
    return weights;
  }

  function evaluate(data, entries, modelIds) {
    const weights = validateWeights(data, entries);
    const cards = new Map(data.benchmarks.map(card => [card.id, card]));
    const byModel = new Map(data.models.map(model => [model.id, model]));
    const ids = modelIds === undefined ? data.models.map(model => model.id) : modelIds;
    if (!Array.isArray(ids) || new Set(ids).size !== ids.length || ids.some(id => !byModel.has(id))) throw new Error('Choose distinct model configuration IDs from the repository.');
    const benchmarks = weights.map(entry => cards.get(entry.benchmarkId));
    const rows = ids.map(id => {
      const model = byModel.get(id);
      const measurements = weights.map((entry, index) => {
        const card = benchmarks[index];
        const score = owns(card.scores, id) && Number.isFinite(card.scores[id]) ? card.scores[id] : null;
        return {benchmarkId: card.id, weightPercent: entry.weightPercent, score,
          provenance: score !== null && owns(card.score_provenance, id) ? card.score_provenance[id] : null};
      });
      const covered = measurements.filter(item => item.score !== null).length;
      const complete = covered === weights.length;
      return {id, name: model.name, score: complete ? measurements.reduce((sum, item) => sum + item.weightPercent * item.score, 0) : null,
        rank: null, covered, total: weights.length, coverage: `${covered}/${weights.length}`, complete, measurements};
    });
    // Equal scores retain the requested model order (the catalog order by default).
    const order = new Map(ids.map((id, index) => [id, index]));
    const actual = rows.filter(row => row.complete).sort((a, b) => b.score - a.score || order.get(a.id) - order.get(b.id));
    let previousScore = null, rank = 0;
    actual.forEach((row, index) => {
      if (previousScore === null || previousScore - row.score > RANK_TOLERANCE) {
        rank = index + 1;
        previousScore = row.score;
      }
      row.rank = rank;
    });
    return {weights, benchmarks, actual, incomplete: rows.filter(row => !row.complete), models: rows, totalBenchmarks: weights.length};
  }

  const api = Object.freeze({validateWeights, evaluate});
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.AACustomIndex = api;
})(typeof window === 'object' ? window : null);
