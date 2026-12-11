export type ChunkLoader = () => Promise<unknown>

const chunkRegistry = new Map<string, ChunkLoader>()
const syncModuleCache = new Map<string, unknown>()

export function registerChunkLoader(id: string, loader: ChunkLoader): void {
  chunkRegistry.set(id, loader)
}

export function hasChunkLoader(id: string): boolean {
  return chunkRegistry.has(id)
}

export function getChunkLoader(id: string): ChunkLoader | undefined {
  return chunkRegistry.get(id)
}

export function hasSyncModule(id: string): boolean {
  return syncModuleCache.has(id)
}

export function getSyncModule(id: string): unknown {
  return syncModuleCache.get(id)
}

export function setSyncModule(id: string, mod: unknown): void {
  syncModuleCache.set(id, mod)
}

export function resetRegistryForTesting(): void {
  chunkRegistry.clear()
  syncModuleCache.clear()
}
