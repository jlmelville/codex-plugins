import js from '@eslint/js';
import globals from 'globals';

export const rules = {
  ...js.configs.recommended.rules,
  'prefer-const': 'error',
  'no-shadow': 'error',
  'no-var': 'error',
  'no-duplicate-imports': 'error',
  eqeqeq: 'error',
  complexity: ['error', 12],
  'max-lines-per-function': ['error', { max: 70, skipBlankLines: true, skipComments: true }]
};

export default [
  // The desktop assembles these classic scripts into one lexical scope.
  // tools/check-ui.mjs lints that scope and maps errors back to each file.
  { ignores: ['.venv/**', '**/vendor/**', 'plugins/*/*.js'] },
  { languageOptions: { globals: globals.node }, rules },
  {
    files: ['tests/browser/*.mjs'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } }
  }
];
