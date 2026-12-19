/* Exact fixed-position ranking optimization. Published measurements stay unchanged. */
(() => {
  'use strict';
  const TOLERANCE = 1e-8;
  const STRICT_GAP = 1e-6;
  const POLICY = 'Lexicographic: maximize minimum score gap at boundaries touching fixed positions, then maximize actual sorted rank-score OLS slope magnitude without sacrificing the primary optimum. With no fixed positions, only the slope objective applies. Variance is diagnostic only.';

  async function optimize(benchmarks, ranking, settings, options = {}) {
    if (options.signal?.aborted) throw new Error('SOLVE_CANCELLED');
    if (ranking.length < 2 || new Set(ranking).size !== ranking.length) throw new Error('Select at least two distinct models.');
    const free = new Set(settings.freeModelIds || []);
    if ([...free].some(id => !ranking.includes(id))) throw new Error('Free models must belong to the selected ranking.');
    const n = ranking.length;
    const fixed = ranking.map((id, rank) => ({id, rank})).filter(item => !free.has(item.id));
    const edges = Array.from({length: n - 1}, (_, r) => r).filter(r => !free.has(ranking[r]) || !free.has(ranking[r + 1]));
    const hasPrimary = edges.length > 0;
    if (!Number.isInteger(settings.minBenchmarks) || !Number.isInteger(settings.maxBenchmarks) || settings.minBenchmarks < 1 || settings.maxBenchmarks < settings.minBenchmarks) throw new Error('Invalid benchmark count bounds.');
    const bounds = benchmarks.map(b => settings.benchmarkBounds?.[b.id] || {min: settings.minWeight, max: settings.maxWeight});
    bounds.forEach(b => {
      if (![b.min, b.max].every(v => Number.isFinite(v) && v > 0 && v <= 1 && Math.abs(v * 100 - Math.round(v * 100)) < TOLERANCE) || b.min > b.max) throw new Error('Use valid integer-percent weight bounds.');
    });
    benchmarks.forEach(b => ranking.forEach(id => {
      if (!Number.isFinite(b.scores[id]) || b.scores[id] < 0 || b.scores[id] > 1) throw new Error('Partial optimization requires complete normalized scores for every selected model.');
    }));
    const model = {optimize: hasPrimary ? 'primaryObjective' : 'slopeObjective', opType: 'max', options: {tolerance: 0}, constraints: {weightSum: {equal: 100}, count: {min: settings.minBenchmarks, max: settings.maxBenchmarks}}, variables: {}, binaries: {}, ints: {}};
    const add = (name, bound) => { model.constraints[name] = bound; };
    const coefficient = (variable, constraint, value) => { model.variables[variable][constraint] = value; };
    benchmarks.forEach((b, j) => {
      const w = 'w' + j, z = 'z' + j;
      model.variables[w] = {weightSum: 1}; model.variables[z] = {count: 1}; model.ints[w] = 1; model.binaries[z] = 1;
      add('upper' + j, {max: 0}); add('lower' + j, {min: 0});
      coefficient(w, 'upper' + j, 1); coefficient(z, 'upper' + j, -Math.round(bounds[j].max * 100));
      coefficient(w, 'lower' + j, 1); coefficient(z, 'lower' + j, -Math.round(bounds[j].min * 100));
      const family = 'family_' + (b.family_id || b.id); add(family, {max: 1}); coefficient(z, family, 1);
    });
    // Scores are on the fixed normalized 0..100 utility scale; M=100 is a
    // mathematical bound, never estimated from the currently observed cohort.
    const denominator = n * (n * n - 1) / 12;
    for (let r = 0; r < n; r++) {
      const y = 'rankScore' + r;
      model.variables[y] = {slopeObjective: ((n - 1) / 2 - r) / denominator};
      add('scoreUpper' + r, {max: 100}); coefficient(y, 'scoreUpper' + r, 1);
      add('slot' + r, {equal: 1});
      if (r < n - 1) {
        add('sorted' + r, {min: 0}); coefficient(y, 'sorted' + r, 1);
      }
      if (r > 0) coefficient(y, 'sorted' + (r - 1), -1);
    }
    ranking.forEach((id, m) => {
      add('assigned' + m, {equal: 1});
      const allowed = free.has(id) ? ranking.map((slotId, r) => free.has(slotId) ? r : -1).filter(r => r >= 0) : [m];
      allowed.forEach(r => {
        const a = 'assignment_' + m + '_' + r;
        model.variables[a] = {['assigned' + m]: 1, ['slot' + r]: 1}; model.binaries[a] = 1;
        const upper = 'linkUpper_' + m + '_' + r, lower = 'linkLower_' + m + '_' + r;
        add(upper, {max: 100}); add(lower, {min: -100});
        coefficient('rankScore' + r, upper, 1); coefficient('rankScore' + r, lower, 1);
        coefficient(a, upper, 100); coefficient(a, lower, -100);
        benchmarks.forEach((b, j) => { coefficient('w' + j, upper, -b.scores[id]); coefficient('w' + j, lower, -b.scores[id]); });
      });
    });
    if (hasPrimary) {
      // Shift allows a signed gap variable, although sorted assignment itself
      // forces every feasible constrained boundary to be nonnegative.
      model.variables.shiftedMargin = {primaryObjective: 1, marginUpper: 1}; add('marginUpper', {max: 200});
      edges.forEach(r => {
        const edge = 'fixedBoundary' + r; add(edge, {min: -100});
        coefficient('rankScore' + r, edge, 1); coefficient('rankScore' + (r + 1), edge, -1); coefficient('shiftedMargin', edge, -1);
      });
    }
    // A single fixed endpoint has an exact smaller primary formulation: its
    // gap to every other model. Sorting the free models cannot change that
    // minimum. Keep assignment variables for the secondary sorted-OLS solve.
    const endpointPrimary = fixed.length === 1 && (fixed[0].rank === 0 || fixed[0].rank === n - 1);
    let primaryModel = model;
    if (endpointPrimary) {
      primaryModel = structuredClone(model);
      for (const name of Object.keys(primaryModel.constraints)) {
        if (/^(scoreUpper|slot|sorted|assigned|linkUpper_|linkLower_|fixedBoundary)/.test(name)) delete primaryModel.constraints[name];
      }
      for (const name of Object.keys(primaryModel.variables)) {
        if (/^(rankScore|assignment_)/.test(name)) { delete primaryModel.variables[name]; delete primaryModel.binaries[name]; }
        else for (const key of Object.keys(primaryModel.variables[name])) {
          if (/^(scoreUpper|slot|sorted|assigned|linkUpper_|linkLower_|fixedBoundary)/.test(key)) delete primaryModel.variables[name][key];
        }
      }
      ranking.forEach((id, m) => {
        if (id === fixed[0].id) return;
        const boundary = 'endpointBoundary' + m;
        primaryModel.constraints[boundary] = {min: -100};
        primaryModel.variables.shiftedMargin[boundary] = -1;
        benchmarks.forEach((b, j) => {
          const difference = b.scores[fixed[0].id] - b.scores[id];
          primaryModel.variables['w' + j][boundary] = fixed[0].rank === 0 ? difference : -difference;
        });
      });
      // Keep weak feasibility: a negative margin is not a sorted position.
      primaryModel.constraints.endpointWeakOrder = {min: 100};
      primaryModel.variables.shiftedMargin.endpointWeakOrder = 1;
    }
    // Exact sum of all pairwise absolute score differences equals the
    // sorted rank-score OLS magnitude times 2*denominator. Orientation
    // counts encode absolute fixed positions without assigning every free rank.
    const pairSpecs = [];
    const pairwiseModel = (primaryFloor, primaryStage = false) => {
      const result = structuredClone(model);
      result.optimize = primaryStage ? 'primaryObjective' : 'pairwiseSlopeObjective';
      for (const key of Object.keys(result.constraints)) {
        if (/^(scoreUpper|slot|sorted|assigned|linkUpper_|linkLower_|fixedBoundary|marginUpper)/.test(key)) delete result.constraints[key];
      }
      for (const key of Object.keys(result.variables)) {
        if (/^(rankScore|assignment_|shiftedMargin)/.test(key)) { delete result.variables[key]; delete result.binaries[key]; }
        else for (const constraint of Object.keys(result.variables[key])) {
          if (!(constraint in result.constraints)) delete result.variables[key][constraint];
        }
      }
      if (primaryStage) {
        result.variables.shiftedMargin = {primaryObjective: 1, primaryMarginUpper: 1, primaryWeakOrder: 1};
        result.constraints.primaryMarginUpper = {max: 200}; result.constraints.primaryWeakOrder = {min: 100};
      }
      const specs = [];
      const countConstants = new Map(fixed.map(item => [item.rank, 0]));
      fixed.forEach(item => { result.constraints['aboveFixed' + item.rank] = {equal: item.rank}; });
      const addExpression = (constraint, i, j, sign) => benchmarks.forEach((b, k) => {
        result.variables['w' + k][constraint] = sign * (b.scores[ranking[i]] - b.scores[ranking[j]]);
      });
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        const id = i + '_' + j, distance = 'distance_' + id, orientation = 'orientation_' + id;
        const fi = !free.has(ranking[i]), fj = !free.has(ranking[j]);
        if (primaryStage && !fi && !fj) continue;
        let known = null;
        if (fi && fj) known = 1;
        else if (fi && i === 0) known = 1;
        else if (fi && i === n - 1) known = 0;
        else if (fj && j === 0) known = 0;
        else if (fj && j === n - 1) known = 1;
        if (!primaryStage) {
          result.variables[distance] = {pairwiseSlopeObjective: 1 / (2 * denominator), ['distanceCap_' + id]: 1};
          result.constraints['distanceCap_' + id] = {max: 100};
        }
        if (known !== null) {
          if (primaryStage) {
            const gap = 'primaryPair_' + id; result.constraints[gap] = {min: -100};
            result.variables.shiftedMargin[gap] = -1; addExpression(gap, i, j, known ? 1 : -1);
          } else {
            const upper = 'distanceExact_' + id;
            result.constraints[upper] = {max: 0}; result.variables[distance][upper] = 1;
            addExpression(upper, i, j, known ? -1 : 1);
            if (primaryFloor !== null && (fi || fj)) {
              const floor = 'pairFloor_' + id;
              result.constraints[floor] = {min: primaryFloor}; addExpression(floor, i, j, known ? 1 : -1);
            }
          }
        } else {
          result.variables[orientation] = {}; result.binaries[orientation] = 1;
          if (primaryStage) {
            const forward = 'primaryForward_' + id, backward = 'primaryBackward_' + id;
            result.constraints[forward] = {min: -300}; result.constraints[backward] = {min: -100};
            result.variables.shiftedMargin[forward] = -1; result.variables.shiftedMargin[backward] = -1;
            result.variables[orientation][forward] = -200; result.variables[orientation][backward] = 200;
            addExpression(forward, i, j, 1); addExpression(backward, i, j, -1);
          } else {
            const upper = 'distanceForward_' + id, lower = 'distanceBackward_' + id;
            result.constraints[upper] = {max: 200}; result.constraints[lower] = {max: 0};
            result.variables[distance][upper] = 1; result.variables[distance][lower] = 1;
            result.variables[orientation][upper] = 200; result.variables[orientation][lower] = -200;
            addExpression(upper, i, j, -1); addExpression(lower, i, j, 1);
            if (primaryFloor !== null && (fi || fj)) {
              const forward = 'floorForward_' + id, backward = 'floorBackward_' + id;
              result.constraints[forward] = {min: primaryFloor - 200}; result.constraints[backward] = {min: primaryFloor};
              result.variables[orientation][forward] = -200; result.variables[orientation][backward] = 200;
              addExpression(forward, i, j, 1); addExpression(backward, i, j, -1);
            }
          }
        }
        // For pair i<j, orientation=1 means i is above j. A fixed j
        // counts orientation, while fixed i counts 1-orientation.
        if (fi) {
          if (known !== null) countConstants.set(i, countConstants.get(i) + 1 - known);
          else { result.variables[orientation]['aboveFixed' + i] = -1; countConstants.set(i, countConstants.get(i) + 1); }
        }
        if (fj) {
          if (known !== null) countConstants.set(j, countConstants.get(j) + known);
          else result.variables[orientation]['aboveFixed' + j] = 1;
        }
        specs.push({i, j, distance, orientation, known});
      }
      fixed.forEach(item => { result.constraints['aboveFixed' + item.rank].equal -= countConstants.get(item.rank); });
      pairSpecs.splice(0, pairSpecs.length, ...specs);
      return result;
    };
    if (!hasPrimary) primaryModel = pairwiseModel(null);
    else if (!endpointPrimary) primaryModel = pairwiseModel(null, true);
    const sourceElement = document.getElementById('milp-source');
    if (!sourceElement) throw new Error('Missing embedded MILP solver.');
    const source = new TextDecoder().decode(Uint8Array.from(atob(sourceElement.textContent), c => c.charCodeAt(0))) + '\nself.onmessage=function(event){try{self.postMessage({answer:solver.Solve(event.data,1e-10)});}catch(error){self.postMessage({error:String(error)});}};';
    const workerUrl = URL.createObjectURL(new Blob([source], {type: 'text/javascript'}));
    const worker = new Worker(workerUrl);
    const solve = (stage, timeoutMs = settings.solveTimeoutMs || 30000) => new Promise((resolve, reject) => {
      const signal = options.signal;
      let settled = false, timeout = null;
      const finish = (error, answer) => {
        if (settled) return;
        settled = true;
        if (timeout !== null) clearTimeout(timeout);
        signal?.removeEventListener('abort', onAbort);
        worker.onmessage = null; worker.onerror = null;
        error ? reject(error) : resolve(answer);
      };
      const onAbort = () => { worker.terminate(); finish(new Error('SOLVE_CANCELLED')); };
      if (signal?.aborted) { onAbort(); return; }
      signal?.addEventListener('abort', onAbort, {once: true});
      timeout = setTimeout(() => { worker.terminate(); finish(new Error('SOLVE_TIMEOUT')); }, timeoutMs);
      worker.onmessage = event => finish(event.data.error ? new Error(event.data.error) : null, event.data.answer);
      worker.onerror = event => finish(new Error(event.message));
      // Abort can happen between stages or synchronously from onPrimary.
      if (signal?.aborted) { onAbort(); return; }
      try { worker.postMessage(stage); } catch (error) { finish(error); }
    });
    const validate = (raw, pairwise = false) => {
      if (!raw || raw.feasible !== true || raw.bounded === false) throw new Error('Invalid feasible bounded solve.');
      const weights = [];
      benchmarks.forEach((b, j) => {
        const units = Number(raw['w' + j] || 0), chosen = Number(raw['z' + j] || 0);
        if (!Number.isFinite(units) || Math.abs(units - Math.round(units)) > 1e-6 || !Number.isFinite(chosen) || Math.abs(chosen - Math.round(chosen)) > 1e-6 || chosen < -1e-6 || chosen > 1 + 1e-6) throw new Error('Nonintegral weight or selection.');
        if (chosen > .5) {
          if (units < bounds[j].min * 100 - 1e-6 || units > bounds[j].max * 100 + 1e-6) throw new Error('Weight outside bounds.');
          weights.push({benchmarkId: b.id, name: b.name, weight: Math.round(units) / 100, weightPercent: Math.round(units)});
        } else if (Math.abs(units) > 1e-6) throw new Error('Unselected benchmark has weight.');
      });
      if (weights.length < settings.minBenchmarks || weights.length > settings.maxBenchmarks || weights.reduce((sum, w) => sum + w.weightPercent, 0) !== 100) throw new Error('Invalid benchmark count or total weight.');
      const byId = new Map(benchmarks.map(b => [b.id, b]));
      if (new Set(weights.map(w => byId.get(w.benchmarkId).family_id || w.benchmarkId)).size !== weights.length) throw new Error('Repeated benchmark family.');
      const scores = ranking.map(id => ({id, name: window.ArbitraryAnalysis?.data?.models?.find(m => m.id === id)?.name || id, score: weights.reduce((sum, w) => sum + w.weightPercent * byId.get(w.benchmarkId).scores[id], 0)}));
      if (pairwise) {
        if (pairwise !== 'feasible') for (const pair of pairSpecs) {
          const difference = scores[pair.i].score - scores[pair.j].score;
          const orientation = pair.known === null ? Number(raw[pair.orientation] || 0) : pair.known;
          const distance = Number(raw[pair.distance] || 0);
          if (!Number.isFinite(orientation) || Math.abs(orientation - Math.round(orientation)) > 1e-6 || orientation < -1e-6 || orientation > 1 + 1e-6 || (orientation > .5 ? difference < -TOLERANCE : difference > TOLERANCE)) throw new Error('Invalid independently checked pair orientation.');
          if (pairwise !== 'primary' && (!Number.isFinite(distance) || Math.abs(distance - Math.abs(difference)) > 1e-6)) throw new Error('Pair distance differs from independently recomputed scores: ' + pair.i + ',' + pair.j + ' raw=' + distance + ' actual=' + Math.abs(difference));
        }
        let order = [...scores].sort((a, b) => b.score - a.score || ranking.indexOf(a.id) - ranking.indexOf(b.id));
        if (pairwise === 'primary') {
          const freeOrder = order.filter(item => free.has(item.id));
          order = Array(n).fill(null); fixed.forEach(item => { order[item.rank] = scores.find(score => score.id === item.id); });
          for (let rank = 0; rank < n; rank++) if (!order[rank]) order[rank] = freeOrder.shift();
        }
        order.forEach((item, rank) => { raw['assignment_' + ranking.indexOf(item.id) + '_' + rank] = 1; });
      }
      const assigned = Array(n).fill(null);
      ranking.forEach((id, m) => {
        let count = 0;
        for (let r = 0; r < n; r++) {
          const value = Number(raw['assignment_' + m + '_' + r] || 0);
          if (!Number.isFinite(value) || Math.abs(value - Math.round(value)) > 1e-6 || value < -1e-6 || value > 1 + 1e-6) throw new Error('Invalid assignment binary.');
          if (value > .5) { if (assigned[r]) throw new Error('Multiple models assigned to a rank.'); assigned[r] = scores[m]; count++; }
        }
        if (count !== 1) throw new Error('Model has no unique assigned rank.');
      });
      if (assigned.some(item => !item) || fixed.some(item => assigned[item.rank].id !== item.id)) throw new Error('Fixed absolute positions changed.');
      const gaps = assigned.slice(0, -1).map((item, r) => item.score - assigned[r + 1].score);
      if (gaps.some(gap => gap < -TOLERANCE)) throw new Error('Assignment is not sorted by independently recomputed scores.');
      const minimumGap = hasPrimary ? Math.min(...edges.map(r => gaps[r])) : null;
      const actual = [...scores].sort((a, b) => b.score - a.score || ranking.indexOf(a.id) - ranking.indexOf(b.id));
      const fixedSlotsVerified = fixed.every(item => actual[item.rank].id === item.id);
      const realized = !hasPrimary || (minimumGap > STRICT_GAP && fixedSlotsVerified);
      const pairCount = n * (n - 1) / 2;
      const averagePairwiseGap = actual.reduce((sum, item, r) => sum + (n - 1 - 2 * r) * item.score, 0) / pairCount;
      const slopeMagnitude = actual.reduce((sum, item, r) => sum + ((n - 1) / 2 - r) * item.score, 0) / denominator;
      const mean = actual.reduce((sum, item) => sum + item.score, 0) / n;
      const variance = actual.reduce((sum, item) => sum + (item.score - mean) ** 2, 0) / n;
      return {weights, actual, realized, margin: minimumGap, minimumGap, averagePairwiseGap, slopeMagnitude, regressionSlope: -slopeMagnitude, variance, standardDeviation: Math.sqrt(variance), scoreVariance: variance, scoreStandardDeviation: Math.sqrt(variance), sortedMinimumGap: Math.min(...gaps), fixedSlotsVerified,
        target: [...ranking], targetPositions: fixed.map(item => ({id: item.id, position: item.rank + 1})), freeModelIds: [...free], rankingMode: hasPrimary ? 'partial' : 'free', primaryApplicable: hasPrimary, partialTarget: {fixedPositions: fixed.map(item => ({id: item.id, rank: item.rank + 1})), freeModelIds: [...free], constrainedBoundaries: edges.map(r => [r + 1, r + 2]), assignedOrder: assigned.map(item => item.id), primaryApplicable: hasPrimary},
        engine: 'javascript-lp-solver 1.2.0 / fixed-position assignment MILP / integer 1% weights', weightStepPercent: 1, candidateCount: benchmarks.length};
    };
    let pairOrderPresolve = null;
    const metadata = (answer, primaryMinimumGap, status) => ({...answer, primaryMinimumGap, optimizationPolicy: POLICY, optimizationTolerance: TOLERANCE, secondaryOptimizationStatus: status, primaryOptimizationStatus: hasPrimary ? 'optimal' : 'not_applicable', partialRanking: true, pairOrderPresolve, candidateKind: status === 'optimal' ? (hasPrimary ? 'lexicographic_optimal' : 'optimal') : (hasPrimary ? 'primary_optimal' : 'feasible'), separationOptimal: status === 'optimal'});
    try {
      if (!hasPrimary) {
        const feasibility = structuredClone(model);
        feasibility.optimize = 'feasibilityObjective';
        for (const name of Object.keys(feasibility.constraints)) if (!/^(weightSum$|count$|upper\d+$|lower\d+$|family_)/.test(name)) delete feasibility.constraints[name];
        for (const name of Object.keys(feasibility.variables)) {
          if (!/^[wz]\d+$/.test(name)) { delete feasibility.variables[name]; delete feasibility.binaries[name]; delete feasibility.ints[name]; }
          else for (const key of Object.keys(feasibility.variables[name])) if (!(key in feasibility.constraints)) delete feasibility.variables[name][key];
        }
        const feasibleRaw = await solve(feasibility);
        if (!feasibleRaw?.feasible) return null;
        const candidate = validate(feasibleRaw, 'feasible');
        if (typeof options.onPrimary === 'function') options.onPrimary(structuredClone(metadata(candidate, null, 'running')));
        let freeRaw;
        try { freeRaw = await solve(primaryModel, settings.secondaryTimeoutMs || settings.solveTimeoutMs || 30000); }
        catch (error) { return metadata(candidate, null, error.message.includes('SOLVE_CANCELLED') ? 'cancelled' : error.message.includes('SOLVE_TIMEOUT') ? 'timeout' : 'failed'); }
        if (!freeRaw?.feasible) return metadata(candidate, null, 'infeasible');
        try {
          const answer = validate(freeRaw, true);
          if (answer.slopeMagnitude < candidate.slopeMagnitude - TOLERANCE) throw new Error('All-free refinement lost independently verified separation.');
          return metadata(answer, null, 'optimal');
        } catch (error) { return metadata(candidate, null, 'invalid_solution'); }
      }
      const primaryRaw = await solve(primaryModel);
      if (!primaryRaw?.feasible) return null;
      if (endpointPrimary) {
        const order = ranking.map((id, m) => ({id, m, score: benchmarks.reduce((sum, b, j) => sum + Number(primaryRaw['w' + j] || 0) * b.scores[id], 0)})).sort((a, b) => b.score - a.score || a.m - b.m);
        order.forEach((item, rank) => { primaryRaw['assignment_' + item.m + '_' + rank] = 1; });
      }
      const primary = validate(primaryRaw, hasPrimary && !endpointPrimary ? 'primary' : !hasPrimary);
      if (!hasPrimary) return metadata(primary, null, 'optimal');
      if (!primary.realized) return metadata(primary, primary.minimumGap, 'skipped_unrealized_target');
      if (typeof options.onPrimary === 'function') {
        // Publish a detached, independently validated primary result before
        // refinement. The callback never enters settings or a worker message,
        // and cannot mutate the retained proof or fallback weights.
        options.onPrimary(structuredClone(metadata(primary, primary.minimumGap, 'running')));
      }

      const secondary = pairwiseModel(primary.minimumGap - TOLERANCE);
      const secondaryStarted = performance.now();
      const deadline = secondaryStarted + (settings.secondaryTimeoutMs || settings.solveTimeoutMs || 30000);
      const solveRemaining = stage => {
        const remaining = deadline - performance.now();
        if (remaining <= 0) { worker.terminate(); throw new Error('SOLVE_TIMEOUT'); }
        return solve(stage, remaining);
      };
      const presolveOrders = async () => {
        const relaxation = structuredClone(primaryModel);
        relaxation.optimize = 'pairBoundObjective';
        relaxation.constraints.presolvePrimaryFloor = {min: primary.minimumGap + 100 - TOLERANCE};
        relaxation.variables.shiftedMargin.presolvePrimaryFloor = 1;
        for (const binary of Object.keys(relaxation.binaries)) {
          const cap = 'relaxationCap_' + binary;
          relaxation.constraints[cap] = {max: 1}; relaxation.variables[binary][cap] = 1;
        }
        relaxation.binaries = {}; relaxation.ints = {};
        pairOrderPresolve = {lpProblemsSolved: 0, fixedOrientations: 0, proofs: [], numericSafetyPadding: 1e-5, elapsedMs: 0};
        // An LP optimum bounds every integer feasible score vector on the
        // primary-optimal face. Never infer an order from one incumbent.
        const lpValue = (raw, lp) => {
          if (raw?.feasible !== true || raw.bounded === false || !Number.isFinite(raw.result)) return null;
          const values = {};
          for (const name of Object.keys(lp.variables)) {
            const value = Number(raw[name] || 0);
            if (!Number.isFinite(value) || value < -1e-7) return null;
            values[name] = value;
          }
          for (const [name, bound] of Object.entries(lp.constraints)) {
            const value = Object.entries(lp.variables).reduce((sum, [variable, entries]) => sum + (entries[name] || 0) * values[variable], 0);
            if ((bound.min !== undefined && value < bound.min - 1e-6) || (bound.max !== undefined && value > bound.max + 1e-6) || (bound.equal !== undefined && Math.abs(value - bound.equal) > 1e-6)) return null;
          }
          const objective = Object.entries(lp.variables).reduce((sum, [variable, entries]) => sum + (entries.pairBoundObjective || 0) * values[variable], 0);
          return Math.abs(objective - raw.result) <= 1e-6 ? objective : null;
        };
        for (const pair of pairSpecs) {
          if (pair.known !== null || !free.has(ranking[pair.i]) || !free.has(ranking[pair.j])) continue;
          const lp = structuredClone(relaxation);
          benchmarks.forEach((b, j) => { lp.variables['w' + j].pairBoundObjective = b.scores[ranking[pair.i]] - b.scores[ranking[pair.j]]; });
          lp.opType = 'min'; const lower = lpValue(await solveRemaining(lp), lp); pairOrderPresolve.lpProblemsSolved++;
          lp.opType = 'max'; const upper = lpValue(await solveRemaining(lp), lp); pairOrderPresolve.lpProblemsSolved++;
          const known = lower !== null && lower > 1e-5 ? 1 : upper !== null && upper < -1e-5 ? 0 : null;
          pairOrderPresolve.proofs.push({firstModelId: ranking[pair.i], secondModelId: ranking[pair.j], lowerBound: lower === null ? null : lower - 1e-5, upperBound: upper === null ? null : upper + 1e-5, orientation: known});
          if (known === null) continue;
          const id = pair.i + '_' + pair.j;
          const removed = ['distanceForward_' + id, 'distanceBackward_' + id];
          removed.forEach(name => { delete secondary.constraints[name]; });
          Object.values(secondary.variables).forEach(entries => removed.forEach(name => { delete entries[name]; }));
          delete secondary.variables[pair.orientation]; delete secondary.binaries[pair.orientation];
          const exact = 'provenDistance_' + id;
          secondary.constraints[exact] = {max: 0}; secondary.variables[pair.distance][exact] = 1;
          benchmarks.forEach((b, j) => { secondary.variables['w' + j][exact] = (known ? -1 : 1) * (b.scores[ranking[pair.i]] - b.scores[ranking[pair.j]]); });
          pair.known = known; pairOrderPresolve.fixedOrientations++;
        }
        pairOrderPresolve.elapsedMs = performance.now() - secondaryStarted;
      };
      let raw;
      try { await presolveOrders(); raw = await solveRemaining(secondary); }
      catch (error) { return metadata(primary, primary.minimumGap, error.message.includes('SOLVE_CANCELLED') ? 'cancelled' : error.message.includes('SOLVE_TIMEOUT') ? 'timeout' : 'failed'); }
      if (!raw?.feasible) return metadata(primary, primary.minimumGap, 'infeasible');
      try {
        const answer = validate(raw, true);
        if (!answer.realized || answer.minimumGap < primary.minimumGap - TOLERANCE || answer.slopeMagnitude < primary.slopeMagnitude - TOLERANCE) throw new Error('Secondary objective independently failed validation.');
        return metadata(answer, primary.minimumGap, 'optimal');
      } catch (error) { return metadata(primary, primary.minimumGap, 'invalid_solution'); }
    } finally { worker.terminate(); URL.revokeObjectURL(workerUrl); }
  }
  window.AAPartialRanking = Object.freeze({optimize});
})();
