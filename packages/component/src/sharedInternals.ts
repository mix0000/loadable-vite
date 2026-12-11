import React from 'react'
import { resetRegistryForTesting } from './registry.js'

export interface ChunkExtractorLike {
  addChunk(chunk: string): void
}

export const Context = React.createContext<ChunkExtractorLike | undefined>(undefined)

export const LOADABLE_REQUIRED_CHUNKS_KEY = '__LOADABLE_REQUIRED_CHUNKS__'

export function getRequiredChunkKey(namespace = ''): string {
  return `${namespace}${LOADABLE_REQUIRED_CHUNKS_KEY}`
}

export function invariant(condition: unknown, message: string): asserts condition {
  if (condition) return
  const error = new Error(`loadable: ${message}`)
  error.name = 'Invariant Violation'
  throw error
}

export function warn(message: string): void {
  console.warn(`loadable: ${message}`)
}

export const __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED = Object.freeze({
  Context,
  getRequiredChunkKey,
  invariant,
  resetRegistryForTesting,
})
