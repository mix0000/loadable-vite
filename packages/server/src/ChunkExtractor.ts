import fs from 'node:fs'
import path from 'node:path'
import React from 'react'
import {
  __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED,
  type ChunkExtractorLike,
} from '@loadable-vite/component'
import { ChunkExtractorManager } from './ChunkExtractorManager.js'
import { joinURLPath, readJsonFileSync } from './util.js'

const {
  getRequiredChunkKey,
  invariant: invariantAssertion,
} = __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED

const invariant: typeof invariantAssertion = invariantAssertion

export interface ViteManifestChunk {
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

export type ViteManifest = Record<string, ViteManifestChunk>

interface ManifestIndex {
  entryKeys: string[]
  byName: Map<string, string>
  bySrc: Map<string, string>
}

const manifestIndexCache = new WeakMap<ViteManifest, ManifestIndex>()

function getManifestIndex(manifest: ViteManifest): ManifestIndex {
  let index = manifestIndexCache.get(manifest)

  if (index) {
    return index
  }

  const entryKeys: string[] = []
  const byName = new Map<string, string>()
  const bySrc = new Map<string, string>()

  for (const [key, entry] of Object.entries(manifest)) {
    if (entry.isEntry) {
      entryKeys.push(key)
    }

    if (entry.name !== undefined) {
      const existingKey = byName.get(entry.name)

      if (
        existingKey === undefined ||
        (entry.isEntry === true && !manifest[existingKey]?.isEntry)
      ) {
        byName.set(entry.name, key)
      }
    }

    if (entry.src !== undefined && !bySrc.has(entry.src)) {
      bySrc.set(entry.src, key)
    }
  }

  index = { entryKeys, byName, bySrc }
  manifestIndexCache.set(manifest, index)
  return index
}

export interface InputFileSystem {
  readFileSync(path: string, encoding?: BufferEncoding): string | Buffer
  readFile(
    path: string,
    encoding: BufferEncoding,
    callback: (err: NodeJS.ErrnoException | null, data: string) => void,
  ): void
}

export type ScriptType = 'script' | 'style'

export interface Chunk {
  filename: string
  integrity: string | null
  scriptType: ScriptType
  chunk: string
  url: string
  path: string
  type: 'mainAsset' | 'childAsset'
  linkType: 'preload' | 'modulepreload' | 'prefetch'
}

export type ChunkAsset = Chunk

export type AttrFn = (asset: Chunk | null) => Record<string, string | boolean | undefined>

export type ExtraProps = Record<string, string | boolean | undefined> | AttrFn

export interface ChunkExtractorOptions {
  manifestFile?: string
  manifest?: ViteManifest
  statsFile?: string
  stats?: ViteManifest
  entrypoints?: string | string[]
  namespace?: string
  outputPath?: string
  publicPath?: string
  base?: string
  inputFileSystem?: InputFileSystem
}

const defaultInputFileSystem: InputFileSystem = {
  readFileSync(filePath, encoding) {
    return encoding ? fs.readFileSync(filePath, encoding) : fs.readFileSync(filePath)
  },
  readFile(filePath, encoding, callback) {
    fs.readFile(filePath, encoding, callback)
  },
}

const EXTENSION_SCRIPT_TYPES: Record<string, ScriptType> = {
  '.js': 'script',
  '.mjs': 'script',
  '.css': 'style',
}

const HOT_UPDATE_REGEXP = /\.hot-update\.js$/

function cleanFileName(name: string): string {
  return name.split('?')[0]!
}

function getFileScriptType(fileName: string): ScriptType | null {
  const clean = cleanFileName(fileName)

  if (HOT_UPDATE_REGEXP.test(clean)) {
    return null
  }

  const ext = path.extname(clean).toLowerCase()
  return EXTENSION_SCRIPT_TYPES[ext] ?? null
}

type ResolvedExtraProps = Record<string, string | boolean | undefined>

function extraPropsToString(
  asset: Chunk | null,
  extraProps?: ExtraProps,
  omitKeys?: ReadonlySet<string>,
): string {
  if (!extraProps) {
    return ''
  }

  const props = typeof extraProps === 'function' ? extraProps(asset) : extraProps

  if (!props) {
    return ''
  }

  let result = ''

  for (const [key, value] of Object.entries(props)) {
    if (omitKeys?.has(key.toLowerCase())) {
      continue
    }

    if (value === undefined || value === false) {
      continue
    }

    if (value === true) {
      result += ` ${key}`
    } else {
      result += ` ${key}="${value}"`
    }
  }

  return result
}

function resolveElementExtraProps(
  asset: Chunk | null,
  extraProps?: ExtraProps,
  omitKeys?: ReadonlySet<string>,
): ResolvedExtraProps | undefined {
  if (!extraProps) {
    return undefined
  }

  const props = typeof extraProps === 'function' ? extraProps(asset) : extraProps

  if (!props) {
    return undefined
  }

  const result: ResolvedExtraProps = {}
  let hasKeys = false

  for (const [key, value] of Object.entries(props)) {
    if (omitKeys?.has(key.toLowerCase()) || value === undefined) {
      continue
    }

    result[key] = value
    hasKeys = true
  }

  return hasKeys ? result : undefined
}

const OMIT_TYPE_ATTR = new Set(['type'])

function getSriHtmlAttributes(asset: Chunk): string {
  return asset.integrity ? ` integrity="${asset.integrity}"` : ''
}

function assetToScriptTag(asset: Chunk, extraProps?: ExtraProps): string {
  return `<script type="module" data-chunk="${asset.chunk}" src="${asset.url}"${getSriHtmlAttributes(asset)}${extraPropsToString(asset, extraProps, OMIT_TYPE_ATTR)}></script>`
}

function assetToStyleTag(asset: Chunk, extraProps?: ExtraProps): string {
  return `<link data-chunk="${asset.chunk}" rel="stylesheet" href="${asset.url}"${getSriHtmlAttributes(asset)}${extraPropsToString(asset, extraProps)}>`
}

function assetToLinkTag(asset: Chunk, extraProps?: ExtraProps): string {
  const hint = asset.type === 'childAsset' ? 'data-parent-chunk' : 'data-chunk'

  if (asset.linkType === 'modulepreload') {
    return `<link ${hint}="${asset.chunk}" rel="modulepreload" href="${asset.url}"${getSriHtmlAttributes(asset)}${extraPropsToString(asset, extraProps)}>`
  }

  return `<link ${hint}="${asset.chunk}" rel="${asset.linkType}" as="${asset.scriptType}" href="${asset.url}"${getSriHtmlAttributes(asset)}${extraPropsToString(asset, extraProps)}>`
}

function readAssetFile(asset: Chunk, inputFileSystem: InputFileSystem): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    inputFileSystem.readFile(asset.path, 'utf8', (err, data) => {
      if (err) {
        reject(err)
        return
      }

      resolve(data)
    })
  })
}

