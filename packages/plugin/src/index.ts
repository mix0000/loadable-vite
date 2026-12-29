import fs from 'node:fs/promises'
import path from 'node:path'
import type { Plugin } from 'vite'
import {
  augmentManifestWithDynamicModules,
  getManifestRelativePath,
  type ViteManifest,
} from './manifest.js'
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

        const ssr = Boolean(
          transformOptions?.ssr ??
            (this.environment ? this.environment.config.consumer === 'server' : isSsrBuild),
        )
        const root = this.environment?.config.root ?? resolvedRoot

        const result = await transformLoadable(code, {
          id: cleanId,
          root,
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

    generateBundle: {
      order: 'post',
      handler(_outputOptions, bundle) {
        const ssr = this.environment
          ? this.environment.config.consumer === 'server'
          : isSsrBuild
        if (ssr) return

        const buildEnv = this.environment?.mode === 'build' ? this.environment : undefined
        const manifestConfig = this.environment?.config.build.manifest ?? resolvedManifest
        const manifestAssetCandidate = manifestConfig
          ? bundle[getManifestRelativePath(manifestConfig)]
          : undefined
        const manifestAsset =
          manifestAssetCandidate?.type === 'asset' ? manifestAssetCandidate : undefined

        let manifest: ViteManifest | undefined
        if (manifestAsset) {
          const rawSource =
            typeof manifestAsset.source === 'string'
              ? manifestAsset.source
              : Buffer.from(manifestAsset.source).toString('utf8')
          manifest = JSON.parse(rawSource) as ViteManifest
        } else {
          manifest = buildEnv?.manifest
        }
        if (!manifest) return

        const root = this.environment?.config.root ?? resolvedRoot
        const changed = augmentManifestWithDynamicModules(manifest, bundle, {
          root,
          getModuleInfo: (id) => this.getModuleInfo?.(id),
        })

        if (!changed) return

        if (manifestAsset) {
          manifestAsset.source = JSON.stringify(manifest, null, 2)
        }
        if (buildEnv) {
          buildEnv.manifest = manifest
        }
      },
    },

    async writeBundle(outputOptions) {
      const ssr = this.environment
        ? this.environment.config.consumer === 'server'
        : isSsrBuild
      const manifestConfig = this.environment?.config.build.manifest ?? resolvedManifest
      if (!options.manifestOutput || ssr || !manifestConfig) return

      const root = this.environment?.config.root ?? resolvedRoot
      const envOutDir = this.environment?.config.build.outDir ?? resolvedOutDir
      const outDir =
        outputOptions.dir ??
        (path.isAbsolute(envOutDir) ? envOutDir : path.resolve(root, envOutDir))
      const manifestRel = getManifestRelativePath(manifestConfig)
      const srcPath = path.resolve(outDir, manifestRel)
      const destPath = path.isAbsolute(options.manifestOutput)
        ? options.manifestOutput
        : path.resolve(root, options.manifestOutput)

      await fs.mkdir(path.dirname(destPath), { recursive: true })
      await fs.copyFile(srcPath, destPath)
    },
  }
}

export default loadableVitePlugin
