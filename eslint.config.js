import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default [
    { ignores: ['data/', 'modules/.test-output/', 'packages/server/public/app/'] },
    js.configs.recommended,
    {
        files: [
            'eslint.config.js',
            'packages/*/src/**/*.js',
            'packages/cli/**/*.mjs',
            'research/**/*.mjs',
            'test/**/*.{js,mjs}',
            'modules/*/server/**/*.js',
            'modules/*/test/**/*.mjs',
            'packages/cli/templates/*/server/**/*.js',
        ],
        languageOptions: { globals: globals.node },
    },
    {
        files: ['packages/server/public/**/*.js', 'packages/sdk/**/*.js', 'modules/*/sources/**/*.js', 'modules/*/control/**/*.js', 'modules/*/assets/**/*.js', 'packages/cli/templates/*/sources/**/*.js', 'packages/cli/templates/*/control/**/*.js'],
        languageOptions: { globals: globals.browser },
    },
    ...tseslint.config({
        files: ['packages/ui/src/**/*.{ts,tsx}', 'packages/ui/vite.config.ts'],
        extends: [tseslint.configs.recommended],
        languageOptions: {
            parserOptions: {
                ecmaFeatures: { jsx: true },
            },
            globals: {
                ...globals.browser,
                ...globals.node,
            },
        },
        rules: {
            '@typescript-eslint/no-unused-vars': ['error', {
                argsIgnorePattern: '^_',
                varsIgnorePattern: '^_',
            }],
        },
    }),
];
