import { cloudflare } from '@cloudflare/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve, sep } from 'node:path'

export default defineConfig(({ command, mode, isPreview }) => ({
  define: {
    __DEEPLENS_HOSTED_BUILD__: command === 'build' && mode === 'hosted',
  },
  plugins: [
    {
      name: 'block-local-preview-of-hosted-build',
      enforce: 'pre',
      config(userConfig) {
        if (!isPreview) return
        const root = userConfig.root ?? process.cwd()
        const deployConfig = resolve(root, '.wrangler/deploy/config.json')
        if (!existsSync(deployConfig)) return
        const { configPath } = JSON.parse(readFileSync(deployConfig, 'utf8'))
        const hostedDir = resolve(root, 'dist/hosted') + sep
        if (resolve(dirname(deployConfig), configPath).startsWith(hostedDir)) {
          throw new Error('Build in the default mode for local preview.')
        }
      },
    },
    react(),
    tailwindcss(),
    cloudflare({ remoteBindings: false }),
    {
      name: 'exclude-local-secrets-from-build',
      enforce: 'post',
      generateBundle: {
        order: 'post',
        handler(_options, bundle) {
          // The Cloudflare plugin emits this asset for local preview.
          delete bundle['.dev.vars']
        },
      },
    },
  ],
  // An explicitly hosted build is kept separate from the default local preview.
  build: { outDir: mode === 'hosted' ? 'dist/hosted' : 'dist' },
}))
