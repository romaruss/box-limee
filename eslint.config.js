import js from '@eslint/js'
import globals from 'globals'
import pluginVue from 'eslint-plugin-vue'
import { withVueTs, vueTsConfigs } from '@vue/eslint-config-typescript'
import skipFormatting from '@vue/eslint-config-prettier/skip-formatting'

export default withVueTs(
  {
    name: 'app/files-to-lint',
    files: ['**/*.{ts,mts,tsx,vue}'],
  },
  {
    name: 'app/files-to-ignore',
    ignores: [
      '**/dist/**',
      '**/dist-ssr/**',
      '**/coverage/**',
      '**/node_modules/**',
      'data/**',
      'public/**',
    ],
  },
  {
    name: 'app/browser-globals',
    files: ['src/**/*.{ts,vue}', 'shared/**/*.ts'],
    languageOptions: {
      globals: globals.browser,
    },
  },
  {
    name: 'app/node-globals',
    files: ['vite.config.ts', 'eslint.config.js', 'scripts/**/*.mjs'],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    name: 'app/functions-globals',
    files: ['functions/**/*.ts'],
    languageOptions: {
      globals: globals.worker,
    },
  },
  js.configs.recommended,
  ...pluginVue.configs['flat/essential'],
  vueTsConfigs.recommended,
  skipFormatting,
)
