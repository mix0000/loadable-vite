import type { Plugin } from 'vite'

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
  /** Whether transforming for SSR build (hoists static imports for sync resolution) */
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

export function transformLoadable(
  _code: string,
  _options: TransformLoadableOptions,
): Promise<TransformLoadableResult | null> {
  throw new Error('Not implemented: transformLoadable')
}

export function loadableVitePlugin(_options?: LoadableVitePluginOptions): Plugin {
  throw new Error('Not implemented: loadableVitePlugin')
}

export default loadableVitePlugin
