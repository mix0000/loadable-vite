import fs from 'node:fs/promises'
import path from 'node:path'
import type { Plugin } from 'vite'
import { transformLoadable } from './transform.js'

export interface LoadableSignature {
  name: string
  from: string
}

export interface LoadableVitePluginOptions {
  /** Custom import signatures to recognize in addition to @loadable-vite/component */
  signatures?: LoadableSignature[]
  /** Automatically set build.manifest on client builds (default: true) */
  manifest?: boolean | string
  /** Optional path to copy the generated manifest.json after build completes */
  manifestOutput?: string
}

export interface TransformLoadableOptions {
  /** Absolute or project-relative file path of the module being transformed */
  id: string
  /** Project root used to compute normalized manifest keys */
  root?: string
  /** Whether transforming for SSR build (emits lazy require() for sync resolution) */
  ssr?: boolean
  /** Custom import signatures */
  signatures?: LoadableSignature[]
  /** Optional custom resolver matching Vite's this.resolve */
  resolveImport?: (specifier: string, importer: string) => Promise<string | null> | string | null
}

export interface TransformLoadableResult {
  code: string
  map?: unknown
}

export { transformLoadable }

export function loadableVitePlugin(options: LoadableVitePluginOptions = {}): Plugin {
  let resolvedRoot = process.cwd()
  let resolvedOutDir = 'dist'
  let resolvedManifest: boolean | string = false
  let isSsrBuild = false

  const codeInclude = Array.from(
    new Set([
      '#__LOADABLE__',
      '@loadable-vite/component',
      ...(options.signatures ?? []).map((sig) => sig.from),
    ]),
  )

  return {
    name: 'loadable-vite',
    enforce: 'pre',

    config(userConfig, env) {
      const baseConfig = {
        resolve: { dedupe: ['@loadable-vite/component'] },
      }

      if (env.command !== 'build') return baseConfig
      if (env.isSsrBuild || Boolean(userConfig.build?.ssr)) return baseConfig
      if (options.manifest === false) return baseConfig
      if (options.manifest === undefined && userConfig.build?.manifest) return baseConfig

      return {
        ...baseConfig,
        build: { manifest: options.manifest ?? true },
      }
    },

    configResolved(config) {
      resolvedRoot = config.root
      resolvedOutDir = config.build.outDir
      resolvedManifest = config.build.manifest
      isSsrBuild = Boolean(config.build.ssr)
    },

    transform: {
      filter: {
        id: {
          include: /\.[cm]?[jt]sx?(?:[?#].*)?$/,
          exclude: [/[\\/]node_modules[\\/]/, /^\0/],
        },
        code: {
          include: codeInclude,
        },
      },
      async handler(code, id, transformOptions) {
        if (id.startsWith('\0')) return null

        const cleanId = id.split(/[?#]/)[0] ?? id
        if (/[\\/]node_modules[\\/]/.test(cleanId)) return null
        if (!/\.[cm]?[jt]sx?$/.test(cleanId)) return null

        const env = (this as { environment?: { config?: { consumer?: string } } })
          .environment
        const ssr = Boolean(
          transformOptions?.ssr ??
            (env?.config?.consumer ? env.config.consumer === 'server' : isSsrBuild),
        )

        const result = await transformLoadable(code, {
          id: cleanId,
          root: resolvedRoot,
          ssr,
          signatures: options.signatures,
          resolveImport: async (specifier, importer) => {
            const resolved = await this.resolve(specifier, importer)
            return resolved ? resolved.id : null
          },
        })

        // MagicString's SourceMap is structurally a RawSourceMap; the public
        // TransformLoadableResult intentionally exposes it as `unknown`.
        return result as unknown as {
          code: string
          map: {
            file?: string | null
            mappings: string
            names?: string[]
            sources?: Array<string | null | undefined>
            sourcesContent?: Array<string | null | undefined>
            sourceRoot?: string
            version?: number
          } | null
        } | null
      },
    },

    async writeBundle(outputOptions) {
      if (!options.manifestOutput || isSsrBuild || !resolvedManifest) return

      const outDir =
        outputOptions.dir ??
        (path.isAbsolute(resolvedOutDir)
          ? resolvedOutDir
          : path.resolve(resolvedRoot, resolvedOutDir))
      const manifestRel =
        typeof resolvedManifest === 'string' ? resolvedManifest : '.vite/manifest.json'
      const srcPath = path.resolve(outDir, manifestRel)
      const destPath = path.isAbsolute(options.manifestOutput)
        ? options.manifestOutput
        : path.resolve(resolvedRoot, options.manifestOutput)

      await fs.mkdir(path.dirname(destPath), { recursive: true })
      await fs.copyFile(srcPath, destPath)
    },
  }
}

export default loadableVitePlugin
