import js from '@eslint/js';
import globals from 'globals';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';
import stylistic from '@stylistic/eslint-plugin';
import security from 'eslint-plugin-security';

export default defineConfig([
  // Ignore generated files
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/build/**',
      '**/coverage/**',
    ],
  },

  // Static analysis and formatting for source files
  {
    files: [
      'backend/**/*.{js,cjs,mjs,ts,cts,mts}',
      'frontend/src/**/*.{js,cjs,mjs,jsx,ts,tsx}',
    ],
    extends: [
      js.configs.recommended,
      stylistic.configs.recommended,
    ],
  },

  // Backend: Node.js and security rules
  {
    files: ['backend/**/*.{js,cjs,mjs,ts,cts,mts}'],
    languageOptions: {
      globals: globals.node,
    },
    extends: [
      security.configs.recommended,
    ],
  },

  // Frontend: Browser globals
  {
    files: ['frontend/src/**/*.{js,cjs,mjs,jsx,ts,tsx}'],
    languageOptions: {
      globals: globals.browser,
    },
  },

  // TypeScript: Type-aware bug detection
  {
    files: [
      'backend/**/*.{ts,cts,mts}',
      'frontend/src/**/*.{ts,tsx,cts,mts}',
    ],
    extends: [
      tseslint.configs.recommendedTypeChecked,
    ],
    languageOptions: {
      parserOptions: {
        projectService: true,
      },
    },
  },
  {
  files: [
    'backend/**/*.{js,cjs,mjs,ts,cts,mts}',
    'frontend/src/**/*.{js,cjs,mjs,jsx,ts,tsx}',
  ],
  rules: {
    '@stylistic/semi': ['error', 'always'],

    '@stylistic/quotes': [
      'error',
      'double',
      { avoidEscape: true },
    ],
  },
},
]);