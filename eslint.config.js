// Written for this repo from docs/DESIGN.md: layer import rules (§3) and banned raw-HTML sinks (§11.2).
import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

const LAYERS = [
  'app',
  'core',
  'db',
  'inject',
  'offscreen',
  'panel',
  'platform',
  'shared',
  'sw',
  'vendor',
  'welcome',
  'workers',
];

/**
 * no-restricted-imports for a layer that may import only `allowed` (§3 import rules), and of the others
 * only the files `besides`.
 */
function layerRule(layer, allowed, besides = []) {
  const banned = LAYERS.filter((name) => name !== layer && !allowed.includes(name));
  return {
    files: [`src/${layer}/**/*.{ts,tsx}`],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: `^(?!\\.\\./(${besides.join('|')})$)(.*/)?(${banned.join('|')})(/|$)`,
              message: `src/${layer} may import only: ${[layer, ...allowed, ...besides].join(', ')} (docs/DESIGN.md §3).`,
            },
          ],
        },
      ],
    },
  };
}

const NO_CHROME = {
  'no-restricted-globals': [
    'error',
    { name: 'chrome', message: 'Only src/platform calls chrome.* (docs/DESIGN.md §3).' },
  ],
};

const RAW_HTML =
  'Raw-HTML sinks are banned outside the sanitiser in src/panel/dom (docs/DESIGN.md §11.2).';

const PLAIN_IMG =
  'A store image loads without cookies or a referrer: give <img> crossOrigin and referrerPolicy (docs/DESIGN.md §9.8).';

export default defineConfig([
  {
    ignores: [
      'node_modules/',
      'dist/',
      'release/',
      'coverage/',
      'test-results/',
      'playwright-report/',
      'fixtures/raw/',
      // Files copied from the upload tool: checked by hash, never edited (DESIGN §8.5, V206).
      'vendor/',
      'keys/',
      'docs/',
      // M0.5 spike harness: throwaway plain JS, outside the product's layers (docs/spikes.md).
      'spikes/',
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      'no-restricted-syntax': [
        'error',
        { selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']", message: RAW_HTML },
        { selector: "JSXAttribute[name.name='srcDoc']", message: RAW_HTML },
        {
          selector: 'AssignmentExpression[left.property.name=/^(innerHTML|outerHTML|srcdoc)$/]',
          message: RAW_HTML,
        },
        {
          selector: "CallExpression[callee.property.name='insertAdjacentHTML']",
          message: RAW_HTML,
        },
        {
          selector:
            "CallExpression[callee.object.name='document'][callee.property.name=/^write(ln)?$/]",
          message: RAW_HTML,
        },
        {
          selector:
            "CallExpression[callee.property.name='setAttribute'][arguments.0.value='srcdoc']",
          message: RAW_HTML,
        },
        {
          selector:
            "JSXOpeningElement[name.name='img']:not(:has(JSXAttribute[name.name='crossOrigin']))",
          message: PLAIN_IMG,
        },
        {
          selector:
            "JSXOpeningElement[name.name='img']:not(:has(JSXAttribute[name.name='referrerPolicy']))",
          message: PLAIN_IMG,
        },
      ],
    },
  },
  {
    files: ['src/**/*.tsx'],
    ...reactHooks.configs.flat.recommended,
  },
  layerRule('core', ['shared', 'vendor']),
  layerRule('db', ['core', 'shared']),
  // `inject`: the app reader is handed to Chrome as a function, not built as a file (§4.4, D81).
  layerRule('app', ['core', 'db', 'inject', 'platform', 'shared', 'vendor']),
  layerRule('workers', ['core', 'db', 'shared', 'vendor']),
  layerRule('shared', []),
  layerRule('platform', ['shared']),
  // `app/full-width`: the one piece of work that runs there, with the panel closed (§10.5, D65).
  layerRule('sw', ['shared', 'platform'], ['app/full-width']),
  layerRule('offscreen', ['shared', 'platform']),
  layerRule(
    'panel',
    LAYERS.filter((name) => name !== 'inject'),
  ),
  layerRule(
    'welcome',
    LAYERS.filter((name) => name !== 'inject'),
  ),
  {
    // Page scripts are built as self-contained files: shared/limits and shared/protocol, plain
    // numbers both, are the only outside imports, and a page script may import its siblings in
    // src/inject (§3, §4.4).
    files: ['src/inject/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(?!((\\.\\./)+shared/(limits|protocol)|\\./[\\w.-]+)$)',
              message:
                'src/inject may import only shared/limits, shared/protocol and its own files (docs/DESIGN.md §3).',
            },
          ],
        },
      ],
    },
  },
  {
    // chrome.* lives in src/platform; the service worker and page scripts are Chrome glue by nature.
    files: [
      'src/app/**',
      'src/core/**',
      'src/db/**',
      'src/offscreen/**',
      'src/panel/**',
      'src/shared/**',
      'src/welcome/**',
      'src/workers/**',
    ],
    rules: NO_CHROME,
  },
  {
    // The one place allowed to write raw HTML: the sanitiser itself.
    files: ['src/panel/dom/sanitize*.ts'],
    rules: { 'no-restricted-syntax': 'off' },
  },
]);
