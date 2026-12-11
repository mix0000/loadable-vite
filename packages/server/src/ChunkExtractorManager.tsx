import type React from 'react'
import type { ChunkExtractor } from './ChunkExtractor.js'

export interface ChunkExtractorManagerProps {
  extractor: ChunkExtractor
  children?: React.ReactNode
}

export function ChunkExtractorManager(_props: ChunkExtractorManagerProps): React.ReactElement {
  throw new Error('Not implemented: ChunkExtractorManager')
}
