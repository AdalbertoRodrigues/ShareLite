// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/out/**',
      '**/build/**',
      '**/release/**',
      '**/coverage/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.node },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  {
    // CommonJS entry points (addon loader, Electron test fixtures).
    files: ['**/*.cjs', '**/*.cts', 'native/index.js'],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    files: ['client/src/renderer/**/*.{ts,tsx}'],
    languageOptions: {
      globals: { ...globals.browser },
    },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    // Hard guardrails: the app must never touch the microphone or the
    // system-wide loopback. These are also enforced by tests.
    files: ['client/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-properties': [
        'error',
        {
          property: 'setMicrophoneEnabled',
          message: 'ShareLite must never publish a microphone track.',
        },
        {
          property: 'getUserMedia',
          message: 'Use getDisplayMedia (video only). getUserMedia is forbidden.',
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: "Literal[value='loopback']",
          message: "System-wide loopback audio ('loopback') is forbidden.",
        },
        {
          selector: "MemberExpression[object.property.name='Source'][property.name='Microphone']",
          message: 'Microphone sources are forbidden.',
        },
      ],
    },
  },
);
