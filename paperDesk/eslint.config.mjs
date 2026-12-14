import js from '@eslint/js';
import globals from 'globals';
export default [
  js.configs.recommended,
  { rules: { 'no-console': 'warn' } },
  { files: ['**/*.cjs'], languageOptions: { globals: globals.node } },
  { files: ['**/*.js'], languageOptions: { globals: globals.browser } },
];
