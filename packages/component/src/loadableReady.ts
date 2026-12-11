import {
  getChunkLoader,
  hasChunkLoader,
  hasSyncModule,
  setSyncModule,
} from './registry.js'
import { getRequiredChunkKey, warn } from './sharedInternals.js'

export interface LoadableReadyOptions {
  namespace?: string | undefined
  /** @deprecated Webpack-only option retained for 1:1 API compatibility; ignored in Vite. */
  chunkLoadingGlobal?: string | undefined
}

export async function loadableReady(
  done?: () => any,
  options: LoadableReadyOptions = {},
): Promise<void> {
  const { namespace = '' } = options

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    warn('`loadableReady()` must be called in browser only')
    done?.()
    return
  }

  const id = getRequiredChunkKey(namespace)
  const dataElement = document.getElementById(id)

  if (!dataElement) {
    warn(
      '`loadableReady()` requires state, please use `getScriptTags` or `getScriptElements` server-side',
    )
    done?.()
    return
  }

  const requiredChunks: string[] = JSON.parse(dataElement.textContent || '[]')
  const pending = new Set<string>(requiredChunks)

  while (pending.size > 0) {
    const runnable: string[] = []

    for (const chunkId of pending) {
      if (hasSyncModule(chunkId)) {
        pending.delete(chunkId)
      } else if (hasChunkLoader(chunkId)) {
        runnable.push(chunkId)
      }
    }

    if (runnable.length === 0) {
      warn(
        `\`loadableReady()\` could not find registered loader(s) for chunk(s): ${[...pending].join(', ')}`,
      )
      break
    }

    await Promise.all(
      runnable.map(async chunkId => {
        const loader = getChunkLoader(chunkId)!
        const mod = await loader()
        setSyncModule(chunkId, mod)
        pending.delete(chunkId)
      }),
    )
  }

  done?.()
}
