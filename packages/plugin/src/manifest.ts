import { toManifestKey } from './transform.js'

export interface ManifestEntry {
  file: string
  name?: string
  src?: string
  isEntry?: boolean
  isDynamicEntry?: boolean
  imports?: string[]
  dynamicImports?: string[]
  css?: string[]
  assets?: string[]
  integrity?: string
}

export type ViteManifest = Record<string, ManifestEntry>

export interface BundleChunkLike {
  type: 'chunk'
  fileName: string
  moduleIds?: readonly string[]
  modules?: Record<string, unknown>
  imports?: readonly string[]
  viteMetadata?: {
    importedCss?: ReadonlySet<string>
    importedAssets?: ReadonlySet<string>
  }
}

export interface BundleAssetLike {
  type: 'asset'
  source: string | Uint8Array
}

export type BundleOutputLike = BundleChunkLike | BundleAssetLike

export interface AugmentManifestContext {
  root: string
  getModuleInfo: (id: string) => { dynamicImporters?: readonly string[] } | null | undefined
}

export function getManifestRelativePath(manifest: boolean | string): string {
  return typeof manifest === 'string' ? manifest : '.vite/manifest.json'
}

export function augmentManifestWithDynamicModules(
  manifest: ViteManifest,
  bundle: Record<string, BundleOutputLike>,
  ctx: AugmentManifestContext,
): boolean {
  const entryByFile = new Map<string, { key: string; entry: ManifestEntry }>()

  for (const [key, entry] of Object.entries(manifest)) {
    const existing = entryByFile.get(entry.file)
    if (!existing || (entry.isEntry && !existing.entry.isEntry)) {
      entryByFile.set(entry.file, { key, entry })
    }
  }

  let changed = false

  for (const output of Object.values(bundle)) {
    if (output.type !== 'chunk') continue

    const chunkEntry = entryByFile.get(output.fileName)?.entry
    const moduleIds = output.moduleIds ?? (output.modules ? Object.keys(output.modules) : [])
    if (moduleIds.length === 0) continue

    const rawImports = chunkEntry?.imports
      ? [...chunkEntry.imports]
      : (output.imports ?? [])
          .map((imp) => entryByFile.get(imp)?.key)
          .filter((key): key is string => key !== undefined)

    const css = chunkEntry?.css
      ? [...chunkEntry.css]
      : output.viteMetadata?.importedCss?.size
        ? [...output.viteMetadata.importedCss]
        : []

    const assets = chunkEntry?.assets
      ? [...chunkEntry.assets]
      : output.viteMetadata?.importedAssets?.size
        ? [...output.viteMetadata.importedAssets]
        : []

    for (const moduleId of moduleIds) {
      if (moduleId.startsWith('\0')) continue

      const info = ctx.getModuleInfo(moduleId)
      if (!info?.dynamicImporters?.length) continue

      const manifestKey = toManifestKey(moduleId, moduleId, ctx.root)
      if (Object.prototype.hasOwnProperty.call(manifest, manifestKey)) continue

      const imports = rawImports.filter((imp) => imp !== manifestKey)
      const entry: ManifestEntry = {
        file: chunkEntry?.file ?? output.fileName,
        src: manifestKey,
        isDynamicEntry: true,
      }

      if (imports.length > 0) entry.imports = imports
      if (css.length > 0) entry.css = [...css]
      if (assets.length > 0) entry.assets = [...assets]
      if (chunkEntry?.integrity) entry.integrity = chunkEntry.integrity

      manifest[manifestKey] = entry
      changed = true
    }
  }

  return changed
}
