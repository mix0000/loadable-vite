import '@testing-library/jest-dom/vitest'
import React, { act } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import loadable, {
  loadableReady,
  __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED,
} from './index.js'

const { Context, getRequiredChunkKey, resetRegistryForTesting } =
  __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED

function injectRequiredChunksScript(chunks: string[], namespace = '') {
  const script = document.createElement('script')
  script.id = getRequiredChunkKey(namespace)
  script.type = 'application/json'
  script.textContent = JSON.stringify(chunks)
  document.body.appendChild(script)
  return script
}

describe('#loadableReady & SSR hydration', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
    try {
      resetRegistryForTesting()
    } catch {
      // Expected in Step 0 before implementation
    }
  })

  afterEach(() => {
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  it('warns and resolves without hanging when a required chunk ID is unregistered', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    injectRequiredChunksScript(['src/DoesNotExist.tsx'])

    await loadableReady()

    expect(warnSpy).toHaveBeenCalled()
  })

  it('warns and resolves when required chunks script is missing', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const done = vi.fn()

    await loadableReady(done)

    expect(warnSpy).toHaveBeenCalled()
    expect(done).toHaveBeenCalledTimes(1)
  })

  it('renders synchronously during SSR and records chunk IDs into extractor context', () => {
    const chunks: string[] = []
    const extractor = { addChunk: (id: string) => chunks.push(id) }
    const ModA = { Named: () => <span>SSR-A</span> }

    const Component = loadable<Record<string, never>, typeof ModA>(
      {
        id: 'src/ModA.tsx',
        chunkName: () => 'src/ModA.tsx',
        resolve: () => 'src/ModA.tsx',
        requireAsync: async () => ModA,
        requireSync: () => ModA,
        isReady: () => true,
      },
      { resolveComponent: m => m.Named },
    )

    const html = renderToString(
      <Context.Provider value={extractor}>
        <Component />
      </Context.Provider>,
    )

    expect(html).toBe('<span>SSR-A</span>')
    expect(chunks).toEqual(['src/ModA.tsx'])
  })

  it('skips SSR rendering and chunk recording when ssr: false', () => {
    const chunks: string[] = []
    const extractor = { addChunk: (id: string) => chunks.push(id) }
    const ModClientOnly = { default: () => <span>ClientOnly</span> }

    const Component = loadable(
      {
        id: 'src/ClientOnly.tsx',
        chunkName: () => 'src/ClientOnly.tsx',
        resolve: () => 'src/ClientOnly.tsx',
        requireAsync: async () => ModClientOnly,
        requireSync: () => ModClientOnly,
        isReady: () => true,
      },
      { ssr: false, fallback: <span>Loading...</span> },
    )

    const html = renderToString(
      <Context.Provider value={extractor}>
        <Component />
      </Context.Provider>,
    )

    expect(html).toBe('<span>Loading...</span>')
    expect(chunks).toEqual([])
  })

  it('preloads required chunks and hydrates with 0 recoverable errors', async () => {
    const Leaf = () => <div data-testid="leaf">Hydrated Leaf</div>
    const leafModule = { Leaf }

    // 1. SSR pass
    const ssrChunks: string[] = []
    const SsrLeaf = loadable<Record<string, never>, typeof leafModule>(
      {
        id: 'src/Leaf.tsx',
        chunkName: () => 'src/Leaf.tsx',
        resolve: () => 'src/Leaf.tsx',
        requireAsync: async () => leafModule,
        requireSync: () => leafModule,
        isReady: () => true,
      },
      { resolveComponent: m => m.Leaf },
    )
    const ssrHtml = renderToString(
      <Context.Provider value={{ addChunk: id => ssrChunks.push(id) }}>
        <SsrLeaf />
      </Context.Provider>,
    )
    expect(ssrChunks).toEqual(['src/Leaf.tsx'])

    // 2. Client setup (fresh registry, browser-transformed descriptor without requireSync)
    resetRegistryForTesting()
    const ClientLeaf = loadable<Record<string, never>, typeof leafModule>(
      {
        id: 'src/Leaf.tsx',
        chunkName: () => 'src/Leaf.tsx',
        resolve: () => 'src/Leaf.tsx',
        requireAsync: async () => leafModule,
      },
      { resolveComponent: m => m.Leaf },
    )

    const container = document.createElement('div')
    container.innerHTML = ssrHtml
    document.body.appendChild(container)
    injectRequiredChunksScript(ssrChunks)

    const done = vi.fn()
    await loadableReady(done)
    expect(done).toHaveBeenCalledTimes(1)

    const recoverableErrors: unknown[] = []
    let root: ReturnType<typeof hydrateRoot> | undefined
    await act(async () => {
      root = hydrateRoot(container, <ClientLeaf />, {
        onRecoverableError: err => recoverableErrors.push(err),
      })
    })

    expect(recoverableErrors).toEqual([])
    expect(container.querySelector('[data-testid="leaf"]')).toHaveTextContent('Hydrated Leaf')

    await act(async () => {
      root?.unmount()
    })
  })

  it('supports namespaced required chunks scripts', async () => {
    const mod = { default: () => <span>Namespaced</span> }
    const Component = loadable({
      id: 'src/Namespaced.tsx',
      chunkName: () => 'src/Namespaced.tsx',
      resolve: () => 'src/Namespaced.tsx',
      requireAsync: async () => mod,
    })

    injectRequiredChunksScript(['src/Namespaced.tsx'], 'myApp')
    await loadableReady(undefined, { namespace: 'myApp' })

    const container = document.createElement('div')
    container.innerHTML = '<span>Namespaced</span>'
    document.body.appendChild(container)

    const recoverableErrors: unknown[] = []
    let root: ReturnType<typeof hydrateRoot> | undefined
    await act(async () => {
      root = hydrateRoot(container, <Component />, {
        onRecoverableError: err => recoverableErrors.push(err),
      })
    })

    expect(recoverableErrors).toEqual([])
    expect(container).toHaveTextContent('Namespaced')

    await act(async () => {
      root?.unmount()
    })
  })

  it('resolves nested lazy components across multiple waves before hydrateRoot (fixed-point loop)', async () => {
    // Simulates: App -> Parent (lazy) -> Child (lazy, only registered once Parent chunk loads)
    const ChildComp = () => <span data-testid="nested-child">Deep Child</span>
    const childMod = { Child: ChildComp }

    // 1. SSR pass: both Parent and Child render synchronously
    const ssrChunks: string[] = []
    const SsrChild = loadable<Record<string, never>, typeof childMod>(
      {
        id: 'src/Child.tsx',
        chunkName: () => 'src/Child.tsx',
        resolve: () => 'src/Child.tsx',
        requireAsync: async () => childMod,
        requireSync: () => childMod,
        isReady: () => true,
      },
      { resolveComponent: m => m.Child },
    )
    const SsrParent = loadable({
      id: 'src/Parent.tsx',
      chunkName: () => 'src/Parent.tsx',
      resolve: () => 'src/Parent.tsx',
      requireAsync: async () => ({
        default: () => (
          <section data-testid="nested-parent">
            <SsrChild />
          </section>
        ),
      }),
      requireSync: () => ({
        default: () => (
          <section data-testid="nested-parent">
            <SsrChild />
          </section>
        ),
      }),
      isReady: () => true,
    })

    const ssrHtml = renderToString(
      <Context.Provider value={{ addChunk: id => ssrChunks.push(id) }}>
        <SsrParent />
      </Context.Provider>,
    )
    expect(ssrChunks).toEqual(['src/Parent.tsx', 'src/Child.tsx'])

    // 2. Client pass: Child is NOT registered until Parent's requireAsync() executes!
    resetRegistryForTesting()
    let ClientChild: ReturnType<typeof loadable<Record<string, never>, typeof childMod>> | null =
      null

    const ClientParent = loadable({
      id: 'src/Parent.tsx',
      chunkName: () => 'src/Parent.tsx',
      resolve: () => 'src/Parent.tsx',
      requireAsync: async () => {
        // Evaluating Parent module dynamically registers Child's loadable()
        ClientChild = loadable<Record<string, never>, typeof childMod>(
          {
            id: 'src/Child.tsx',
            chunkName: () => 'src/Child.tsx',
            resolve: () => 'src/Child.tsx',
            requireAsync: async () => childMod,
          },
          { resolveComponent: m => m.Child },
        )
        const ResolvedChild = ClientChild
        return {
          default: () => (
            <section data-testid="nested-parent">
              <ResolvedChild />
            </section>
          ),
        }
      },
    })

    const container = document.createElement('div')
    container.innerHTML = ssrHtml
    document.body.appendChild(container)
    injectRequiredChunksScript(ssrChunks)

    await loadableReady()

    const recoverableErrors: unknown[] = []
    let root: ReturnType<typeof hydrateRoot> | undefined
    await act(async () => {
      root = hydrateRoot(container, <ClientParent />, {
        onRecoverableError: err => recoverableErrors.push(err),
      })
    })

    expect(recoverableErrors).toEqual([])
    expect(container.querySelector('[data-testid="nested-child"]')).toHaveTextContent('Deep Child')

    await act(async () => {
      root?.unmount()
    })
  })
})
