import React from 'react'
import { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED } from '@loadable-vite/component'
import type { ChunkExtractor } from './ChunkExtractor.js'

const { Context } = __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED

export interface ChunkExtractorManagerProps {
  extractor: ChunkExtractor
  children?: React.ReactNode
}

export function ChunkExtractorManager({
  extractor,
  children,
}: ChunkExtractorManagerProps): React.ReactElement {
  return React.createElement(Context.Provider, { value: extractor }, children)
}
