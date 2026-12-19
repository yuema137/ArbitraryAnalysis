# Vendored solver

`solver-1.2.0.js` is the browser distribution of `javascript-lp-solver` version 1.2.0, distributed under the Unlicense in `solver-LICENSE.txt`.

- Upstream: <https://github.com/JWally/jsLPSolver>
- Fixed package: <https://registry.npmjs.org/javascript-lp-solver/-/javascript-lp-solver-1.2.0.tgz>
- Package entry: `dist/solver.global.js`

The build embeds this source into the standalone preview. The application runs it in a local Web Worker, with no CDN, model API, or external solver service. The worker is terminated after 30 seconds; a timeout is reported as an incomplete solve, never as proof of infeasibility. Successful results are checked for weight bounds, total weight, integrality, cardinality, and unique benchmark families before display.
