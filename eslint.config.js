// npm run lint. Catches mistakes (unused or undefined names, unreachable code), not style.
import js from '@eslint/js';
import globals from 'globals';

const rules = {
  ...js.configs.recommended.rules,
  'no-unused-vars': ['error', { argsIgnorePattern: '^_|^p$', caughtErrors: 'none', ignoreRestSiblings: true }],
  'no-empty': ['error', { allowEmptyCatch: true }],
  'no-control-regex': 'off', // names are cleaned of control characters on purpose
  eqeqeq: ['error', 'always', { null: 'ignore' }],
  'no-var': 'error',
  'prefer-const': ['error', { destructuring: 'all' }],
};
export default [
  { ignores: ['dist/', 'node_modules/', 'android/', 'public/'] },
  { files: ['src/**/*.js'], rules, languageOptions: { globals: { ...globals.browser, __VERSION__: 'readonly', YT: 'readonly', google: 'readonly' } } },
  { files: ['src/sw.js'], languageOptions: { globals: { ...globals.serviceworker, __SHELL__: 'readonly' } } },
  { files: ['server/**/*.js', 'api/**/*.js', 'shared/**/*.js', 'tests/**/*.mjs', '*.js', '*.mjs'], rules, languageOptions: { globals: { ...globals.node } } },
  // The browser tests contain functions that run inside the page.
  { files: ['tests/browser/**', 'tests/android/app.mjs'], rules, languageOptions: { globals: { ...globals.node, ...globals.browser } } },
];
