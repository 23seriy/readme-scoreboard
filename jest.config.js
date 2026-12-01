/**
 * Jest configuration.
 *
 * Coverage thresholds are intentionally set slightly below the current
 * measured coverage so the suite passes today, while still failing CI if
 * coverage regresses. Raise these numbers as coverage improves.
 *
 * Baseline (v1.11.1): statements 81.53%, branches 66.46%,
 * functions 78.35%, lines 83.90%.
 * Current (v1.18.0, src/index.js included): statements 92.19%,
 *                     branches 72.00%, functions 92.59%, lines 94.19%.
 */
module.exports = {
  testEnvironment: 'node',
  collectCoverageFrom: [
    'src/**/*.js',
  ],
  coverageDirectory: 'coverage',
  coverageReporters: ['text', 'text-summary', 'lcov', 'json-summary'],
  coverageThreshold: {
    global: {
      statements: 92,
      branches: 71,
      functions: 92,
      lines: 94,
    },
  },
};
