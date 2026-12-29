import js from '@eslint/js'
import ts from '@typescript-eslint/eslint-plugin'

export default [
    { ignores: ['main.js', '**/.build/'] },
    js.configs.recommended,
    ...ts.configs['flat/recommended'],
    {
        files: ['**/*.ts'],
        rules: {
            '@typescript-eslint/no-unused-vars': ['error', { args: 'none' }],
            '@typescript-eslint/ban-ts-comment': 'off',
            '@typescript-eslint/no-empty-function': 'off',
            'no-prototype-builtins': 'off',
            // esbuild keeps every import that is not `import type`: one used only for its types would close an import cycle
            '@typescript-eslint/consistent-type-imports': ['error', { disallowTypeAnnotations: false }],
            '@typescript-eslint/no-import-type-side-effects': 'error',
        },
    },
    {
        // Node scripts, and stand-ins for Obsidian that only implement what the sample data touches
        files: ['**/*.mjs', 'scripts/**'],
        languageOptions: {
            globals: { process: 'readonly', console: 'readonly', setTimeout: 'readonly', clearTimeout: 'readonly', WebSocket: 'readonly', Buffer: 'readonly' },
        },
        rules: {
            '@typescript-eslint/no-explicit-any': 'off',
            '@typescript-eslint/no-unused-expressions': ['error', { allowTernary: true }],
            'no-empty': ['error', { allowEmptyCatch: true }],
        },
    },
]
