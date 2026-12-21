import js from '@eslint/js';
import eslintComments from '@eslint-community/eslint-plugin-eslint-comments';
import { defineConfig, globalIgnores } from 'eslint/config';
import prettierConfig from 'eslint-config-prettier/flat';
import jestPlugin from 'eslint-plugin-jest';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import simpleImportSort from 'eslint-plugin-simple-import-sort';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const ALLOWED_COMMENT_DIRECTIVE =
  /^(\/\s*<reference\b|@ts-expect-error\b|@vitest-environment\b|prettier-ignore\b|v8 ignore\b|istanbul ignore\b)/;

const localAntiSlopPlugin = {
  rules: {
    'no-comments': {
      meta: {
        type: 'problem',
        docs: {
          description: 'Disallow comments and docblocks outside explicit machine directives',
        },
        schema: [],
      },
      create(context) {
        return {
          Program() {
            for (const comment of context.sourceCode.getAllComments()) {
              const trimmed = comment.value.trim();
              if (!ALLOWED_COMMENT_DIRECTIVE.test(trimmed)) {
                context.report({
                  loc: comment.loc,
                  message:
                    'Comments and docblocks are prohibited. Remove the comment and express intent through clear naming and types.',
                });
              }
            }
          },
        };
      },
    },
  },
};

const SHARED_RESTRICTED_SYNTAX = [
  {
    selector:
      "TSAsExpression[expression.type='TSAsExpression'][expression.typeAnnotation.type='TSUnknownKeyword']",
    message:
      'Double cast (as unknown as T) launders types. Validate external data at the boundary with a schema or narrow with a type guard.',
  },
  {
    selector: 'TSEnumDeclaration',
    message: 'Use literal union types or `as const` objects instead of TypeScript enums.',
  },
];

const BOUNDARY_TRY_CATCH_FILES = [
  'apps/api/src/infra/**/*.ts',
  'apps/api/src/common/guards/**/*.ts',
  'apps/api/src/modules/**/processors/**/*.ts',
  'apps/api/src/modules/**/extraction/**/*.ts',
  'apps/api/src/modules/**/analysis/**/*.ts',
  'apps/api/src/modules/**/*.service.ts',
  'apps/api/scripts/**/*.ts',
  'apps/api/test/**/*.ts',
  'apps/web/src/app/**/*.{ts,tsx}',
  'apps/web/src/components/**/*.{ts,tsx}',
  'apps/web/src/lib/utils.ts',
];

export default defineConfig([
  globalIgnores([
    '**/node_modules/**',
    'apps/web/dist/**',
    'apps/api/dist/**',
    '**/build/**',
    '**/dist/**',
    '**/generated/**',
    '**/.astro/**',
    '.agent/**',
    '.agents/**',
    '.claude/**',
    '.codex/**',
    '.impeccable/**',
  ]),

  {
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
      reportUnusedInlineConfigs: 'error',
    },
  },

  {
    files: ['**/*.{js,mjs,cjs,jsx}'],
    extends: [js.configs.recommended],
  },

  {
    files: ['**/*.{ts,tsx}'],
    extends: [tseslint.configs.recommendedTypeChecked, tseslint.configs.stylisticTypeChecked],
    ignores: ['**/prisma.config.ts'],
    plugins: {
      '@eslint-community/eslint-comments': eslintComments,
      local: localAntiSlopPlugin,
    },
    languageOptions: {
      parserOptions: {
        projectService: true,
      },
    },
    rules: {
      '@typescript-eslint/no-empty-object-type': [
        'error',
        { allowInterfaces: 'with-single-extends' },
      ],
      '@typescript-eslint/ban-ts-comment': [
        'error',
        {
          'ts-ignore': true,
          'ts-nocheck': true,
          'ts-expect-error': { descriptionFormat: '^: TS\\d+ because .+$' },
        },
      ],
      '@typescript-eslint/no-unnecessary-condition': 'error',
      '@typescript-eslint/no-unnecessary-type-assertion': 'error',
      '@eslint-community/eslint-comments/no-use': ['error', { allow: [] }],
      'preserve-caught-error': ['error', { requireCatchParameter: true }],
      'local/no-comments': 'error',
      'no-restricted-syntax': [
        'error',
        ...SHARED_RESTRICTED_SYNTAX,
        {
          selector: 'TryStatement',
          message:
            'Do not catch exceptions inside domain modules. Let errors propagate to boundary handlers.',
        },
      ],
    },
  },

  {
    files: BOUNDARY_TRY_CATCH_FILES,
    rules: {
      'no-restricted-syntax': ['error', ...SHARED_RESTRICTED_SYNTAX],
    },
  },

  {
    files: [
      'apps/web/src/components/ui/**/*.{ts,tsx}',
      'apps/static/src/components/ui/**/*.{ts,tsx}',
    ],
    rules: {
      'local/no-comments': 'off',
      '@typescript-eslint/no-unnecessary-condition': 'off',
    },
  },

  {
    files: ['**/*.{js,mjs,cjs,jsx,ts,tsx}'],
    plugins: {
      'simple-import-sort': simpleImportSort,
    },
    rules: {
      'simple-import-sort/imports': 'error',
      'simple-import-sort/exports': 'error',
    },
  },

  {
    files: ['apps/api/**/*.ts'],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.jest,
      },
    },
    rules: {
      '@typescript-eslint/explicit-function-return-type': 'off',
      '@typescript-eslint/explicit-module-boundary-types': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
      'no-unused-vars': 'off',
    },
  },

  {
    files: ['**/*.{spec,test}.{ts,tsx}'],
    plugins: {
      jest: jestPlugin,
    },
    rules: {
      'jest/expect-expect': 'error',
      'jest/no-disabled-tests': 'error',
      'jest/no-focused-tests': 'error',
      'jest/no-commented-out-tests': 'error',
      'jest/no-conditional-expect': 'error',
      'jest/no-conditional-in-test': 'error',
      'jest/prefer-called-with': 'error',
      'jest/no-mocks-import': 'error',
      'jest/no-restricted-matchers': [
        'error',
        {
          toBeDefined:
            'Assert a concrete value with toBe() or toStrictEqual() instead of toBeDefined().',
          toBeTruthy:
            'Assert a concrete value with toBe(true) or toStrictEqual() instead of toBeTruthy().',
          toBeFalsy:
            'Assert a concrete value with toBe(false) or toBeNull() instead of toBeFalsy().',
          toMatchSnapshot: 'Assert specific behavioral expectations instead of snapshots.',
          toMatchInlineSnapshot:
            'Assert specific behavioral expectations instead of inline snapshots.',
        },
      ],
      'no-restricted-syntax': [
        'error',
        ...SHARED_RESTRICTED_SYNTAX,
        {
          selector: "CallExpression[callee.property.name='mock'][arguments.0.value=/^\\./]",
          message: 'Do not mock relative internal modules. Mock only external I/O boundaries.',
        },
      ],
    },
  },

  {
    files: ['apps/web/**/*.{js,jsx,ts,tsx}'],
    ignores: ['apps/web/src/components/ui/**/*.{ts,tsx}', 'apps/web/src/hooks/use-mobile.ts'],
    extends: [reactHooks.configs.flat.recommended, reactRefresh.configs.vite],
    languageOptions: {
      globals: globals.browser,
    },
  },

  prettierConfig,

  {
    files: ['**/*.{js,jsx,ts,tsx}'],
    rules: {
      curly: ['error', 'all'],
    },
  },
]);
