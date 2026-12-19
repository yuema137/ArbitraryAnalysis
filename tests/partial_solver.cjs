/* Real embedded vendor solver, isolated from app/UI and current catalog. */
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
(async () => {
  const browser = await chromium.launch({headless: true});
  try {
    const page = await browser.newPage();
    const root = path.resolve(__dirname, '..');
    const html = fs.readFileSync(path.join(root, 'preview/index.html'), 'utf8');
    const source = html.match(/<script[^>]*id="milp-source"[^>]*>([^<]+)<\/script>/)[1];
    await page.setContent('<script id="milp-source" type="text/plain">' + source + '</script>');
    await page.addScriptTag({path: process.env.PARTIAL_MODULE_PATH || path.join(root, 'web/partial-ranking.js')});
    const result = await page.evaluate(async () => {
      const make = (id, scores, family = id) => ({id, name: id, family_id: family, scores});
      const one = {minBenchmarks: 1, maxBenchmarks: 1, minWeight: 1, maxWeight: 1};
      const tight = make('tight', {a: .4, b: .2, c: 0});
      const wide = make('wide', {a: 1, b: .8, c: 0});
      const solve = (cards, order, free, extra = {}) => window.AAPartialRanking.optimize(cards, order, {...one, freeModelIds: free, ...extra});
      const answers = {};
      answers.secondary = await solve([tight, wide], ['a', 'c', 'b'], ['c', 'b']);
      answers.freeTies = await solve([make('tie', {a: 1, b: .8, c: .8})], ['a', 'c', 'b'], ['c', 'b']);
      answers.fixedLast = await solve([wide], ['b', 'a', 'c'], ['b', 'a']);
      answers.absoluteMiddle = await solve([wide], ['c', 'b', 'a'], ['c', 'a']);
      answers.impossibleMiddle = await solve([make('wrong', {a: .2, b: .9, c: .1})], ['a', 'b', 'c'], ['a', 'c']);
      answers.zero = await solve([make('zero', {a: .5, b: .5, c: .5})], ['a', 'b', 'c'], ['b', 'c']);
      answers.cancellation = await solve([make('opposite1', {a: 1, b: .5, c: 0}), make('opposite2', {a: 0, b: .5, c: 1})], ['a', 'b', 'c'], ['a', 'b', 'c'], {minBenchmarks: 2, maxBenchmarks: 2, minWeight: .5, maxWeight: .5});
      answers.allFree = await solve([tight, wide], ['c', 'b', 'a'], ['c', 'b', 'a']);
      answers.primaryWins = await solve([make('better', {a: .42, b: .21, c: 0}), wide], ['a', 'b', 'c'], ['b', 'c']);
      const six = Array.from({length: 6}, (_, i) => make('six' + i, {a: 1, b: .8, c: .2}));
      answers.six = await solve(six, ['a', 'c', 'b'], ['b', 'c'], {minBenchmarks: 6, maxBenchmarks: 12, minWeight: .05, maxWeight: .4});
      answers.familyImpossible = await solve(six.map(card => ({...card, family_id: 'same'})), ['a', 'c', 'b'], ['b', 'c'], {minBenchmarks: 6, maxBenchmarks: 12, minWeight: .05, maxWeight: .4});
      const NativeWorker = window.Worker;
      window.Worker = class extends NativeWorker {
        postMessage(model) {
          if (model.optimize === 'pairwiseSlopeObjective') {
            setTimeout(() => this.onmessage({data: {answer: {feasible: true, bounded: true, z0: 1, w0: 100, assignment_0_0: 1, assignment_1_1: 1, assignment_2_2: 1}}}), 0);
          } else super.postMessage(model);
        }
      };
      try { answers.invalidSecondary = await solve([tight, wide], ['a', 'c', 'b'], ['b', 'c']); }
      finally { window.Worker = NativeWorker; }
      window.Worker = class extends NativeWorker { postMessage(model) { if (model.optimize !== 'pairwiseSlopeObjective') super.postMessage(model); } };
      try { answers.timeoutSecondary = await solve([tight, wide], ['a', 'c', 'b'], ['b', 'c'], {solveTimeoutMs: 500}); }
      finally { window.Worker = NativeWorker; }
      window.Worker = class extends NativeWorker { postMessage(model) { if (model.optimize !== 'pairwiseSlopeObjective') super.postMessage(model); } };
      try {
        let resolveProgress, finished = false;
        const progress = new Promise(resolve => { resolveProgress = resolve; });
        const pending = window.AAPartialRanking.optimize([tight, wide], ['a', 'c', 'b'], {...one, freeModelIds: ['b', 'c'], solveTimeoutMs: 500}, {onPrimary: answer => {
          answers.progress = structuredClone(answer);
          answer.weights[0].weightPercent = 999;
          resolveProgress();
        }}).then(answer => { finished = true; return answer; });
        await progress;
        answers.progressBeforeFinal = !finished;
        answers.progressFinal = await pending;
      } finally { window.Worker = NativeWorker; }
      const before = new AbortController(); before.abort();
      try { await window.AAPartialRanking.optimize([tight, wide], ['a', 'c', 'b'], {...one, freeModelIds: ['b', 'c']}, {signal: before.signal}); }
      catch (error) { answers.abortBefore = error.message; }
      let terminated = 0;
      window.Worker = class extends NativeWorker {
        postMessage() {}
        terminate() { terminated++; return super.terminate(); }
      };
      try {
        const controller = new AbortController();
        const pending = window.AAPartialRanking.optimize([tight, wide], ['a', 'c', 'b'], {...one, freeModelIds: ['b', 'c']}, {signal: controller.signal});
        setTimeout(() => controller.abort(), 0);
        try { await pending; } catch (error) { answers.abortActivePrimary = error.message; }
        answers.abortPrimaryTerminated = terminated > 0;
      } finally { window.Worker = NativeWorker; }
      terminated = 0;
      window.Worker = class extends NativeWorker {
        postMessage(model) { if (model.optimize !== 'pairwiseSlopeObjective') super.postMessage(model); }
        terminate() { terminated++; return super.terminate(); }
      };
      try {
        const controller = new AbortController(), start = performance.now();
        answers.abortSecondary = await window.AAPartialRanking.optimize([tight, wide], ['a', 'c', 'b'], {...one, freeModelIds: ['b', 'c']}, {signal: controller.signal, onPrimary: answer => {
          answers.abortPrimaryProof = structuredClone(answer);
          answer.weights[0].weightPercent = 999;
          setTimeout(() => controller.abort(), 0);
        }});
        answers.abortSecondaryElapsed = performance.now() - start;
        answers.abortSecondaryTerminated = terminated > 0;
      } finally { window.Worker = NativeWorker; }
      answers.lpUncertain = await solve([make('swap1', {a: 1, b: .8, c: 0}), make('swap2', {a: 1, b: 0, c: .8})], ['a', 'b', 'c'], ['b', 'c']);
      window.Worker = class extends NativeWorker { postMessage(model) { if (model.optimize !== 'pairwiseSlopeObjective') super.postMessage(model); } };
      try {
        answers.allFreeTimeout = await window.AAPartialRanking.optimize([tight, wide], ['a', 'b', 'c'], {...one, freeModelIds: ['a', 'b', 'c'], solveTimeoutMs: 500}, {onPrimary: answer => { answers.allFreeProgress = structuredClone(answer); }});
        const controller = new AbortController();
        answers.allFreeCancelled = await window.AAPartialRanking.optimize([tight, wide], ['a', 'b', 'c'], {...one, freeModelIds: ['a', 'b', 'c']}, {signal: controller.signal, onPrimary: answer => { answers.allFreeCancelProof = structuredClone(answer); setTimeout(() => controller.abort(), 0); }});
      } finally { window.Worker = NativeWorker; }
      let impossibleCallback = false;
      answers.allFreeInfeasible = await window.AAPartialRanking.optimize(six.map(card => ({...card, family_id: 'same'})), ['a', 'b', 'c'], {minBenchmarks: 6, maxBenchmarks: 12, minWeight: .05, maxWeight: .4, freeModelIds: ['a', 'b', 'c']}, {onPrimary: () => { impossibleCallback = true; }});
      answers.impossibleCallback = impossibleCallback;
      return answers;
    });
    assert.equal(result.secondary.realized, true);
    assert.equal(result.secondary.weights[0].benchmarkId, 'wide');
    assert.ok(Math.abs(result.secondary.minimumGap - 20) < 1e-7);
    assert.equal(result.secondary.secondaryOptimizationStatus, 'optimal');
    assert.deepEqual(result.secondary.actual.map(item => item.id), ['a', 'b', 'c']);
    assert.equal(result.secondary.slopeMagnitude, 50);
    assert.equal(result.secondary.regressionSlope, -50);
    assert.ok(result.secondary.scoreVariance > 0);
    assert.equal(result.freeTies.realized, true, 'Free-free ties must not prevent a fixed first place');
    assert.equal(result.freeTies.sortedMinimumGap, 0);
    assert.equal(result.fixedLast.realized, true);
    assert.equal(result.fixedLast.actual[2].id, 'c');
    assert.equal(result.fixedLast.minimumGap, 80);
    assert.equal(result.absoluteMiddle.realized, true);
    assert.deepEqual(result.absoluteMiddle.targetPositions, [{id: 'b', position: 2}]);
    assert.equal(result.absoluteMiddle.actual[1].id, 'b');
    assert.equal(result.impossibleMiddle, null, 'A weakly infeasible absolute position is not relabeled reachable');
    assert.equal(result.zero.realized, false);
    assert.equal(result.zero.minimumGap, 0);
    assert.equal(result.zero.secondaryOptimizationStatus, 'skipped_unrealized_target');
    assert.equal(result.cancellation.slopeMagnitude, 0);
    assert.equal(result.cancellation.scoreVariance, 0);
    assert.equal(result.cancellation.realized, true);
    assert.equal(result.allFree.realized, true);
    assert.equal(result.allFree.rankingMode, 'free');
    assert.equal(result.allFree.primaryApplicable, false);
    assert.equal(result.allFree.primaryMinimumGap, null);
    assert.equal(result.allFree.minimumGap, null);
    assert.equal(result.allFree.weights[0].benchmarkId, 'wide');
    assert.equal(result.primaryWins.weights[0].benchmarkId, 'better');
    assert.ok(Math.abs(result.primaryWins.minimumGap - 21) < 1e-7);
    assert.equal(result.six.weights.length, 6);
    assert.equal(result.six.weights.reduce((sum, w) => sum + w.weightPercent, 0), 100);
    assert.ok(result.six.weights.every(w => Number.isInteger(w.weightPercent) && w.weightPercent >= 5 && w.weightPercent <= 40));
    assert.equal(result.familyImpossible, null);
    assert.equal(result.invalidSecondary.secondaryOptimizationStatus, 'invalid_solution');
    assert.equal(result.invalidSecondary.minimumGap, result.invalidSecondary.primaryMinimumGap);
    assert.equal(result.timeoutSecondary.secondaryOptimizationStatus, 'timeout');
    assert.equal(result.timeoutSecondary.minimumGap, result.timeoutSecondary.primaryMinimumGap);
    assert.equal(result.progressBeforeFinal, true);
    assert.equal(result.progress.secondaryOptimizationStatus, 'running');
    assert.equal(result.progress.primaryOptimizationStatus, 'optimal');
    assert.equal(result.progress.realized, true);
    assert.equal(result.progress.minimumGap, result.progress.primaryMinimumGap);
    assert.equal(result.progressFinal.secondaryOptimizationStatus, 'timeout');
    assert.equal(result.progressFinal.weights[0].weightPercent, 100, 'Progress callbacks must not mutate retained primary proof weights');
    assert.equal(result.abortBefore, 'SOLVE_CANCELLED');
    assert.equal(result.abortActivePrimary, 'SOLVE_CANCELLED');
    assert.equal(result.abortPrimaryTerminated, true);
    assert.equal(result.abortSecondary.secondaryOptimizationStatus, 'cancelled');
    assert.equal(result.abortSecondary.realized, true);
    assert.equal(result.abortSecondary.minimumGap, result.abortPrimaryProof.minimumGap);
    assert.deepEqual(result.abortSecondary.weights, result.abortPrimaryProof.weights);
    assert.equal(result.abortSecondary.weights[0].weightPercent, 100);
    assert.equal(result.abortSecondaryTerminated, true);
    assert.ok(result.abortSecondaryElapsed < 1500, 'Cancellation must settle immediately rather than waiting for the solve timeout');
    assert.equal(result.secondary.pairOrderPresolve.fixedOrientations, 1);
    const proven = result.secondary.pairOrderPresolve.proofs[0];
    assert.ok(Math.abs(proven.lowerBound + 80) < .001 && Math.abs(proven.upperBound + 20) < .001);
    assert.equal(proven.orientation, 0);
    assert.equal(result.lpUncertain.pairOrderPresolve.fixedOrientations, 0, 'A single primary incumbent must not determine a free-pair order');
    assert.ok(result.lpUncertain.pairOrderPresolve.proofs[0].lowerBound < 0 && result.lpUncertain.pairOrderPresolve.proofs[0].upperBound > 0);
    assert.equal(result.allFreeProgress.candidateKind, 'feasible');
    assert.equal(result.allFreeProgress.primaryOptimizationStatus, 'not_applicable');
    assert.equal(result.allFreeProgress.minimumGap, null);
    assert.equal(result.allFreeProgress.separationOptimal, false);
    assert.equal(result.allFreeProgress.secondaryOptimizationStatus, 'running');
    assert.equal(result.allFreeTimeout.secondaryOptimizationStatus, 'timeout');
    assert.equal(result.allFreeTimeout.candidateKind, 'feasible');
    assert.equal(result.allFreeTimeout.separationOptimal, false);
    assert.deepEqual(result.allFreeTimeout.weights, result.allFreeProgress.weights);
    assert.equal(result.allFreeTimeout.weights.reduce((sum, w) => sum + w.weightPercent, 0), 100);
    assert.equal(result.allFreeCancelled.secondaryOptimizationStatus, 'cancelled');
    assert.equal(result.allFreeCancelled.primaryApplicable, false);
    assert.deepEqual(result.allFreeCancelled.weights, result.allFreeCancelProof.weights);
    assert.equal(result.allFreeInfeasible, null);
    assert.equal(result.impossibleCallback, false);
    console.log('Partial ranking solver: 21 real-worker scenarios passed.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
