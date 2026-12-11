import type React from 'react'
import type { ChunkExtractorLike } from '@loadable-vite/component'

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

export class ChunkExtractor implements ChunkExtractorLike {
  public readonly namespace: string
  public readonly manifest: ViteManifest
  public readonly publicPath: string
  public readonly outputPath: string
  public readonly entrypoints: string[]
  public readonly chunks: string[]
  public inputFileSystem: InputFileSystem

  constructor(_options: ChunkExtractorOptions = {}) {
    throw new Error('Not implemented: ChunkExtractor')
  }

  resolvePublicUrl(_filename: string): string {
    throw new Error('Not implemented: resolvePublicUrl')
  }

  addChunk(_chunk: string): void {
    throw new Error('Not implemented: addChunk')
  }

  collectChunks(_app: React.ReactElement): React.ReactElement {
    throw new Error('Not implemented: collectChunks')
  }

  getEntrypointPath(_entrypoint?: string): string {
    throw new Error('Not implemented: getEntrypointPath')
  }

  getMainAssets(_scriptType?: ScriptType | (string & {})): Chunk[] {
    throw new Error('Not implemented: getMainAssets')
  }

  getPreAssets(): Chunk[] {
    throw new Error('Not implemented: getPreAssets')
  }

  getRequiredChunksScriptContent(): string {
    throw new Error('Not implemented: getRequiredChunksScriptContent')
  }

  getRequiredChunksScriptTag(_extraProps?: ExtraProps): string {
    throw new Error('Not implemented: getRequiredChunksScriptTag')
  }

  getRequiredChunksScriptElements(_extraProps?: ExtraProps): React.ReactElement[] {
    throw new Error('Not implemented: getRequiredChunksScriptElements')
  }

  getScriptTags(_extraProps?: ExtraProps): string {
    throw new Error('Not implemented: getScriptTags')
  }

  getScriptElements(_extraProps?: ExtraProps): React.ReactElement[] {
    throw new Error('Not implemented: getScriptElements')
  }

  getStyleTags(_extraProps?: ExtraProps): string {
    throw new Error('Not implemented: getStyleTags')
  }

  getStyleElements(_extraProps?: ExtraProps): React.ReactElement[] {
    throw new Error('Not implemented: getStyleElements')
  }

  getInlineStyleTags(_extraProps?: ExtraProps): Promise<string> {
    throw new Error('Not implemented: getInlineStyleTags')
  }

  getInlineStyleElements(_extraProps?: ExtraProps): Promise<React.ReactElement[]> {
    throw new Error('Not implemented: getInlineStyleElements')
  }

  getCssString(): Promise<string> {
    throw new Error('Not implemented: getCssString')
  }

  getLinkTags(_extraProps?: ExtraProps): string {
    throw new Error('Not implemented: getLinkTags')
  }

  getLinkElements(_extraProps?: ExtraProps): React.ReactElement[] {
    throw new Error('Not implemented: getLinkElements')
  }
}
