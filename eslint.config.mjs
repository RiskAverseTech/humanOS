import { defineConfig, globalIgnores } from 'eslint/config'
import nextVitals from 'eslint-config-next/core-web-vitals'
import nextTs from 'eslint-config-next/typescript'

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // New with the React 19 lint rules. It flags effects that set state
      // synchronously, a pattern the chat and settings screens use in many
      // places and that works. Reported as a warning until those effects are
      // reworked with the UI under test; do not silence new code with it.
      'react-hooks/set-state-in-effect': 'warn',
    },
  },
  globalIgnores(['.next/**', 'out/**', 'build/**', 'next-env.d.ts', 'public/sw.js']),
])