function assetToStyleTagInline(
  asset: Chunk,
  extraProps: ExtraProps | undefined,
  inputFileSystem: InputFileSystem,
): Promise<string> {
  return readAssetFile(asset, inputFileSystem).then(
    data =>
      `<style type="text/css" data-chunk="${asset.chunk}"${extraPropsToString(asset, extraProps)}>\n${data}\n</style>`,
  )
}

function assetToScriptElement(asset: Chunk, extraProps?: ExtraProps): React.ReactElement {
  const extra = resolveElementExtraProps(asset, extraProps, OMIT_TYPE_ATTR)

  return React.createElement('script', {
    key: asset.url,
    type: 'module',
    'data-chunk': asset.chunk,
    src: asset.url,
    ...(asset.integrity ? { integrity: asset.integrity } : undefined),
    ...(extra ? (extra as React.ScriptHTMLAttributes<HTMLScriptElement>) : undefined),
  })
}

function assetToStyleElement(asset: Chunk, extraProps?: ExtraProps): React.ReactElement {
  const extra = resolveElementExtraProps(asset, extraProps)

  return React.createElement('link', {
    key: asset.url,
    'data-chunk': asset.chunk,
    rel: 'stylesheet',
    href: asset.url,
    ...(asset.integrity ? { integrity: asset.integrity } : undefined),
    ...(extra ? (extra as React.LinkHTMLAttributes<HTMLLinkElement>) : undefined),
  })
}

function assetToStyleElementInline(
  asset: Chunk,
  extraProps: ExtraProps | undefined,
  inputFileSystem: InputFileSystem,
): Promise<React.ReactElement> {
  return readAssetFile(asset, inputFileSystem).then(data => {
    const extra = resolveElementExtraProps(asset, extraProps)

    return React.createElement('style', {
      key: asset.url,
      type: 'text/css',
      'data-chunk': asset.chunk,
      ...(extra ? (extra as React.StyleHTMLAttributes<HTMLStyleElement>) : undefined),
      dangerouslySetInnerHTML: { __html: data },
    })
  })
}

function assetToLinkElement(asset: Chunk, extraProps?: ExtraProps): React.ReactElement {
  const hint = asset.type === 'childAsset' ? 'data-parent-chunk' : 'data-chunk'
  const extra = resolveElementExtraProps(asset, extraProps)

  const props = {
    key: asset.url,
    [hint]: asset.chunk,
    rel: asset.linkType,
    ...(asset.linkType !== 'modulepreload' ? { as: asset.scriptType } : undefined),
    href: asset.url,
    ...(asset.integrity ? { integrity: asset.integrity } : undefined),
    ...(extra ? (extra as React.LinkHTMLAttributes<HTMLLinkElement>) : undefined),
  }

  return React.createElement(
    'link',
    props as unknown as React.LinkHTMLAttributes<HTMLLinkElement>,
  )
}

