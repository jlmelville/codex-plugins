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
  { ignores: ['.venv/**', '**/vendor/**', 'plugins/*/*.js', 'plugins/web-editor/shared/*.js'] },
  { rules },
  {
    files: ['**/*.mjs', '*.js', 'plugins/web-editor/protocol.cjs'],
    languageOptions: { globals: globals.node }
  },
  {
    files: ['plugins/web-editor/ui/**'],
    languageOptions: { globals: { ...globals.browser, ...globals.commonjs, modules: 'readonly' } },
    rules: { 'no-restricted-modules': ['error', 'node:*', '../*'] }
  },
  {
    // The server inserts the identical, separately checked R Markdown sources here.
    files: ['plugins/web-editor/ui/core.cjs'],
    languageOptions: {
      globals: {
        finder: 'readonly',
        mountOutline: 'readonly',
        mountPanes: 'readonly',
        rememberPlace: 'readonly',
        textPlace: 'readonly',
        previewReady: 'readonly',
        flushPlace: 'readonly',
        showPassage: 'readonly',
        review: 'readonly',
        selectedFile: 'readonly',
        FileSession: 'readonly',
        setStatus: 'readonly',
        reviewPanel: 'readonly',
        rewriteSlot: 'readonly'
      }
    },
    rules: { 'no-unused-vars': ['error', { varsIgnorePattern: '^cm$' }] }
  },
  {
    files: ['tests/browser/*.mjs'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } }
  }
];
