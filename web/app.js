/* Standalone browser app. No network requests, dependencies, or synthetic scores.
 * Publishing only builds a GitHub link; the user opens it. */
(() => {
  'use strict';
  const DATA = JSON.parse(document.getElementById('dataset').textContent);
  const SITE = JSON.parse(document.getElementById('site-config')?.textContent || '{}');
  const $ = id => document.getElementById(id);
  const mark = $('aa-mark');
  const favicon = document.createElement('link');
  favicon.rel = 'icon'; favicon.href = mark.src; document.head.append(favicon);
  const footerMark = document.querySelector('.method-mark');
  if (footerMark) footerMark.innerHTML = `<img src="${mark.src}" alt="AA sliding rheostat mark" width="48" height="44">`;

  const models = new Map(DATA.models.map(model => [model.id, model]));
  const defaults = DATA.default_model_ids || DATA.models.slice(0, 8).map(model => model.id);
  const groups = new Map((DATA.model_groups || []).map(group => [group.id, group]));
  const storageKey = 'arbitrary-analysis-preview-v7-source-settings';
  const indexNameKey = 'arbitrary-analysis-index-name-v1';
  const githubUserKey = 'arbitrary-analysis-github-user-v1';
  const rankingTags = new Set(), manualTags = new Set();
  const rankingDraftTags = new Set(), manualDraftTags = new Set();
  const tagCatalog = DATA.benchmark_tags || [];
  function matchBenchmarkTags(tags, required, descriptors = tagCatalog) {
    const selectedTags = [...required];
    if (!selectedTags.length) return true;
    const dimensions = new Map(descriptors.map(tag => [tag.id, tag.dimension || 'other']));
    const groups = new Map();
    for (const tag of selectedTags) {
      const dimension = dimensions.get(tag) || 'other';
      if (!groups.has(dimension)) groups.set(dimension, []);
      groups.get(dimension).push(tag);
    }
    return [...groups.values()].every(group => group.some(tag => (tags || []).includes(tag)));
  }
  let selected = [...defaults];
  let freeModelIds = new Set();
  let result = null;
  let dragId = null;
  let revision = 0;
  let toastTimer;
  let solveSequence = 0;
  let activeSolveController = null;
  const generationNote = document.querySelector('.generation-note');
  const defaultGenerationNote = generationNote.textContent;
  function restoreGenerateControls(note = defaultGenerationNote) {
    $('generate-button').disabled = false;
    $('generate-button').innerHTML = 'Generate index <span aria-hidden="true">→</span>';
    generationNote.textContent = note;
  }
  const escape = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const shortName = model => (model.foundation_name || model.name.replace(/\s*\([^)]*\)$/, '')) + (model.configuration_variant === 'default-fallback' ? ' · Default fallback' : '');
  const brandStyle = model => {
    const brand = window.AABrands.forModel(model);
    return `--provider-color:${brand.color};--provider-tint:${brand.tint}`;
  };
  const providerLogo = model => {
    const brand = window.AABrands.forModel(model);
    return brand.data_uri
      ? `<span class="provider-logo" title="${escape(brand.name)}"><img src="${brand.data_uri}" alt="${escape(brand.name)} logo" draggable="false" width="26" height="26"></span>`
      : '<span class="provider-logo provider-unverified" title="Official logo not yet verified" aria-label="Official logo not yet verified"><span aria-hidden="true">◇</span></span>';
  };

  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    const savedName = localStorage.getItem(indexNameKey);
    if (savedName !== null) $('chart-title').value = savedName.slice(0, 72);
    if (savedName === null && typeof saved?.indexName === 'string') $('chart-title').value = saved.indexName.slice(0, 72);
    if (Array.isArray(saved?.selected) && saved.selected.length > 0 && new Set(saved.selected).size === saved.selected.length && saved.selected.every(id => models.has(id))) selected = saved.selected;
    if (Array.isArray(saved?.freeModelIds)) freeModelIds = new Set(saved.freeModelIds.filter(id => selected.includes(id)));
  } catch (_) { /* Storage may be unavailable on file URLs. */ }

  function toast(message) {
    $('toast').textContent = message;
    $('toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $('toast').hidden = true; }, 2400);
  }

  function persist() {
    try { localStorage.setItem(storageKey, JSON.stringify({selected, freeModelIds: [...freeModelIds].filter(id => selected.includes(id))})); localStorage.setItem(indexNameKey, $('chart-title').value); } catch (_) { /* Optional persistence. */ }
  }

  function readSettings() {
    const settings = {
      minBenchmarks: Number($('min-benchmarks').value),
      maxBenchmarks: Number($('max-benchmarks').value),
      minWeight: Number($('min-weight').value) / 100,
      maxWeight: Number($('max-weight').value) / 100,
      benchmarkIds: [...document.querySelectorAll('[name="benchmark"]:checked')].map(input => input.value),
      benchmarkTags: [...rankingTags], benchmarkTagLogic: 'union-within-axis-intersection-across-axes',
      freeModelIds: selected.filter(id => freeModelIds.has(id)),
    };
    settings.benchmarkBounds = {};
    for (const card of document.querySelectorAll('.benchmark-card')) {
      const min = card.querySelector('[data-bound="min"]').value;
      const max = card.querySelector('[data-bound="max"]').value;
      settings.benchmarkBounds[card.dataset.benchmarkId] = {
        min: min === '' ? settings.minWeight : Number(min) / 100,
        max: max === '' ? settings.maxWeight : Number(max) / 100,
      };
    }
    return settings;
  }

  function eligibleBenchmarks(settings = readSettings()) {
    return DATA.benchmarks.filter(benchmark => settings.benchmarkIds.includes(benchmark.id) && matchBenchmarkTags(benchmark.tags, settings.benchmarkTags || []) && selected.every(id => Number.isFinite(benchmark.scores[id])));
  }

  function updateCoverage() {
    const eligible = eligibleBenchmarks();
    const familyCount = new Set(eligible.map(benchmark => benchmark.family_id || benchmark.id)).size;
    $('eligible-count').textContent = `${familyCount} benchmarks`;
    $('coverage-summary').textContent = `${familyCount} benchmarks have scores for all ${selected.length} of your models.`;
    for (const card of document.querySelectorAll('.benchmark-card')) {
      const benchmark = DATA.benchmarks.find(b => b.id === card.dataset.benchmarkId);
      const covered = selected.filter(id => Number.isFinite(benchmark.scores[id])).length;
      const label = card.querySelector('[data-card-coverage]');
      label.textContent = `${covered}/${selected.length} selected models · ${Object.keys(benchmark.scores).length} recorded configurations${benchmark.maintenance_status === 'archived' ? ' · archived' : benchmark.recent_activity ? ' · recent dated activity' : ' · activity not recently verified'}`;
      const measurements = card.querySelector('[data-card-measurements]');
      if (measurements) measurements.innerHTML = selected.filter(id => Number.isFinite(benchmark.scores[id])).map(id => {
        const model = models.get(id), record = benchmark.score_provenance?.[id];
        const effort = record?.effort || model.effort;
        const value = record ? `${record.raw_value} ${record.raw_unit}` : `${(benchmark.scores[id] * 100).toFixed(1)} normalized`;
        const protocol = record?.protocol?.harness || (typeof record?.protocol === 'string' ? record.protocol : benchmark.protocol);
        return `<div class="measurement-row"><strong>${escape(model.foundation_name || model.name)}</strong><span>${escape(value)}</span><small>${escape(window.AAEffort.describe({effort}).label) ? `Effort: ${escape(window.AAEffort.describe({effort}).label)}` : ''}</small><a href="${escape(benchmark.public_url)}" target="_blank" rel="noopener noreferrer">Source ↗</a></div>`;
      }).join('') || '<p>No published measurements for this selection.</p>';
      label.classList.toggle('complete', covered === selected.length);
      card.classList.toggle('uncovered', covered !== selected.length);
    }
  }

  function invalidate() {
    revision++;
    if (activeSolveController) { solveSequence++; activeSolveController.abort(); activeSolveController = null; }
    restoreGenerateControls();
    result = null;
    renderChart();
    $('form-error').hidden = true;
    $('result-content').innerHTML = `<div class="empty-result"><span class="empty-symbol" aria-hidden="true">∑</span><div><h3>No index yet.</h3><p>Generate one to see which benchmarks it uses, how much each one counts, and the final ranking. Changing the models or rules clears the previous result.</p></div></div>`;
    updateCoverage();
    refreshEffortLabels();
    persist();
  }

  function effortDescription(model, benchmarks) {
    return window.AAEffort.describe(model, benchmarks.filter(benchmark => Number.isFinite(benchmark.scores[model.id])).map(benchmark => benchmark.score_provenance?.[model.id]));
  }
  function refreshEffortLabels(benchmarks = eligibleBenchmarks()) {
    for (const control of document.querySelectorAll('.effort-select')) {
      const model = models.get(control.value);
      if (!model) continue;
      const description = effortDescription(model, benchmarks);
      const option = control.selectedOptions[0];
      if (option) { option.textContent = description.label; option.title = description.title; }
      control.title = description.title;
      control.classList.toggle('effort-unspecified', !description.label);
    }
  }
  function renderRanking() {
    const effortPool = eligibleBenchmarks();
    $('ranking-list').innerHTML = selected.map((id, index) => {
      const model = models.get(id);
      const configurations = {...(groups.get(model.source_settings_group_id || model.foundation_id)?.configurations || {[model.effort]: id})};
      // A restored exact configuration can differ from the group's representative.
      // Always include it so the displayed effort matches the measurement in use.
      if (!Object.values(configurations).includes(id)) configurations.current = id;
      const effortOptions = Object.entries(configurations).map(([effort, configId]) => {
        const configuration = models.get(configId);
        const description = effortDescription(configuration || {effort}, effortPool);
        return `<option value="${escape(configId)}" title="${escape(description.title)}" ${configId === id ? 'selected' : ''}>${escape(description.label)}</option>`;
      }).join('');
      const free = freeModelIds.has(id);
      const effortInfo = effortDescription(model, effortPool);
      const concreteEffort = Boolean(effortInfo.label);
      return `<li class="model-row${free ? ' is-free' : ''}" style="${brandStyle(model)}" data-brand="${escape(window.AABrands.forModel(model).id)}" data-id="${escape(id)}" draggable="true"><span class="target-slot" title="${free ? 'Position is free' : `Fixed position ${index + 1}`}">${free ? '—' : index + 1}</span><span class="drag-handle" aria-hidden="true">⠿</span>${providerLogo(model)}<div class="model-identity"><span class="model-name" title="${escape(shortName(model))}">${escape(model.foundation_name || shortName(model))}</span><select class="effort-select${concreteEffort ? '' : ' effort-unspecified'}" title="${escape(effortInfo.title)}" aria-label="Effort for ${escape(shortName(model))}" data-effort-config="${escape(id)}">${effortOptions}</select></div><button type="button" class="visibility-toggle" data-action="visibility" aria-pressed="${free}" aria-label="${free ? 'Show' : 'Hide'} fixed position for ${escape(shortName(model))}" title="${free ? `Fix this model at position ${index + 1}` : 'Let this model take any remaining position; it still participates in the index'}">${free ? 'Show' : 'Hide'}</button><div class="row-controls"><button type="button" data-action="up" aria-label="Move ${escape(model.name)} up" ${index === 0 ? 'disabled' : ''}>↑</button><button type="button" data-action="down" aria-label="Move ${escape(model.name)} down" ${index === selected.length - 1 ? 'disabled' : ''}>↓</button><button type="button" class="remove-model" data-action="remove" aria-label="Remove ${escape(model.name)}">×</button></div></li>`;
    }).join('');
    $('selected-count').textContent = `${selected.length - selected.filter(id => freeModelIds.has(id)).length} fixed · ${selected.filter(id => freeModelIds.has(id)).length} free`;
    document.querySelector('.list-caption > span').innerHTML = '<span class="drag-instruction-icon" aria-hidden="true">⠿</span> Drag to set positions. Hide to leave a position free.';
    $('available-count').textContent = `${models.size - selected.length} more in the library`;
    updateCoverage();
  }

  function moveModel(id, target) {
    const index = selected.indexOf(id);
    if (index < 0 || target < 0 || target >= selected.length || index === target) return;
    selected.splice(index, 1);
    selected.splice(target, 0, id);
    renderRanking();
    invalidate();
  }

  $('ranking-list').addEventListener('click', event => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const id = button.closest('.model-row').dataset.id;
    const index = selected.indexOf(id);
    if (button.dataset.action === 'visibility') {
      if (freeModelIds.has(id)) freeModelIds.delete(id); else freeModelIds.add(id);
      renderRanking();
      invalidate();
      $('ranking-list').querySelector(`[data-id="${CSS.escape(id)}"] .visibility-toggle`)?.focus({preventScroll:true});
    } else if (button.dataset.action === 'remove') {
      if (selected.length <= 2) return toast('Keep at least two models in your ranking.');
      selected.splice(index, 1);
      freeModelIds.delete(id);
      renderRanking();
      invalidate();
    } else {
      const direction = button.dataset.action;
      moveModel(id, index + (direction === 'up' ? -1 : 1));
      $('ranking-list').querySelector(`[data-id="${CSS.escape(id)}"] [data-action="${direction}"]`)?.focus();
    }
  });

  $('ranking-list').addEventListener('change', event => {
    const control = event.target.closest('[data-effort-config]');
    if (!control) return;
    const index = selected.indexOf(control.dataset.effortConfig);
    if (index < 0 || !models.has(control.value)) return;
    if (selected.includes(control.value) && selected[index] !== control.value) { control.value = selected[index]; toast('That configuration is already in your ranking.'); return; }
    const previousId = selected[index];
    const wasFree = freeModelIds.delete(previousId);
    selected[index] = control.value;
    if (wasFree) freeModelIds.add(control.value);
    renderRanking();
    invalidate();
  });

  const rankingList = $('ranking-list');
  const rankingPanel = rankingList.closest('.ranking-panel');
  function clearDropIndicator() {
    rankingList.querySelectorAll('.drop-before,.drop-after').forEach(row => row.classList.remove('drop-before', 'drop-after'));
  }
  function clearDragStyles() {
    clearDropIndicator();
    rankingList.querySelectorAll('.dragging').forEach(row => row.classList.remove('dragging'));
  }
  // Resolve an insertion slot from pointer geometry, including gaps and both ends.
  // Excluding the dragged row keeps slot indices aligned with the remaining models.
  function showDropPosition(clientY, id) {
    const rows = [...rankingList.querySelectorAll('.model-row')].filter(row => row.dataset.id !== id);
    const next = rows.findIndex(row => {
      const box = row.getBoundingClientRect();
      return clientY < box.top + box.height / 2;
    });
    const position = next < 0 ? rows.length : next;
    clearDropIndicator();
    if (rows.length) {
      const anchor = rows[Math.min(position, rows.length - 1)];
      anchor.classList.add(position === rows.length ? 'drop-after' : 'drop-before');
    }
    return position;
  }
  function scrollRanking(clientY) {
    const box = rankingList.getBoundingClientRect();
    if (clientY < box.top + 24) rankingList.scrollTop -= 12;
    else if (clientY > box.bottom - 24) rankingList.scrollTop += 12;
  }
  rankingList.addEventListener('dragstart', event => {
    if (event.target.closest('button,select,input')) return event.preventDefault();
    const row = event.target.closest('.model-row');
    if (!row) return;
    dragId = row.dataset.id;
    event.dataTransfer.setData('text/plain', dragId);
    event.dataTransfer.effectAllowed = 'move';
    row.classList.add('dragging');
  });
  rankingPanel.addEventListener('dragover', event => {
    if (!dragId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    scrollRanking(event.clientY);
    showDropPosition(event.clientY, dragId);
  });
  rankingPanel.addEventListener('dragleave', event => {
    if (!rankingPanel.contains(event.relatedTarget)) clearDropIndicator();
  });
  rankingPanel.addEventListener('drop', event => {
    if (!dragId) return;
    event.preventDefault();
    const id = dragId;
    const target = showDropPosition(event.clientY, id);
    dragId = null;
    clearDragStyles();
    moveModel(id, target);
  });
  rankingList.addEventListener('dragend', () => { dragId = null; clearDragStyles(); });
  let touchDragId = null;
  rankingList.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'touch' || !event.target.closest('.drag-handle')) return;
    event.preventDefault();
    touchDragId = event.target.closest('.model-row').dataset.id;
    event.target.closest('.model-row').classList.add('dragging');
    rankingList.setPointerCapture(event.pointerId);
    showDropPosition(event.clientY, touchDragId);
  });
  rankingList.addEventListener('pointermove', event => {
    if (!touchDragId) return;
    event.preventDefault();
    const box = rankingPanel.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) {
      clearDropIndicator();
      return;
    }
    scrollRanking(event.clientY);
    showDropPosition(event.clientY, touchDragId);
  });
  rankingList.addEventListener('pointerup', event => {
    if (!touchDragId) return;
    const id = touchDragId;
    const box = rankingPanel.getBoundingClientRect();
    const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
    const target = inside ? showDropPosition(event.clientY, id) : -1;
    touchDragId = null;
    clearDragStyles();
    moveModel(id, target);
  });
  rankingList.addEventListener('pointercancel', () => { touchDragId = null; clearDragStyles(); });

  function renderLibrary() {
    const query = $('model-search').value.toLowerCase().trim();
    const found = DATA.models.filter(model => `${model.name} ${model.provider}`.toLowerCase().includes(query));
    $('library-count').textContent = `${found.length} models`;
    $('model-library').innerHTML = found.length ? found.map(model => `<div class="library-row" style="${brandStyle(model)}">${providerLogo(model)}<div class="model-identity"><div class="model-name">${escape(model.name)}</div><div class="model-meta">${escape(model.provider)} · Model configuration</div></div><button type="button" data-add="${escape(model.id)}" ${selected.includes(model.id) ? 'disabled' : ''}>${selected.includes(model.id) ? 'Added ✓' : '+ Add'}</button></div>`).join('') : '<p class="small-note" style="padding:20px 10px">No matching models in this starting snapshot.</p>';
  }
  $('add-model-button').addEventListener('click', () => {
    $('model-search').value = '';
    renderLibrary();
    $('model-dialog').showModal();
    $('model-search').focus();
  });
  $('model-search').addEventListener('input', renderLibrary);
  $('model-library').addEventListener('click', event => {
    const button = event.target.closest('[data-add]');
    if (!button || selected.includes(button.dataset.add)) return;
    selected.push(button.dataset.add);
    renderRanking();
    renderLibrary();
    invalidate();
    toast(`${shortName(models.get(button.dataset.add))} added to your ranking.`);
  });
  document.querySelectorAll('.close-dialog').forEach(button => button.addEventListener('click', () => button.closest('dialog').close()));
  document.querySelectorAll('dialog').forEach(dialog => dialog.addEventListener('click', event => { if (event.target === dialog) { const rect = dialog.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close(); } }));
  for (const id of ['sources-button', 'coverage-button']) $(id).addEventListener('click', () => $('sources-dialog').showModal());
  $('reset-button').addEventListener('click', () => { selected = [...defaults]; freeModelIds.clear(); renderRanking(); invalidate(); toast('Starting model list restored.'); });

  $('benchmark-options').innerHTML = DATA.benchmarks.map(benchmark => `<div class="benchmark-card" data-benchmark-id="${escape(benchmark.id)}"><label class="benchmark-option"><input type="checkbox" name="benchmark" value="${escape(benchmark.id)}" ${benchmark.maintenance_status === 'archived' ? '' : 'checked'}><span>${escape(benchmark.name)}</span><small>${escape(benchmark.category)}</small></label><div class="card-coverage" data-card-coverage></div><details class="measurement-details"><summary>Published scores & settings</summary><div data-card-measurements></div></details><details class="benchmark-constraints"><summary>Individual weight bounds</summary><div class="card-bound-pair"><label>Minimum (%)<input data-bound="min" type="number" min="1" max="100" step="1" placeholder="Inherit default" aria-label="${escape(benchmark.name)} minimum weight percent"></label><label>Maximum (%)<input data-bound="max" type="number" min="1" max="100" step="1" placeholder="Inherit default" aria-label="${escape(benchmark.name)} maximum weight percent"></label></div><p>Applies if selected. The program chooses the weight.</p></details></div>`).join('');
  function filterBenchmarkCards() {
    const query = $('benchmark-search').value.toLowerCase().trim();
    for (const card of document.querySelectorAll('.benchmark-card')) {
      const benchmark = DATA.benchmarks.find(b => b.id === card.dataset.benchmarkId);
      card.hidden = Boolean(!matchBenchmarkTags(benchmark.tags, rankingTags) || (query && !`${benchmark.name} ${benchmark.category} ${benchmark.protocol}`.toLowerCase().includes(query)));
    }
  }
  $('benchmark-search').addEventListener('input', filterBenchmarkCards);
  document.querySelectorAll('.settings-panel input:not(#benchmark-search)').forEach(input => input.addEventListener('input', invalidate));

  // Gaussian elimination with pivoting; the solver below has at most 3 variables.
  function linearSolve(rows, rhs) {
    const n = rhs.length;
    const matrix = rows.map((row, i) => [...row, rhs[i]]);
    for (let column = 0; column < n; column++) {
      let pivot = column;
      for (let row = column + 1; row < n; row++) if (Math.abs(matrix[row][column]) > Math.abs(matrix[pivot][column])) pivot = row;
      if (Math.abs(matrix[pivot][column]) < 1e-10) return null;
      [matrix[column], matrix[pivot]] = [matrix[pivot], matrix[column]];
      const scale = matrix[column][column];
      for (let j = column; j <= n; j++) matrix[column][j] /= scale;
      for (let row = 0; row < n; row++) {
        if (row === column) continue;
        const factor = matrix[row][column];
        for (let j = column; j <= n; j++) matrix[row][j] -= factor * matrix[column][j];
      }
    }
    return matrix.map(row => row[n]);
  }

  function combinations(size, count, callback, prefix = [], start = 0) {
    if (prefix.length === count) { callback(prefix); return; }
    for (let i = start; i <= size - count + prefix.length; i++) combinations(size, count, callback, [...prefix, i], i + 1);
  }

  const OPTIMIZATION_TOLERANCE = 1e-8;
  const OPTIMIZATION_POLICY = 'Lexicographic: maximize minimum target-adjacent gap, then maximize mean target-pairwise gap while preserving the primary optimum.';

  function scoreOptimization(weights, benchmarks, ranking) {
    const byId = new Map(benchmarks.map(benchmark => [benchmark.id, benchmark]));
    const scores = ranking.map(id => ({id, name: models.get(id)?.name || id,
      score: weights.reduce((sum, entry) => sum + 100 * entry.weight * byId.get(entry.benchmarkId).scores[id], 0)}));
    if (scores.some(item => !Number.isFinite(item.score))) throw new Error('Invalid independently rescored model score.');
    const minimumGap = Math.min(...scores.slice(0, -1).map((item, i) => item.score - scores[i + 1].score));
    const pairs = ranking.length * (ranking.length - 1) / 2;
    const averagePairwiseGap = scores.reduce((sum, item, i) => sum + (ranking.length - 1 - 2 * i) * item.score, 0) / pairs;
    const actual = [...scores].sort((a, b) => b.score - a.score);
    const mean = actual.reduce((sum, item) => sum + item.score, 0) / actual.length;
    const scoreVariance = actual.reduce((sum, item) => sum + (item.score - mean) ** 2, 0) / actual.length;
    const rankCenter = (actual.length + 1) / 2;
    const rankSumSquares = actual.length * (actual.length ** 2 - 1) / 12;
    const regressionSlope = rankSumSquares ? actual.reduce((sum, item, i) => sum + (i + 1 - rankCenter) * (item.score - mean), 0) / rankSumSquares : 0;
    return {margin: minimumGap, minimumGap, averagePairwiseGap, realized: minimumGap > 1e-6,
      actual, regressionSlope, slopeMagnitude: Math.abs(regressionSlope), scoreVariance,
      scoreStandardDeviation: Math.sqrt(Math.max(0, scoreVariance))};
  }

  function optimizationMetadata(answer, primaryMinimumGap, status) {
    return {...answer, primaryMinimumGap, optimizationPolicy: OPTIMIZATION_POLICY,
      optimizationTolerance: OPTIMIZATION_TOLERANCE, secondaryOptimizationStatus: status};
  }

  function solveSubset(subset, ranking, settings, stage = {}) {
    const k = subset.length;
    if (new Set(subset.map(benchmark => benchmark.family_id || benchmark.id)).size !== k) return null;
    const bounds = subset.map(benchmark => settings.benchmarkBounds?.[benchmark.id] || {min: settings.minWeight, max: settings.maxWeight});
    if (bounds.reduce((sum, b) => sum + b.min, 0) > 1 + 1e-9 || bounds.reduce((sum, b) => sum + b.max, 0) < 1 - 1e-9) return null;
    const constraints = [];
    const add = (a, b) => constraints.push({a, b});
    for (let j = 0; j < k - 1; j++) {
      const upper = Array(k).fill(0); upper[j] = 1;
      add(upper, bounds[j].max);
      add(upper.map(value => -value), -bounds[j].min);
    }
    const finalWeight = Array(k).fill(1); finalWeight[k - 1] = 0;
    add(finalWeight, 1 - bounds[k - 1].min);
    add(finalWeight.map(value => -value), bounds[k - 1].max - 1);
    for (let i = 0; i < ranking.length - 1; i++) {
      const differences = subset.map(benchmark => 100 * (benchmark.scores[ranking[i]] - benchmark.scores[ranking[i + 1]]));
      add([...differences.slice(0, -1).map(value => differences[k - 1] - value), 1], differences[k - 1]);
    }
    const delta = Array(k).fill(0); delta[k - 1] = 1;
    add(delta, 100); add(delta.map(value => -value), 100);
    const visitVertices = callback => combinations(constraints.length, k, indices => {
      const active = indices.map(index => constraints[index]);
      const solution = linearSolve(active.map(item => item.a), active.map(item => item.b));
      if (!solution || solution.some(value => !Number.isFinite(value))) return;
      if (constraints.some(item => item.a.reduce((sum, value, j) => sum + value * solution[j], 0) > item.b + 1e-7)) return;
      const values = solution.slice(0, -1);
      values.push(1 - values.reduce((sum, value) => sum + value, 0));
      const weights = subset.map((benchmark, j) => ({benchmarkId: benchmark.id, name: benchmark.name, weight: values[j]}));
      callback({weights, ...scoreOptimization(weights, subset, ranking)});
    });
    let primary = stage.primary || null;
    if (!primary) visitVertices(answer => { if (!primary || answer.minimumGap > primary.minimumGap) primary = answer; });
    if (!primary) return null;
    if (stage.primaryOnly || !primary.realized) return optimizationMetadata(primary, primary.minimumGap, 'skipped_unrealized_target');
    const primaryMinimumGap = stage.primaryMinimumGap ?? primary.minimumGap;
    // A second LP on the primary-optimal face, never an epsilon-weighted tradeoff.
    add(delta.map(value => -value), -primaryMinimumGap);
    let secondary = null;
    visitVertices(answer => {
      if (!answer.realized || answer.minimumGap < primaryMinimumGap - OPTIMIZATION_TOLERANCE) return;
      if (!secondary || answer.averagePairwiseGap > secondary.averagePairwiseGap) secondary = answer;
    });
    return optimizationMetadata(secondary || primary, primaryMinimumGap, secondary ? 'optimal' : 'invalid_solution');
  }

  function optimize(benchmarks, ranking, settings) {
    const candidates = [];
    let subsetsExamined = 0;
    const ceiling = Math.min(settings.maxBenchmarks, benchmarks.length);
    for (let size = settings.minBenchmarks; size <= ceiling; size++) {
      combinations(benchmarks.length, size, indices => {
        subsetsExamined++;
        const subset = indices.map(index => benchmarks[index]);
        const primary = solveSubset(subset, ranking, settings, {primaryOnly: true});
        if (primary) candidates.push({subset, primary});
      });
    }
    if (!candidates.length) return null;
    const primary = candidates.reduce((best, entry) => entry.primary.minimumGap > best.minimumGap ? entry.primary : best, candidates[0].primary);
    if (!primary.realized) return {...optimizationMetadata(primary, primary.minimumGap, 'skipped_unrealized_target'), subsetsExamined};
    let best = null;
    for (const entry of candidates) {
      if (entry.primary.minimumGap < primary.minimumGap - OPTIMIZATION_TOLERANCE) continue;
      const answer = solveSubset(entry.subset, ranking, settings, {primary: entry.primary, primaryMinimumGap: primary.minimumGap});
      if (answer.secondaryOptimizationStatus !== 'optimal' || answer.minimumGap < primary.minimumGap - OPTIMIZATION_TOLERANCE) continue;
      if (!best || answer.averagePairwiseGap > best.averagePairwiseGap) best = answer;
    }
    return {...(best || optimizationMetadata(primary, primary.minimumGap, 'invalid_solution')), subsetsExamined};
  }

  async function optimizeRepository(benchmarks, ranking, settings, options = {}) {
    if ((settings.freeModelIds || []).some(id => ranking.includes(id))) {
      if (!window.AAPartialRanking) throw new Error('Partial ranking optimizer is unavailable.');
      // Free row order has no mathematical meaning. Canonicalize it so merely
      // rearranging hidden rows cannot change MILP branching and latency.
      const free = new Set(settings.freeModelIds);
      const groupPriority = new Map(defaults.map((id, i) => [models.get(id).foundation_id, i]));
      const priority = id => { const model = models.get(id); return model ? (groupPriority.get(model.source_settings_group_id || model.foundation_id) ?? defaults.length) : defaults.length; };
      const freeOrder = ranking.filter(id => free.has(id)).sort((a, b) => priority(a) - priority(b) || a.localeCompare(b));
      let cursor = 0;
      const canonicalRanking = ranking.map(id => free.has(id) ? freeOrder[cursor++] : id);
      return window.AAPartialRanking.optimize(benchmarks, canonicalRanking, settings, options);
    }
    const model = {
      optimize: 'objective', opType: 'max', options: {tolerance: 0},
      constraints: {weightSum: {equal: 100}, count: {min: settings.minBenchmarks, max: settings.maxBenchmarks}, marginUpper: {max: 200}},
      variables: {shiftedMargin: {objective: 1, marginUpper: 1}}, binaries: {}, ints: {},
    };
    for (let r = 0; r < ranking.length - 1; r++) {
      model.constraints['pair' + r] = {min: -100};
      model.variables.shiftedMargin['pair' + r] = -1;
    }
    benchmarks.forEach((benchmark, j) => {
      const bounds = settings.benchmarkBounds?.[benchmark.id] || {min: settings.minWeight, max: settings.maxWeight};
      const w = {weightSum: 1};
      const z = {count: 1};
      model.constraints['upper' + j] = {max: 0};
      model.constraints['lower' + j] = {min: 0};
      w['upper' + j] = 1; z['upper' + j] = -Math.floor(bounds.max * 100 + 1e-8);
      w['lower' + j] = 1; z['lower' + j] = -Math.max(1, Math.ceil(bounds.min * 100 - 1e-8));
      const family = 'family_' + (benchmark.family_id || benchmark.id);
      model.constraints[family] = {max: 1}; z[family] = 1;
      for (let r = 0; r < ranking.length - 1; r++) w['pair' + r] = benchmark.scores[ranking[r]] - benchmark.scores[ranking[r + 1]];
      model.variables['w' + j] = w; model.variables['z' + j] = z; model.binaries['z' + j] = 1; model.ints['w' + j] = 1;
    });
    const source = new TextDecoder().decode(Uint8Array.from(atob($('milp-source').textContent), character => character.charCodeAt(0))) + '\nself.onmessage=function(event){try{self.postMessage({answer:solver.Solve(event.data,1e-10)});}catch(error){self.postMessage({error:String(error)});}};';
    const url = URL.createObjectURL(new Blob([source], {type: 'text/javascript'}));
    const worker = new Worker(url);
    const solveStage = stageModel => new Promise((resolve, reject) => {
      let timeout;
      const cleanup = () => { clearTimeout(timeout); options.signal?.removeEventListener('abort', abort); worker.onmessage = null; worker.onerror = null; };
      const abort = () => { cleanup(); worker.terminate(); reject(new Error('SOLVE_CANCELLED')); };
      if (options.signal?.aborted) return abort();
      options.signal?.addEventListener('abort', abort, {once: true});
      timeout = setTimeout(() => { cleanup(); worker.terminate(); reject(new Error('SOLVE_TIMEOUT')); }, 30000);
      worker.onmessage = event => { cleanup(); event.data.error ? reject(new Error(event.data.error)) : resolve(event.data.answer); };
      worker.onerror = event => { cleanup(); reject(new Error(event.message)); };
      worker.postMessage(stageModel);
    });
    const validateAnswer = raw => {
      if (!raw || raw.feasible !== true || raw.bounded === false) throw new Error('Invalid feasible bounded solve.');
      const weights = [];
      benchmarks.forEach((benchmark, j) => {
        const bounds = settings.benchmarkBounds?.[benchmark.id] || {min: settings.minWeight, max: settings.maxWeight};
        const z = Number(raw['z' + j] || 0);
        const units = Number(raw['w' + j] || 0);
        if (!Number.isFinite(units) || Math.abs(units - Math.round(units)) > 1e-6) throw new Error('Weight is not quantized to 1%.');
        const weightPercent = Math.round(units);
        const weight = weightPercent / 100;
        if (Math.abs(z - Math.round(z)) > 1e-6 || z < -1e-6 || z > 1 + 1e-6) throw new Error('Nonintegral benchmark selection.');
        if (z > .5) {
          if (!Number.isFinite(weight) || weight < bounds.min - 1e-6 || weight > bounds.max + 1e-6) throw new Error('Invalid selected weight.');
          weights.push({benchmarkId: benchmark.id, name: benchmark.name, weight, weightPercent});
        } else if (Math.abs(weight) > 1e-6) throw new Error('Unselected benchmark has positive weight.');
      });
      if (weights.length < settings.minBenchmarks || weights.length > settings.maxBenchmarks || weights.reduce((sum, entry) => sum + entry.weightPercent, 0) !== 100) throw new Error('Invalid cardinality or weight total.');
      const familyIds = weights.map(entry => { const b = benchmarks.find(item => item.id === entry.benchmarkId); return b.family_id || b.id; });
      if (new Set(familyIds).size !== familyIds.length) throw new Error('Repeated benchmark family.');
      return {weights, ...scoreOptimization(weights, benchmarks, ranking),
        engine: 'javascript-lp-solver 1.2.0 / two-stage mixed-integer linear program / integer 1% weights', weightStepPercent: 1, candidateCount: benchmarks.length};
    };
    try {
      const primaryRaw = await solveStage(model);
      if (!primaryRaw.feasible) return null;
      const primary = validateAnswer(primaryRaw);
      if (!primary.realized) return optimizationMetadata(primary, primary.minimumGap, 'skipped_unrealized_target');
      options.onPrimary?.(structuredClone(optimizationMetadata(primary, primary.minimumGap, 'running')));
      const secondaryModel = structuredClone(model);
      secondaryModel.optimize = 'averagePairwiseGap';
      delete secondaryModel.variables.shiftedMargin.objective;
      secondaryModel.constraints.lexicographicPrimary = {min: primary.minimumGap + 100};
      secondaryModel.variables.shiftedMargin.lexicographicPrimary = 1;
      const pairs = ranking.length * (ranking.length - 1) / 2;
      benchmarks.forEach((benchmark, j) => {
        secondaryModel.variables['w' + j].averagePairwiseGap = ranking.reduce((sum, id, i) => sum + (ranking.length - 1 - 2 * i) * benchmark.scores[id], 0) / pairs;
      });
      let secondaryRaw;
      try { secondaryRaw = await solveStage(secondaryModel); }
      catch (error) { return optimizationMetadata(primary, primary.minimumGap, String(error.message).includes('SOLVE_TIMEOUT') ? 'timeout' : String(error.message).includes('SOLVE_CANCELLED') ? 'cancelled' : 'failed'); }
      if (!secondaryRaw?.feasible) return optimizationMetadata(primary, primary.minimumGap, 'infeasible');
      try {
        const secondary = validateAnswer(secondaryRaw);
        if (!secondary.realized || secondary.minimumGap < primary.minimumGap - OPTIMIZATION_TOLERANCE || secondary.averagePairwiseGap < primary.averagePairwiseGap - OPTIMIZATION_TOLERANCE) throw new Error('Secondary solve failed independent objective validation.');
        return optimizationMetadata(secondary, primary.minimumGap, 'optimal');
      } catch (error) { return optimizationMetadata(primary, primary.minimumGap, 'invalid_solution'); }
    } finally { worker.terminate(); URL.revokeObjectURL(url); }
  }

  function validateSettings(settings, benchmarks) {
    if (!Number.isInteger(settings.minBenchmarks) || !Number.isInteger(settings.maxBenchmarks) || settings.minBenchmarks < 1 || settings.maxBenchmarks > 200 || settings.minBenchmarks > settings.maxBenchmarks) return 'Use whole benchmark counts from 1 to 200, with minimum ≤ maximum.';
    if (!Number.isFinite(settings.minWeight) || !Number.isFinite(settings.maxWeight) || settings.minWeight <= 0 || settings.minWeight > settings.maxWeight || settings.maxWeight > 1) return 'Weights must be greater than 0% and at most 100%, with minimum ≤ maximum.';
    if (selected.length < 2) return 'Select at least two models.';
    if (![settings.minWeight, settings.maxWeight].every(value => Math.abs(value * 100 - Math.round(value * 100)) < 1e-8)) return 'Use whole-percent weight bounds (1% to 100%).';
    for (const benchmark of benchmarks) {
      const bound = settings.benchmarkBounds?.[benchmark.id];
      if (bound && ![bound.min, bound.max].every(value => Math.abs(value * 100 - Math.round(value * 100)) < 1e-8)) return `${benchmark.name}: use whole-percent bounds.`;
      if (bound && (!Number.isFinite(bound.min) || !Number.isFinite(bound.max) || bound.min <= 0 || bound.max > 1 || bound.min > bound.max)) return `${benchmark.name}: bounds must be greater than 0%, at most 100%, and minimum ≤ maximum.`;
    }
    if (benchmarks.length < settings.minBenchmarks) return 'No index satisfies the selected model, effort, benchmark count, and weight constraints.';
    return null;
  }

  let builderMode = 'target';
  const manualWeights = new Map();
  let manualResultQuery = '';
  function selectedBenchmarkCards(answer = result) {
    return (answer?.weights || []).map(entry => DATA.benchmarks.find(card => card.id === entry.benchmarkId));
  }
  function configurationInfo(model, cards) {
    const info = effortDescription(model, cards);
    const protocols = [...new Set(cards.filter(card => Number.isFinite(card.scores[model.id])).map(card => {
      const record = card.score_provenance?.[model.id];
      return record?.protocol?.harness || (typeof record?.protocol === 'string' ? record.protocol : card.protocol) || 'Source setting unspecified';
    }))];
    return {label: info.label, title: info.title, protocols};
  }
  function configurationHTML(id, cards, details = false) {
    const model = models.get(id), info = configurationInfo(model, cards);
    return `<span class="configuration-name">${escape(model.name)}</span><small class="configuration-meta" title="${escape(info.title)}">${info.label ? `${escape(info.label)} · ` : ''}${escape(model.provider || '')}</small><small class="configuration-harness" title="${escape(info.protocols.join(' / '))}">${escape(info.protocols.length === 1 ? info.protocols[0] : info.protocols.length ? `${info.protocols.length} recorded evaluation settings` : 'No measurements on these cards')}</small>${details ? `<details class="configuration-records"><summary>Source efforts & evaluation settings</summary>${cards.filter(card => Number.isFinite(card.scores[id])).map(card => { const record = card.score_provenance?.[id]; const effort = window.AAEffort.describe({effort: record?.effort || model.effort}).label; return `<p><strong>${escape(card.name)}</strong><br>${effort ? `Effort: ${escape(effort)} · ` : ''}${escape(record?.protocol?.harness || (typeof record?.protocol === 'string' ? record.protocol : card.protocol))}<br><a href="${escape(card.public_url)}" target="_blank" rel="noopener noreferrer">${card.paper_url ? 'Paper' : 'Published source'} ↗</a></p>`; }).join('')}</details>` : ''}`;
  }
  function freezeResultWeights() {
    if (!activeSolveController) return;
    solveSequence++;
    activeSolveController.abort();
    activeSolveController = null;
    if (result) result.secondaryOptimizationStatus = 'cancelled';
    restoreGenerateControls('Current weights kept fixed.');
  }
  function setBuilderMode(mode) {
    builderMode = mode;
    closeFacetPopovers();
    document.body.classList.toggle('weight-mode', mode === 'benchmarks');
    $('lab').hidden = mode !== 'target';
    $('manual-builder').hidden = mode !== 'benchmarks';
    $('target-mode-button').setAttribute('aria-selected', String(mode === 'target'));
    $('target-mode-button').tabIndex = mode === 'target' ? 0 : -1;
    $('manual-mode-button').setAttribute('aria-selected', String(mode === 'benchmarks'));
    $('manual-mode-button').tabIndex = mode === 'benchmarks' ? 0 : -1;
  }
  $('target-mode-button').addEventListener('click', () => setBuilderMode('target'));
  $('manual-mode-button').addEventListener('click', () => setBuilderMode('benchmarks'));
  document.querySelector('.builder-modes').addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const mode = event.key === 'Home' ? 'target' : event.key === 'End' ? 'benchmarks' : builderMode === 'target' ? 'benchmarks' : 'target';
    setBuilderMode(mode); $(mode === 'target' ? 'target-mode-button' : 'manual-mode-button').focus();
  });
  function closeFacetPopovers() {
    for (const panel of document.querySelectorAll('[data-tag-popover]:popover-open')) panel.hidePopover();
  }
  function positionFacetPopover(panel, trigger) {
    const box = trigger.getBoundingClientRect();
    const width = Math.min(460, innerWidth - 24);
    panel.style.width = `${width}px`;
    panel.style.left = `${Math.max(12, Math.min(box.left, innerWidth - width - 12))}px`;
    const below = innerHeight - box.bottom - 20;
    const above = box.top - 20;
    const opensAbove = below < 230 && above > below;
    panel.style.maxHeight = `${Math.max(150, opensAbove ? above : below)}px`;
    panel.style.top = `${opensAbove ? Math.max(12, box.top - Math.min(panel.scrollHeight, above) - 8) : box.bottom + 8}px`;
  }
  function showFacetPopover(context, axis) {
    const panel = $(context + '-tag-filter').querySelector(`[data-tag-popover="${axis}"]`);
    const trigger = $(context + '-tag-filter').querySelector(`[data-tag-toggle="${axis}"]`);
    if (!panel || !trigger) return;
    panel.showPopover(); trigger.setAttribute('aria-expanded', 'true'); positionFacetPopover(panel, trigger);
  }
  function renderTagFilter(context) {
    const container = $(context + '-tag-filter');
    const openAxis = container.querySelector('[data-tag-popover]:popover-open')?.dataset.tagPopover;
    const draft = context === 'ranking' ? rankingDraftTags : manualDraftTags;
    const applied = context === 'ranking' ? rankingTags : manualTags;
    const pending = draft.size !== applied.size || [...draft].some(tag => !applied.has(tag));
    const dimensions = [{id: 'content', label: 'Domain'}, {id: 'method', label: 'Ability / Method'}, {id: 'other', label: 'Tags'}];
    const tagGroups = dimensions.map(dimension => {
      const tags = tagCatalog.filter(tag => (tag.dimension || 'other') === dimension.id);
      if (!tags.length) return '';
      const count = tags.filter(tag => draft.has(tag.id)).length;
      const axisPending = tags.some(tag => draft.has(tag.id) !== applied.has(tag.id));
      const panelId = `${context}-facet-${dimension.id}`;
      return `<div class="tag-dimension" data-tag-axis="${dimension.id}"><button type="button" class="facet-trigger${axisPending ? ' has-pending' : ''}" data-tag-toggle="${dimension.id}" aria-expanded="false" aria-controls="${panelId}" aria-haspopup="dialog"><span>${dimension.label}</span><span class="facet-summary">${count ? `${count} selected` : 'All'}</span><span class="facet-chevron" aria-hidden="true">⌄</span></button><div id="${panelId}" class="facet-popover" data-tag-popover="${dimension.id}" data-dimension="${dimension.id}" popover="auto" role="dialog" aria-label="${dimension.label} tags"><div class="facet-popover-heading"><strong>${dimension.label}</strong><button type="button" data-tag-done>Done</button></div><div class="tag-pills" role="group" aria-label="${dimension.label} benchmark tags"><button type="button" data-tag-axis-all="${dimension.id}" aria-label="All ${dimension.label.toLowerCase()}" aria-pressed="${count === 0}">All</button>${tags.map(tag => `<button type="button" data-benchmark-tag="${escape(tag.id)}" aria-pressed="${draft.has(tag.id)}" title="${escape(tag.description || tag.label)}">${escape(tag.label)}</button>`).join('')}</div></div></div>`;
    }).join('');
    const previewCount = DATA.benchmarks.filter(card => matchBenchmarkTags(card.tags, draft)).length;
    const appliedCount = DATA.benchmarks.filter(card => matchBenchmarkTags(card.tags, applied)).length;
    container.innerHTML = `<div class="tag-axis-grid">${tagGroups}</div><button type="button" id="${context}-apply-tags" class="apply-facets" data-apply-tags ${pending ? '' : 'disabled'}>Apply filtering</button><button type="button" class="reset-facets" data-tag-all aria-pressed="${draft.size === 0}">Reset all</button><div class="facet-status"><span id="${context}-tag-pending" class="tag-pending${pending ? ' is-pending' : ''}" role="status">${pending ? 'Pending changes' : 'Filters applied'}</span><p class="tag-filter-status">${pending ? `${previewCount} in preview · ${appliedCount} shown` : `${appliedCount} cards`}</p></div>`;
    for (const panel of container.querySelectorAll('[data-tag-popover]')) {
      panel.addEventListener('keydown', event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); panel.hidePopover(); container.querySelector(`[data-tag-toggle="${panel.dataset.tagPopover}"]`)?.focus(); }
      });
      panel.addEventListener('toggle', () => {
        container.querySelector(`[data-tag-toggle="${panel.dataset.tagPopover}"]`)?.setAttribute('aria-expanded', String(panel.matches(':popover-open')));
      });
    }
    if (openAxis) showFacetPopover(context, openAxis);
  }
  for (const context of ['ranking', 'manual']) {
    $(context + '-tag-filter').addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button || button.disabled) return;
      if (button.dataset.tagToggle) {
        const panel = $(context + '-facet-' + button.dataset.tagToggle);
        if (panel.matches(':popover-open')) panel.hidePopover(); else showFacetPopover(context, button.dataset.tagToggle);
        return;
      }
      if (button.hasAttribute('data-tag-done')) { const panel = button.closest('[data-tag-popover]'); panel.hidePopover(); $(context + '-tag-filter').querySelector(`[data-tag-toggle="${panel.dataset.tagPopover}"]`)?.focus(); return; }
      const draft = context === 'ranking' ? rankingDraftTags : manualDraftTags;
      const applied = context === 'ranking' ? rankingTags : manualTags;
      if (button.hasAttribute('data-apply-tags')) {
        closeFacetPopovers(); applied.clear(); for (const tag of draft) applied.add(tag);
        renderTagFilter(context);
        if (context === 'ranking') { filterBenchmarkCards(); invalidate(); } else renderManualCards();
        return;
      }
      if (button.hasAttribute('data-tag-all')) draft.clear();
      else if (button.dataset.tagAxisAll) {
        for (const tag of tagCatalog) if ((tag.dimension || 'other') === button.dataset.tagAxisAll) draft.delete(tag.id);
      } else if (button.dataset.benchmarkTag) {
        const tag = button.dataset.benchmarkTag;
        if (draft.has(tag)) draft.delete(tag); else draft.add(tag);
      } else return;
      const restore = button.hasAttribute('data-tag-all') ? '[data-tag-all]' : button.dataset.tagAxisAll ? `[data-tag-axis-all="${button.dataset.tagAxisAll}"]` : `[data-benchmark-tag="${button.dataset.benchmarkTag}"]`;
      renderTagFilter(context);
      $(context + '-tag-filter').querySelector(restore)?.focus({preventScroll: true});
    });
    renderTagFilter(context);
  }
  window.addEventListener('resize', closeFacetPopovers);
  function benchmarkTagsHTML(card) {
    return (card.tags || []).map(id => {
      const tag = tagCatalog.find(item => item.id === id);
      return `<span class="benchmark-tag-chip" data-dimension="${escape(tag?.dimension || 'other')}">${escape(tag?.label || id)}</span>`;
    }).join('');
  }
  function renderManualCards() {
    const query = $('manual-search').value.toLowerCase().trim();
    const families = new Map([...manualWeights.keys()].map(id => { const card = DATA.benchmarks.find(b => b.id === id); return [card.family_id || card.id, id]; }));
    $('manual-cards').innerHTML = DATA.benchmarks.filter(card => matchBenchmarkTags(card.tags, manualTags) && `${card.name} ${card.category} ${card.protocol}`.toLowerCase().includes(query)).map(card => {
      const chosen = manualWeights.has(card.id), familyChoice = families.get(card.family_id || card.id), blocked = familyChoice && familyChoice !== card.id;
      const remaining = 100 - [...manualWeights.values()].reduce((sum, value) => sum + (Number.isFinite(value) ? value : 0), 0);
      const invalidCart = [...manualWeights.values()].some(value => !Number.isInteger(value) || value < 1 || value > 100);
      const disabled = !chosen && (blocked || remaining < 1 || invalidCart);
      const reason = blocked ? 'Another source card from this benchmark family is selected.' : invalidCart ? 'Correct the current allocations before adding another benchmark.' : 'Your 100% budget is fully allocated. Edit or remove an allocation first.';
      return `<div class="manual-card${chosen ? ' is-selected' : ''}"><div class="manual-card-head"><strong class="manual-card-title">${escape(card.name)}</strong><a class="manual-card-source" href="${escape(card.public_url)}" target="_blank" rel="noopener noreferrer">${card.paper_url ? 'Paper' : 'Source'} ↗</a></div><div class="manual-card-foot"><div class="benchmark-card-tags">${benchmarkTagsHTML(card)}</div><button type="button" ${chosen ? `data-cart-edit="${escape(card.id)}"` : `data-cart-add="${escape(card.id)}"`} ${disabled ? `disabled title="${escape(reason)}"` : ''}>${chosen ? `${Number.isFinite(manualWeights.get(card.id)) ? `${manualWeights.get(card.id)}% allocated` : 'Set allocation'} · Edit` : '+ Add to cart'}</button></div></div>`;
    }).join('') || '<p class="small-note">No benchmark cards match this search and tag selection.</p>';
    const outside = [...manualWeights.keys()].filter(id => !matchBenchmarkTags(DATA.benchmarks.find(card => card.id === id).tags, manualTags)).length;
    $('manual-tag-note').textContent = outside ? `${outside} selected card${outside === 1 ? ' is' : 's are'} outside these tags. All selected weights are retained.` : '';
    $('manual-tag-note').hidden = !outside;
  }
  function updateManualTotal() {
    const values = [...manualWeights.values()];
    const total = values.reduce((sum, value) => sum + (Number.isFinite(value) ? value : 0), 0);
    const valid = values.length > 0 && values.every(value => Number.isInteger(value) && value > 0 && value <= 100) && total === 100;
    $('manual-total').textContent = `Total ${total}% / 100%${valid ? ' · Ready' : total === 100 ? ' · Set each weight to a whole 1–100%' : ''}`;
    $('manual-total').classList.toggle('is-valid', valid);
    $('manual-budget').textContent = total > 100 ? `Over budget by ${total - 100}%` : `${100 - total}% remaining`;
    $('manual-budget').classList.toggle('over-budget', total > 100);
    $('manual-budget-progress').style.width = `${Math.max(0, Math.min(100, total))}%`;
    $('manual-budget-progress').classList.toggle('over-budget', total > 100);
    $('manual-rank').disabled = !valid;
    $('manual-error').hidden = true;
    updateManualDraftNote();
  }
  function updateManualDraftNote() {
    const committed = result?.rankingMode === 'benchmarks' ? new Map(result.weights.map(entry => [entry.benchmarkId, entry.weightPercent])) : null;
    $('manual-draft-note').hidden = !committed || (committed.size === manualWeights.size && [...manualWeights].every(([id, value]) => committed.get(id) === value));
  }
  function renderManualWeights() {
    $('manual-weights').innerHTML = manualWeights.size ? [...manualWeights].map(([id, value]) => `<div class="manual-weight-row"><label for="manual-weight-${escape(id)}">${escape(DATA.benchmarks.find(b => b.id === id).name)}</label><div><input id="manual-weight-${escape(id)}" data-manual-weight="${escape(id)}" type="number" min="1" max="100" step="1" value="${Number.isFinite(value) ? value : ''}" aria-label="Weight percent for ${escape(DATA.benchmarks.find(b => b.id === id).name)}"><span>%</span><button type="button" data-manual-remove="${escape(id)}" aria-label="Remove benchmark">×</button></div></div>`).join('') : '<p class="small-note">Select cards from the library to start your mix.</p>';
    updateManualTotal();
  }
  $('manual-search').addEventListener('input', renderManualCards);
  let allocationId = null;
  function allocationAvailable(id) {
    const others = [...manualWeights].filter(([key]) => key !== id).map(([, value]) => value);
    if (others.some(value => !Number.isInteger(value) || value < 1 || value > 100)) return 0;
    return Math.max(0, 100 - others.reduce((sum, value) => sum + value, 0));
  }
  function validateAllocation() {
    const value = $('allocation-percent').value === '' ? NaN : Number($('allocation-percent').value);
    const available = allocationAvailable(allocationId);
    const valid = Number.isInteger(value) && value >= 1 && value <= available;
    $('allocation-confirm').disabled = !valid;
    $('allocation-error').hidden = valid;
    $('allocation-error').textContent = `Choose a whole percentage from 1% to ${Math.max(0, available)}%.`;
    return valid;
  }
  function openAllocation(id) {
    const card = DATA.benchmarks.find(item => item.id === id);
    if (!card) return;
    if ([...manualWeights.keys()].some(key => key !== id && (DATA.benchmarks.find(item => item.id === key).family_id || key) === (card.family_id || card.id))) return;
    const available = allocationAvailable(id);
    if (available < 1) return;
    allocationId = id;
    $('allocation-title').textContent = manualWeights.has(id) ? 'Edit allocation' : 'Add a benchmark';
    $('allocation-name').textContent = card.name;
    $('allocation-budget').textContent = `${available}% available for this benchmark`;
    $('allocation-percent').max = String(available);
    $('allocation-percent').value = String(manualWeights.get(id) || Math.min(10, available));
    $('allocation-confirm').textContent = manualWeights.has(id) ? 'Save allocation' : 'Add to index cart';
    for (const button of document.querySelectorAll('[data-allocation-quick]')) button.disabled = Number(button.dataset.allocationQuick) > available;
    validateAllocation(); $('allocation-dialog').showModal(); $('allocation-percent').focus(); $('allocation-percent').select();
  }
  $('manual-cards').addEventListener('click', event => {
    const button = event.target.closest('[data-cart-add],[data-cart-edit]');
    if (button && !button.disabled) openAllocation(button.dataset.cartAdd || button.dataset.cartEdit);
  });
  $('allocation-percent').addEventListener('input', validateAllocation);
  $('allocation-dialog').addEventListener('click', event => {
    const button = event.target.closest('[data-allocation-quick]');
    if (button && !button.disabled) { $('allocation-percent').value = button.dataset.allocationQuick; validateAllocation(); }
  });
  $('allocation-confirm').addEventListener('click', () => {
    if (!allocationId || !validateAllocation()) return;
    manualWeights.set(allocationId, Number($('allocation-percent').value));
    $('allocation-dialog').close(); renderManualCards(); renderManualWeights();
  });
  $('allocation-percent').addEventListener('keydown', event => { if (event.key === 'Enter' && validateAllocation()) $('allocation-confirm').click(); });
  $('manual-weights').addEventListener('input', event => {
    if (!event.target.matches('[data-manual-weight]')) return;
    manualWeights.set(event.target.dataset.manualWeight, event.target.value === '' ? NaN : Number(event.target.value));
    updateManualTotal(); renderManualCards();
  });
  $('manual-weights').addEventListener('click', event => {
    const button = event.target.closest('[data-manual-remove]');
    if (!button) return;
    manualWeights.delete(button.dataset.manualRemove); renderManualCards(); renderManualWeights();
  });
  $('manual-clear').addEventListener('click', () => { manualWeights.clear(); renderManualCards(); renderManualWeights(); });
  $('manual-rank').addEventListener('click', () => {
    try {
      const evaluated = window.AACustomIndex.evaluate(DATA, [...manualWeights].map(([benchmarkId, weightPercent]) => ({benchmarkId, weightPercent})));
      freezeResultWeights(); revision++;
      result = {...evaluated, rankingMode: 'benchmarks', weightSource: 'manual', targetRanking: [], targetPositions: [], freeModelIds: [], settings: null, realized: null, margin: null, candidateCount: DATA.benchmarks.length, addedModelIds: []};
      manualResultQuery = '';
      updateManualDraftNote(); renderManualResult(); $('result-section').scrollIntoView({behavior: 'smooth', block: 'start'});
    } catch (error) { $('manual-error').textContent = error.message; $('manual-error').hidden = false; }
  });
  function resultRankingHTML(items, answer, manual = false) {
    const cards = selectedBenchmarkCards(answer), free = new Set(answer.freeModelIds || answer.settings?.freeModelIds || []);
    let previous = null, rank = 0;
    return items.map((item, index) => {
      if (previous === null || Math.abs(item.score - previous) > 1e-6) rank = index + 1;
      previous = item.score;
      const added = (answer.addedModelIds || []).includes(item.id), targetIndex = (answer.targetRanking || selected).indexOf(item.id);
      return `<div class="actual-rank${added ? ' inserted-model' : ''}"><span class="actual-position">${item.rank || rank}</span><span class="actual-model-label">${configurationHTML(item.id, cards)}</span><span class="target-position">${manual ? `${item.covered}/${item.total} coverage` : added ? 'added · fixed weights' : free.has(item.id) ? 'original · free' : `original target #${targetIndex + 1}`}</span><span class="actual-score">${item.score.toFixed(2)}</span>${added ? `<button type="button" data-remove-result="${escape(item.id)}" class="remove-result" aria-label="Remove ${escape(shortName(models.get(item.id)))} from expanded result">×</button>` : ''}</div>`;
    }).join('');
  }
  function manualOutcomeRows() {
    const query = manualResultQuery.toLowerCase().trim();
    const matches = row => `${models.get(row.id).name} ${models.get(row.id).provider} ${configurationInfo(models.get(row.id), selectedBenchmarkCards()).label}`.toLowerCase().includes(query);
    const covered = result.actual.filter(matches), partial = result.incomplete.filter(matches).sort((a, b) => b.covered - a.covered || a.name.localeCompare(b.name));
    $('manual-outcome-count').textContent = `${covered.length} ranked`;
    // Unranked models (missing a score) are listed only when searching, so a visitor can see why their model is absent.
    $('manual-outcome-rows').innerHTML = resultRankingHTML(covered, result, true) + (!query && result.incomplete.length ? `<p class="incomplete-heading">${result.incomplete.length.toLocaleString('en-US')} other models are missing at least one of these scores and aren’t ranked. Search to check a specific model.</p>` : '') + (query && partial.length ? `<div class="incomplete-heading">Missing scores · not ranked</div>${partial.map(row => `<div class="actual-rank incomplete-result"><span class="actual-position">—</span><span class="actual-model-label">${configurationHTML(row.id, selectedBenchmarkCards())}</span><span class="target-position">${row.coverage} coverage</span><span class="actual-score">—</span></div>`).join('')}` : '') || '<p class="small-note">No matching configurations.</p>';
  }
  function renderManualResult() {
    $('result-content').innerHTML = `<div class="result-summary"><div><h3 class="result-status success">Your benchmark index is ready.</h3><p class="result-explanation">${result.actual.length} models have scores on all of your benchmarks and are ranked with your weights. Models missing any of these scores are left out.</p></div><div class="margin-metric">100%<small>YOUR FIXED WEIGHTS</small></div></div><div class="result-grid"><div><h3>The ingredients / ${result.weights.length} benchmarks</h3>${result.weights.map(entry => `<div class="weight-item"><div class="weight-label"><span>${escape(entry.name)}</span><span>${entry.weightPercent}%</span></div><div class="weight-track"><i style="width:${entry.weightPercent}%"></i></div></div>`).join('')}</div><div><h3>The actual outcome</h3><input type="search" id="manual-outcome-search" class="outcome-search" placeholder="Search all model configurations…" aria-label="Search ranked and incomplete configurations"><p id="manual-outcome-count" class="small-note"></p><div id="manual-outcome-rows" class="scrolling-outcome"></div></div></div><p class="result-footnote">Scores use all selected cards with their exact weights. Missing measurements are never filled and weights are never renormalized. Each effort and source configuration is kept separate. Export configuration includes the full ranking, incomplete coverage, and source measurements.</p>`;
    $('manual-outcome-search').value = manualResultQuery;
    $('manual-outcome-search').addEventListener('input', event => { manualResultQuery = event.target.value; manualOutcomeRows(); });
    manualOutcomeRows(); renderChart();
  }
  function renderFixedLibrary() {
    if (!result) return;
    const cards = selectedBenchmarkCards(), query = $('fixed-model-search').value.toLowerCase().trim();
    const evaluation = window.AACustomIndex.evaluate(DATA, result.weights);
    const found = evaluation.models.filter(row => { const model = models.get(row.id), info = configurationInfo(model, cards); return `${model.name} ${model.provider} ${info.label} ${info.protocols.join(' ')}`.toLowerCase().includes(query); }).sort((a, b) => Number(b.complete) - Number(a.complete) || b.covered - a.covered || a.name.localeCompare(b.name));
    $('fixed-model-count').textContent = `${found.length} configurations`;
    const included = new Set(result.actual.map(row => row.id));
    $('fixed-model-library').innerHTML = found.map(row => { const model = models.get(row.id); return `<div class="library-row fixed-library-row" style="${brandStyle(model)}">${providerLogo(model)}<div class="model-identity">${configurationHTML(row.id, cards, true)}<small class="coverage-badge${row.complete ? ' complete' : ''}">${row.coverage} weighted benchmarks${row.complete ? ' · fully covered' : ' · incomplete'}</small></div><button type="button" data-insert-result="${escape(row.id)}" ${!row.complete || included.has(row.id) ? 'disabled' : ''}>${included.has(row.id) ? 'Included ✓' : row.complete ? '+ Add' : 'Unavailable'}</button></div>`; }).join('') || '<p class="small-note">No matching configurations.</p>';
  }
  $('fixed-model-search').addEventListener('input', renderFixedLibrary);
  $('fixed-model-library').addEventListener('click', event => {
    const button = event.target.closest('[data-insert-result]');
    if (!button || button.disabled || !result) return;
    const id = button.dataset.insertResult;
    const evaluation = window.AACustomIndex.evaluate(DATA, result.weights, [...result.actual.map(row => row.id), id]);
    if (!evaluation.actual.some(row => row.id === id)) return;
    freezeResultWeights();
    result.originalTargetActual ||= result.actual.map(row => ({...row}));
    result.addedModelIds = [...(result.addedModelIds || []), id];
    result.actual = evaluation.actual;
    revision++;
    renderResult(result); renderFixedLibrary();
    toast('Model inserted. Weights and original target unchanged.');
  });
  $('result-content').addEventListener('click', event => {
    if (event.target.closest('#add-result-model')) { $('fixed-model-search').value = ''; renderFixedLibrary(); $('fixed-model-dialog').showModal(); $('fixed-model-search').focus(); }
    if (event.target.closest('#load-manual-weights')) {
      manualWeights.clear(); result.weights.forEach(entry => manualWeights.set(entry.benchmarkId, entry.weightPercent ?? Math.round(entry.weight * 100)));
      renderManualCards(); renderManualWeights(); setBuilderMode('benchmarks'); $('manual-builder').scrollIntoView({behavior:'smooth', block:'start'});
      toast('Weights loaded. Edit the mix, then rank covered models.');
    }
    const remove = event.target.closest('[data-remove-result]');
    if (remove && result) {
      const id = remove.dataset.removeResult;
      result.addedModelIds = result.addedModelIds.filter(value => value !== id);
      result.actual = window.AACustomIndex.evaluate(DATA, result.weights, result.actual.filter(row => row.id !== id).map(row => row.id)).actual;
      revision++; renderResult(result);
    }
  });
  renderManualCards(); renderManualWeights();

  function renderResult(answer) {
    if (answer.rankingMode === 'benchmarks') return renderManualResult();
    refreshEffortLabels(answer.weights.map(entry => DATA.benchmarks.find(benchmark => benchmark.id === entry.benchmarkId)));
    const free = new Set(answer.settings?.freeModelIds || []);
    const partial = free.size > 0;
    const allFree = free.size === selected.length;
    const title = allFree ? 'Your index is ready.' : answer.realized ? (partial ? 'Your fixed positions are achievable.' : 'Your ranking is achievable.') : (partial ? 'These fixed positions cannot be justified.' : 'This ranking cannot be justified.');
    // Lets tests and assistive tech know the layout may still change while refinement runs.
    $('result-section').dataset.refining = String(answer.secondaryOptimizationStatus === 'running');
    const explanation = allFree ? `You didn’t fix any positions, so the scores decide the order. ${answer.secondaryOptimizationStatus === 'running' ? 'Still looking for a mix that spreads the models further apart…' : ''}` : answer.realized ? `Found a mix of ${answer.weights.length} benchmarks that ${partial ? `puts ${selected.length - free.size} models exactly where you fixed them; the other ${free.size} fill the remaining places` : 'reproduces your order exactly'}. Of all such mixes, this one keeps neighbouring models furthest apart.${answer.secondaryOptimizationStatus === 'running' ? ' Still fine-tuning…' : ''} No published scores were changed.` : `No mix of the available benchmarks produces your ${partial ? 'fixed positions' : 'order'} within these rules. Below is the best attempt. Try loosening the rules or adding benchmarks.`;
    let previous = null;
    let rank = 0;
    $('result-content').innerHTML = `<div class="result-summary"><div><h3 class="result-status ${answer.realized ? 'success' : 'warning'}">${title}</h3><p class="result-explanation">${explanation}</p></div><div class="margin-metric">${Number.isFinite(answer.margin) ? `${answer.margin.toFixed(1)} pts` : '—'}<small>${allFree ? 'NO FIXED POSITIONS' : 'SMALLEST GAP BETWEEN NEIGHBOURS'}</small></div></div><div class="result-grid"><div><h3>The ingredients / ${answer.weights.length} benchmarks</h3>${answer.weights.map(entry => `<div class="weight-item"><div class="weight-label"><span>${escape(entry.name)}</span><span>${Math.round(entry.weight * 100)}%</span></div><div class="weight-track"><i style="width:${(entry.weight * 100).toFixed(4)}%"></i></div></div>`).join('')}</div><div><h3>The actual outcome / ${answer.actual.length} models</h3><div class="target-scope-note">${answer.addedModelIds?.length ? `${answer.addedModelIds.length} added with fixed weights. Target achievement and gap above refer to the original ${answer.targetRanking.length} models; insertion can shift displayed ranks.` : 'Original target positions refer to the lineup used to generate these weights.'}</div><div class="scrolling-outcome">${resultRankingHTML(answer.actual, answer)}</div><div class="result-tools"><button type="button" id="add-result-model" class="secondary-button">＋ Add models with these weights</button><button type="button" id="load-manual-weights" class="secondary-button">Edit this benchmark mix ↗</button></div></div></div><p class="result-footnote">Chosen from ${answer.candidateCount} benchmarks with scores for all your models. Models with equal scores share a rank. Data as of ${DATA.as_of_date}.</p>`;
    renderChart();
  }

  async function generateIndex({scroll = true} = {}) {
    const settings = readSettings();
    const benchmarks = eligibleBenchmarks(settings);
    const error = validateSettings(settings, benchmarks);
    if (error) { $('form-error').textContent = error; $('form-error').hidden = false; return; }
    $('form-error').hidden = true;
    const requestId = ++solveSequence;
    activeSolveController?.abort();
    const controller = new AbortController();
    activeSolveController = controller;
    generationNote.textContent = defaultGenerationNote;
    const button = $('generate-button');
    button.disabled = true;
    button.textContent = 'Finding the justification…';
    const startRevision = revision;
    const ranking = [...selected];
    let primaryShown = false;
    const displayAnswer = answer => {
      result = {...answer, settings, targetRanking: ranking, freeModelIds: [...settings.freeModelIds], targetPositions: ranking.flatMap((id, index) => settings.freeModelIds.includes(id) ? [] : [{id, position: index + 1}]), rankingMode: settings.freeModelIds.length === ranking.length ? 'free' : settings.freeModelIds.length ? 'partial' : 'full'};
      renderResult(result);
    };
    await new Promise(resolve => setTimeout(resolve, 30));
    try {
      const answer = await optimizeRepository(benchmarks, ranking, settings, {signal: controller.signal, onPrimary: primary => {
        if (startRevision !== revision || requestId !== solveSequence || controller.signal.aborted) return;
        primaryShown = true;
        displayAnswer(primary);
        restoreGenerateControls();
        generationNote.innerHTML = 'Improving separation… <button type="button" id="stop-improving" class="stop-improving">Use this index</button>';
        $('stop-improving').addEventListener('click', () => {
          if (requestId !== solveSequence || !result) return;
          result = {...result, secondaryOptimizationStatus: 'cancelled'};
          renderResult(result);
          controller.abort();
          activeSolveController = null;
          restoreGenerateControls('Current index kept.');
        });
        if (scroll) $('result-section').scrollIntoView({behavior: 'smooth', block: 'start'});
      }});
      if (startRevision !== revision || requestId !== solveSequence || controller.signal.aborted) return;
      if (!answer) {
        result = null;
        $('form-error').textContent = 'No index satisfies the selected model, effort, benchmark count, and weight constraints.';
        $('form-error').hidden = false;
        return;
      }
      displayAnswer(answer);
      if (scroll) $('result-section').scrollIntoView({behavior: 'smooth', block: 'start'});
      return result;
    } catch (error) {
      if (requestId !== solveSequence || startRevision !== revision || controller.signal.aborted || error.message === 'SOLVE_CANCELLED') return;
      if (primaryShown && startRevision === revision && result) {
        result = {...result, secondaryOptimizationStatus: error.message === 'SOLVE_TIMEOUT' ? 'timeout' : 'failed'};
        renderResult(result);
        return result;
      }
      result = null;
      $('form-error').textContent = error.message === 'SOLVE_TIMEOUT' ? 'The solve exceeded 30 seconds. No infeasibility claim is made. Try fewer models or tighter benchmark bounds.' : 'The calculation could not finish. Please adjust your choices and try again.';
      $('form-error').hidden = false;
      if (error.message !== 'SOLVE_TIMEOUT') console.error(error);
    } finally {
      if (requestId === solveSequence) { activeSolveController = null; restoreGenerateControls(); }
    }
  }
  $('generate-button').addEventListener('click', () => generateIndex());

  function chartOptions() {
    return {title: $('chart-title').value.trim() || 'My Awesome Index', theme: $('chart-theme').value};
  }
  function renderChart() {
    $('publish-button').disabled = !result?.weights?.length;
    $('publish-button').title = result?.weights?.length ? 'Publish this index to Popular Indices' : 'Build an index first';
    if (!result) {
      $('chart-preview').innerHTML = '<div class="chart-placeholder"><div class="report-placeholder-icon" aria-hidden="true"><i></i><i></i><i></i></div><h3>Your Awesome Index goes here.</h3><p>Generate an index above, or click Download chart.<br>Published scores. Adjustable conclusions.</p><span>HIGH-RES PNG · VECTOR SVG · AUTOMATIC WEIGHTS</span></div>';
      return;
    }
    const report = window.AAChart.createReport(result, DATA, chartOptions());
    $('chart-preview').innerHTML = report.svg;
  }
  for (const id of ['chart-title', 'chart-theme']) $(id).addEventListener('input', () => { renderChart(); persist(); });

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = filename;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function downloadChart(format) {
    const button = $(format === 'svg' ? 'download-svg' : 'download-png');
    const other = $(format === 'svg' ? 'download-png' : 'download-svg');
    const label = button.innerHTML;
    button.disabled = true; other.disabled = true;
    $('chart-error').hidden = true;
    try {
      if (!result && builderMode === 'target') await generateIndex({scroll: false});
      if (!result) { $('chart-error').textContent = $('form-error').textContent || 'Generate a valid index before exporting.'; $('chart-error').hidden = false; return; }
      const revisionAtStart = revision;
      const options = chartOptions();
      const report = window.AAChart.createReport(result, DATA, options);
      if (format === 'svg') {
        downloadBlob(new Blob([report.svg], {type: 'image/svg+xml;charset=utf-8'}), `arbitrary-analysis-${options.theme}.svg`);
      } else {
        button.textContent = 'Rendering PNG…';
        const image = new Image();
        const svgUrl = URL.createObjectURL(new Blob([report.svg], {type: 'image/svg+xml;charset=utf-8'}));
        try {
          await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error('Image render failed.')); image.src = svgUrl; });
          if (revisionAtStart !== revision) { toast('Your ranking changed. Export again with the updated result.'); return; }
          const canvas = document.createElement('canvas');
          canvas.width = report.width * 2; canvas.height = report.height * 2;
          const context = canvas.getContext('2d');
          context.scale(2, 2); context.drawImage(image, 0, 0);
          const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
          if (!blob) throw new Error('PNG encoding failed.');
          downloadBlob(blob, `arbitrary-analysis-${options.theme}.png`);
        } finally { URL.revokeObjectURL(svgUrl); }
      }
      toast(format === 'svg' ? 'Editable SVG report downloaded.' : 'High-resolution PNG report downloaded.');
    } catch (error) {
      $('chart-error').textContent = 'The chart could not be exported. Try SVG or regenerate the index.';
      $('chart-error').hidden = false;
      console.error(error);
    } finally { button.innerHTML = label; button.disabled = false; other.disabled = false; }
  }
  $('download-svg').addEventListener('click', () => downloadChart('svg'));
  $('download-png').addEventListener('click', () => downloadChart('png'));

  $('export-button').addEventListener('click', () => {
    const config = {
      weightStepPercent: 1,
      schemaVersion: 2, project: 'Arbitrary Analysis', presentation: chartOptions(), datasetId: DATA.id, sourceUrl: DATA.source_url,
      sourceSha256: DATA.source_sha256, retrievedAt: DATA.retrieved_at,
      normalization: DATA.normalization,
      targetRanking: (result?.targetRanking || selected).map(id => models.get(id)), targetPositions: result?.targetPositions || selected.flatMap((id, index) => freeModelIds.has(id) ? [] : [{id, position: index + 1}]), freeModelIds: result?.freeModelIds || selected.filter(id => freeModelIds.has(id)), rankingMode: result?.rankingMode || (freeModelIds.size === selected.length ? 'free' : freeModelIds.size ? 'partial' : 'full'), weightSource: result?.weightSource || 'optimized', settings: result ? result.settings : readSettings(),
      status: result ? 'solved' : 'unsolved', result,
      dataset: {models: DATA.models, benchmarks: DATA.benchmarks},
    };
    const blob = new Blob([JSON.stringify(config, null, 2) + '\n'], {type: 'application/json'});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a'); link.href = url; link.download = 'arbitrary-analysis-index.json';
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(result ? 'Index and source data exported.' : 'Your lineup and settings exported. Generate an index to include a result.');
  });

  const publishTouched = new Set();
  function publishFields() {
    return {title: $('publish-name').value, author: $('publish-author').value, description: $('publish-description').value};
  }
  function refreshPublish() {
    const fields = publishFields(), publish = window.AAPublish;
    const fieldErrors = publish.fieldErrors(fields);
    $('publish-description-count').textContent = `${fields.description.length}/280`;
    $('publish-slug').textContent = `Public ID: ${publish.slugify(fields.title.trim())} · the gallery link and discussion use this ID.`;
    let built = null, buildError = '';
    try { built = publish.buildSubmission(DATA, result, fields, window.AACustomIndex.evaluate); } catch (error) { buildError = error.message; }
    const visible = [buildError, ...Object.entries(fieldErrors).filter(([key]) => publishTouched.has(key)).map(([, message]) => message)].filter(Boolean);
    const ready = Boolean(built) && !buildError && !Object.keys(fieldErrors).length;
    $('publish-error').textContent = visible.join(' ');
    $('publish-error').hidden = !visible.length;
    if (built) {
      const top = built.live.actual.slice(0, 3).map(row => `<li>${escape(shortName(models.get(row.id)))}</li>`).join('');
      $('publish-summary').innerHTML = `<div><strong>${built.submission.built_with === 'weight' ? 'Built by weight' : 'Built by ranking'}</strong><span>${built.submission.weights.length} benchmarks · ${built.submission.models.length} models${built.truncatedFrom ? ` (top ${built.submission.models.length} of ${built.truncatedFrom} ranked)` : ''}</span></div><ol>${top}</ol>`;
    } else $('publish-summary').innerHTML = '';
    $('publish-json').value = built ? JSON.stringify(built.submission, null, 2) + '\n' : '';
    $('publish-agent-prompt').value = built && ready ? publish.agentPrompt(SITE.repository, built.submission) : '';
    let url = '';
    if (ready) {
      url = publish.issueUrl(SITE.repository, built.submission, SITE.publish_issue_template);
      // Very large lineups can exceed what GitHub accepts in a URL. Open the empty form instead.
      if (url.length > publish.MAX_URL_LENGTH) {
        url = `https://github.com/${SITE.repository}/issues/new?template=${encodeURIComponent(SITE.publish_issue_template)}&title=${encodeURIComponent(`[Index] ${built.submission.title}`)}`;
        $('publish-error').textContent = 'This index is too large to prefill. Copy the JSON, then paste it into the GitHub form.';
        $('publish-error').hidden = false;
      }
    }
    $('publish-github').href = url || '#';
    $('publish-github').setAttribute('aria-disabled', String(!ready));
    $('publish-github').classList.toggle('is-disabled', !ready);
    $('publish-copy').disabled = !built || !ready;
    $('publish-copy-prompt').disabled = !built || !ready;
    return {built, ready, url};
  }
  $('publish-button').addEventListener('click', () => {
    if (!result) return;
    publishTouched.clear();
    if (!$('publish-name').value.trim()) $('publish-name').value = ($('chart-title').value.trim() || 'My Awesome Index').slice(0, 80);
    try { if (!$('publish-author').value) $('publish-author').value = localStorage.getItem(githubUserKey) || ''; } catch (_) { /* Optional persistence. */ }
    refreshPublish();
    $('publish-dialog').showModal();
    $('publish-name').focus();
  });
  for (const [id, key] of [['publish-name', 'title'], ['publish-author', 'author'], ['publish-description', 'description']]) {
    $(id).addEventListener('input', () => { publishTouched.add(key); refreshPublish(); });
    $(id).addEventListener('blur', () => { publishTouched.add(key); refreshPublish(); });
  }
  $('publish-author').addEventListener('change', () => { try { localStorage.setItem(githubUserKey, $('publish-author').value.trim().replace(/^@/, '')); } catch (_) { /* Optional persistence. */ } });
  $('publish-github').addEventListener('click', event => {
    for (const key of ['title', 'author', 'description']) publishTouched.add(key);
    if (!refreshPublish().ready) event.preventDefault();
  });
  $('publish-copy').addEventListener('click', async () => {
    const {ready} = refreshPublish();
    if (!ready) return;
    const text = $('publish-json').value;
    try { await navigator.clipboard.writeText(text); }
    catch (_) { $('publish-json').closest('details').open = true; $('publish-json').select(); document.execCommand('copy'); }
    toast('Submission JSON copied.');
  });

  $('publish-copy-prompt').addEventListener('click', async () => {
    for (const key of ['title', 'author', 'description']) publishTouched.add(key);
    const {ready} = refreshPublish();
    if (!ready) return;
    const text = $('publish-agent-prompt').value;
    try { await navigator.clipboard.writeText(text); }
    catch (_) { $('publish-agent-prompt').closest('details').open = true; $('publish-agent-prompt').select(); document.execCommand('copy'); }
    toast('Agent prompt copied. Paste it into your coding agent.');
  });

  // Links from Popular Indices (community/): #weights=<benchmark-id>:<percent>,...&title=<name>
  function applyLocationHash() {
    const hash = location.hash.slice(1);
    if (hash === 'benchmarks') return $('benchmark-dialog').showModal();
    if (hash === 'sources' || hash === 'methodology') return $('sources-dialog').showModal();
    const params = new URLSearchParams(hash);
    if (!params.has('weights')) return;
    try {
      const entries = params.get('weights').split(',').filter(Boolean).map(part => {
        const split = part.lastIndexOf(':');
        return {benchmarkId: part.slice(0, split), weightPercent: Number(part.slice(split + 1))};
      });
      const weights = window.AACustomIndex.validateWeights(DATA, entries);
      manualWeights.clear();
      for (const entry of weights) manualWeights.set(entry.benchmarkId, entry.weightPercent);
      if (params.get('title')) { $('chart-title').value = params.get('title').slice(0, 72); persist(); }
      renderManualCards(); renderManualWeights(); setBuilderMode('benchmarks');
      history.replaceState(null, '', location.pathname + location.search);
      $('manual-rank').click();
      toast('Index loaded from Popular Indices. Edit the weights and rebuild.');
    } catch (error) { toast(`This index link could not be loaded: ${error.message}`); }
  }
  window.addEventListener('hashchange', applyLocationHash);

  // Readable pages only: the paper when there is one, and the benchmark's site. Raw data URLs stay in the cards.
  const publicLinks = benchmark => [benchmark.paper_url && `<a href="${escape(benchmark.paper_url)}" target="_blank" rel="noopener noreferrer">Paper ↗</a>`,
    benchmark.homepage && `<a href="${escape(benchmark.homepage)}" target="_blank" rel="noopener noreferrer">${benchmark.paper_url ? 'Site' : 'Source'} ↗</a>`].filter(Boolean).join(' ');
  $('source-list').innerHTML = DATA.benchmarks.map(benchmark => `<div class="source-item"><strong>${escape(benchmark.name)}</strong><small>${Object.keys(benchmark.scores).length} models scored${benchmark.maintenance_status === 'archived' ? ' · archived' : benchmark.recent_activity ? ' · updated in the last six months' : ''}</small>${[...new Set((benchmark.sources || []).map(source => source.attribution).filter(Boolean))].map(text => `<small class="source-credit">${escape(text)}</small>`).join('')}${publicLinks(benchmark)}</div>`).join('');
  $('source-link').href = DATA.source_url;
  $('source-contact-link').href = `https://github.com/${SITE.repository}/issues/new?template=benchmark-data.yml&title=${encodeURIComponent('[Source] ')}`;
  $('snapshot-info').textContent = `Data as of ${DATA.as_of_date}.`;
  $('source-summary').textContent = `${DATA.observation_count.toLocaleString('en-US')} published scores from ${DATA.family_count} benchmarks, covering ${DATA.models.length.toLocaleString('en-US')} model configurations (a model plus its settings, such as reasoning effort).`;
  $('data-summary').textContent = `${DATA.family_count} benchmarks · ${DATA.observation_count.toLocaleString('en-US')} published scores · ${DATA.models.length.toLocaleString('en-US')} model configurations`;
  renderRanking();
  applyLocationHash();
  // Exposed pure solver functions support independent numeric verification.
  window.ArbitraryAnalysis = {optimize, optimizeRepository, solveSubset, matchBenchmarkTags, data: DATA};
})();