export class ChunkExtractor implements ChunkExtractorLike {
  public readonly namespace: string
  public readonly manifest: ViteManifest
  public readonly publicPath: string
  public readonly outputPath: string
  public readonly entrypoints: string[]
  public readonly chunks: string[]
  public inputFileSystem: InputFileSystem

  private readonly chunkSet = new Set<string>()
  private cachedMainAssets: Chunk[] | null = null
  private cachedChunksLength = 0

  constructor(options: ChunkExtractorOptions = {}) {
    this.inputFileSystem = options.inputFileSystem ?? defaultInputFileSystem
    this.namespace = options.namespace ?? ''

    const inlineManifest = options.manifest ?? options.stats
    const manifestFilePath = options.manifestFile ?? options.statsFile

    invariant(
      inlineManifest || manifestFilePath,
      'ChunkExtractor requires manifest, manifestFile, stats, or statsFile',
    )

    this.manifest =
      inlineManifest ??
      readJsonFileSync<ViteManifest>(this.inputFileSystem, manifestFilePath!)

    this.publicPath = options.publicPath ?? options.base ?? '/'

    if (options.outputPath !== undefined) {
      this.outputPath = options.outputPath
    } else if (manifestFilePath) {
      const manifestDir = path.dirname(manifestFilePath)

      this.outputPath =
        path.basename(manifestDir) === '.vite' ? path.dirname(manifestDir) : manifestDir
    } else {
      this.outputPath = ''
    }

    if (options.entrypoints !== undefined) {
      this.entrypoints = Array.isArray(options.entrypoints)
        ? [...options.entrypoints]
        : [options.entrypoints]
    } else {
      this.entrypoints = [...getManifestIndex(this.manifest).entryKeys]
    }

    this.chunks = []
  }

  private resolveManifestKey(chunkId: string): string | undefined {
    if (Object.prototype.hasOwnProperty.call(this.manifest, chunkId)) {
      return chunkId
    }

    const normalized = chunkId.includes('\\') ? chunkId.replace(/\\/g, '/') : chunkId

    if (
      normalized !== chunkId &&
      Object.prototype.hasOwnProperty.call(this.manifest, normalized)
    ) {
      return normalized
    }

    const index = getManifestIndex(this.manifest)
    const byNameKey = index.byName.get(chunkId)

    if (byNameKey !== undefined) {
      return byNameKey
    }

    return (
      index.bySrc.get(chunkId) ??
      (normalized !== chunkId ? index.bySrc.get(normalized) : undefined)
    )
  }

  private collectManifestKeys(rootChunks: string[]): string[] {
    const visited = new Set<string>()
    const ordered: string[] = []

    const visit = (rawKey: string): void => {
      const key = this.resolveManifestKey(rawKey)

      if (!key || visited.has(key)) {
        return
      }

      visited.add(key)
      const entry = this.manifest[key]!

      if (entry.imports) {
        for (const importedChunk of entry.imports) {
          visit(importedChunk)
        }
      }

      ordered.push(key)
    }

    for (const rootChunk of rootChunks) {
      visit(rootChunk)
    }

    return ordered
  }

  private collectChunkAssets(rootChunks: string[]): Chunk[] {
    const orderedKeys = this.collectManifestKeys(rootChunks)
    const assets: Chunk[] = []
    const seenUrls = new Set<string>()

    const pushAsset = (filename: string, chunkKey: string, integrity: string | null): void => {
      const scriptType = getFileScriptType(filename)

      if (!scriptType) {
        return
      }

      const url = this.resolvePublicUrl(filename)

      if (seenUrls.has(url)) {
        return
      }

      seenUrls.add(url)

      assets.push({
        filename,
        integrity,
        scriptType,
        chunk: chunkKey,
        url,
        path: path.join(this.outputPath, cleanFileName(filename)),
        type: 'mainAsset',
        linkType: scriptType === 'script' ? 'modulepreload' : 'preload',
      })
    }

    for (const key of orderedKeys) {
      const entry = this.manifest[key]!

      if (entry.file) {
        pushAsset(entry.file, key, entry.integrity ?? null)
      }

      if (entry.css) {
        for (const cssFile of entry.css) {
          pushAsset(cssFile, key, null)
        }
      }
    }

    return assets
  }

  resolvePublicUrl(filename: string): string {
    return joinURLPath(this.publicPath, filename)
  }

  addChunk(chunk: string): void {
    if (this.chunkSet.has(chunk)) {
      return
    }

    this.chunkSet.add(chunk)
    this.chunks.push(chunk)
    this.cachedMainAssets = null
  }

  collectChunks(app: React.ReactElement): React.ReactElement {
    return React.createElement(ChunkExtractorManager, { extractor: this }, app)
  }

  getEntrypointPath(entrypoint?: string): string {
    const target = entrypoint ?? this.entrypoints[0]

    invariant(target, 'entrypoint not found')

    const key = this.resolveManifestKey(target)
    const entry = key ? this.manifest[key] : undefined

    invariant(entry && entry.file, `asset not found for entrypoint "${target}"`)

    return path.join(this.outputPath, cleanFileName(entry.file))
  }

  private getAllMainAssets(): Chunk[] {
    if (this.cachedMainAssets === null || this.cachedChunksLength !== this.chunks.length) {
      this.cachedMainAssets = this.collectChunkAssets([...this.entrypoints, ...this.chunks])
      this.cachedChunksLength = this.chunks.length
    }

    return this.cachedMainAssets
  }

  getMainAssets(scriptType?: ScriptType | (string & {})): Chunk[] {
    const assets = this.getAllMainAssets()

    if (scriptType) {
      return assets.filter(asset => asset.scriptType === scriptType)
    }

    return [...assets]
  }

  getPreAssets(): Chunk[] {
    const assets = this.getAllMainAssets()

    return [
      ...assets.filter(asset => asset.scriptType === 'style'),
      ...assets.filter(asset => asset.scriptType === 'script'),
    ]
  }

  getRequiredChunksScriptContent(): string {
    return JSON.stringify(this.chunks).replace(/</g, '\\u003c')
  }

  getRequiredChunksScriptTag(extraProps?: ExtraProps): string {
    const id = getRequiredChunkKey(this.namespace)
    const propsStr = extraPropsToString(null, extraProps, OMIT_TYPE_ATTR)

    return `<script id="${id}" type="application/json"${propsStr}>${this.getRequiredChunksScriptContent()}</script>`
  }

  getRequiredChunksScriptElements(extraProps?: ExtraProps): React.ReactElement[] {
    const id = getRequiredChunkKey(this.namespace)
    const extra = resolveElementExtraProps(null, extraProps, OMIT_TYPE_ATTR)

    return [
      React.createElement('script', {
        key: id,
        id,
        type: 'application/json',
        ...(extra ? (extra as React.ScriptHTMLAttributes<HTMLScriptElement>) : undefined),
        dangerouslySetInnerHTML: { __html: this.getRequiredChunksScriptContent() },
      }),
    ]
  }

  getScriptTags(extraProps?: ExtraProps): string {
    const requiredTag = this.getRequiredChunksScriptTag(extraProps)
    const scriptTags = this.getMainAssets('script').map(asset =>
      assetToScriptTag(asset, extraProps),
    )

    return [requiredTag, ...scriptTags].join('\n')
  }

  getScriptElements(extraProps?: ExtraProps): React.ReactElement[] {
    const requiredElements = this.getRequiredChunksScriptElements(extraProps)
    const scriptElements = this.getMainAssets('script').map(asset =>
      assetToScriptElement(asset, extraProps),
    )

    return [...requiredElements, ...scriptElements]
  }

  getStyleTags(extraProps?: ExtraProps): string {
    return this.getMainAssets('style')
      .map(asset => assetToStyleTag(asset, extraProps))
      .join('\n')
  }

  getStyleElements(extraProps?: ExtraProps): React.ReactElement[] {
    return this.getMainAssets('style').map(asset => assetToStyleElement(asset, extraProps))
  }

  async getInlineStyleTags(extraProps?: ExtraProps): Promise<string> {
    const tags = await Promise.all(
      this.getMainAssets('style').map(asset =>
        assetToStyleTagInline(asset, extraProps, this.inputFileSystem),
      ),
    )

    return tags.join('\n')
  }

  async getInlineStyleElements(extraProps?: ExtraProps): Promise<React.ReactElement[]> {
    return Promise.all(
      this.getMainAssets('style').map(asset =>
        assetToStyleElementInline(asset, extraProps, this.inputFileSystem),
      ),
    )
  }

  async getCssString(): Promise<string> {
    const chunks = await Promise.all(
      this.getMainAssets('style').map(asset => readAssetFile(asset, this.inputFileSystem)),
    )

    return chunks.join('\n')
  }

  getLinkTags(extraProps?: ExtraProps): string {
    return this.getPreAssets()
      .map(asset => assetToLinkTag(asset, extraProps))
      .join('\n')
  }

  getLinkElements(extraProps?: ExtraProps): React.ReactElement[] {
    return this.getPreAssets().map(asset => assetToLinkElement(asset, extraProps))
  }
}
