import React from 'react'
import hoistNonReactStaticsModule from 'hoist-non-react-statics'
import {
  getSyncModule,
  hasSyncModule,
  registerChunkLoader,
  setSyncModule,
} from './registry.js'
import { Context, type ChunkExtractorLike, invariant } from './sharedInternals.js'

const hoistNonReactStatics =
  (hoistNonReactStaticsModule as unknown as { default?: typeof hoistNonReactStaticsModule })
    .default ?? hoistNonReactStaticsModule

type PromiseStatus = 'PENDING' | 'RESOLVED' | 'REJECTED'

interface TrackedPromise<T = unknown> extends Promise<T> {
  status?: PromiseStatus
  value?: T
  reason?: unknown
}

interface NormalizedConstructor<Props = any, Module = any> {
  id?: string
  requireAsync(props: Props): Promise<Module>
  requireSync?(props: Props): Module
  isReady?(props: Props): boolean
  resolve?(props: Props): string | undefined
  chunkName?(props: Props): string | undefined
}

export type LoadableConstructor<Props = any, Module = any> =
  | ((props: Props) => Promise<Module>)
  | NormalizedConstructor<Props, Module>

export interface LoadableOptions<Props = any, Module = any> {
  cacheKey?(props: Props): any
  fallback?: React.ReactNode | undefined
  ssr?: boolean | undefined
  suspense?: boolean | undefined
  resolveComponent?: ((loadedModule: Module, props: Props) => any) | undefined
}

export interface CreateLoadableConfig {
  defaultResolveComponent?: (loadedModule: any, props: any) => any
  render: (args: {
    result: any
    props: any
    fallback: React.ReactNode
    options: any
  }) => React.ReactNode
  onLoad?: (result: any, props: any) => void
}

export type LoadableComponentType<Props = any> = React.ComponentType<Props> & {
  preload(props?: Props): void
  load(props?: Props): Promise<unknown>
}

export interface LoadableFactory {
  <Props = any, Module = any>(
    loadableConstructor: LoadableConstructor<Props, Module>,
    options?: LoadableOptions<Props, Module>,
  ): LoadableComponentType<Props>
  lib: LoadableFactory
}

export interface CreateLoadableResult {
  loadable: LoadableFactory
  lazy: LoadableFactory
}

export function resolveConstructor<Props = any, Module = any>(
  ctor: LoadableConstructor<Props, Module>,
): NormalizedConstructor<Props, Module> {
  if (typeof ctor === 'function') {
    return {
      requireAsync: ctor,
      resolve: () => undefined,
      chunkName: () => undefined,
    }
  }
  return ctor
}

export const identity = <T,>(v: T): T => v

export function defaultResolveComponent(loadedModule: any): any {
  return loadedModule?.__esModule
    ? loadedModule.default
    : (loadedModule?.default ?? loadedModule)
}

export function stripInternalProps(props: any): any {
  if (!props) return {}
  const {
    __chunkExtractor: _chunkExtractor,
    forwardedRef: _forwardedRef,
    ...restProps
  } = props
  return restProps
}

type InnerLoadableProps<Props> = Props & {
  forwardedRef?: React.Ref<unknown> | undefined
  __chunkExtractor?: ChunkExtractorLike | undefined
  fallback?: React.ReactNode | undefined
}

interface InnerLoadableState {
  result: any
  error: unknown
  loading: boolean
  cacheKey: string
}

type ExtractorConsumerProps = {
  children: (extractor: ChunkExtractorLike | undefined) => React.ReactNode
}

function withChunkExtractor<P extends Record<string, any>>(
  Component: React.ComponentType<P & { __chunkExtractor?: ChunkExtractorLike }>,
): React.ComponentType<P> {
  // React's createElement typings do not accept a render-prop function child,
  // so type the Consumer itself rather than the child argument.
  const Consumer = Context.Consumer as unknown as React.ComponentType<ExtractorConsumerProps>
  const LoadableWithChunkExtractor = (props: P) =>
    React.createElement(
      Consumer,
      null,
      // Consumers receive a render-prop as `children`; React's element typings
      // only allow ReactNode children, so cast the render function.
      ((extractor: ChunkExtractorLike | undefined) =>
        React.createElement(Component, {
          ...props,
          __chunkExtractor: extractor,
        })) as unknown as React.ReactNode,
    )
  const innerName = Component.displayName || Component.name || 'Loadable'
  LoadableWithChunkExtractor.displayName = `${innerName}WithChunkExtractor`
  return LoadableWithChunkExtractor
}

export function createLoadable(config: CreateLoadableConfig): CreateLoadableResult {
  function loadable<Props, Module>(
    loadableConstructor: LoadableConstructor<Props, Module>,
    options: LoadableOptions<Props, Module> = {},
  ): LoadableComponentType<Props> {
    const ctor = resolveConstructor(loadableConstructor)

    if (ctor.id !== undefined) {
      registerChunkLoader(ctor.id, () => ctor.requireAsync({} as Props))
    }

    const cache: Record<string, TrackedPromise<Module>> = {}

    function getCacheKey(props: Props): string {
      const cleanProps = stripInternalProps(props) as Props
      if (options.cacheKey) {
        return String(options.cacheKey(cleanProps))
      }
      if (ctor.resolve) {
        return ctor.resolve(cleanProps) ?? 'static'
      }
      return 'static'
    }

    function resolve(loadedModule: Module, props: any, Loadable: any): any {
      const Component = options.resolveComponent
        ? options.resolveComponent(loadedModule, props)
        : (config.defaultResolveComponent ?? identity)(loadedModule, props)

      if (Component && (typeof Component === 'function' || typeof Component === 'object')) {
        hoistNonReactStatics(Loadable as any, Component as any, {
          preload: true,
          load: true,
        })
      }

      return Component
    }

    function cachedLoad(props: Props): TrackedPromise<Module> {
      const cleanProps = stripInternalProps(props) as Props
      const cacheKey = getCacheKey(cleanProps)
      let promise = cache[cacheKey]

      if (!promise || promise.status === 'REJECTED') {
        const rawPromise = ctor.requireAsync(cleanProps)
        const tracked = rawPromise as TrackedPromise<Module>
        tracked.status = 'PENDING'
        cache[cacheKey] = tracked
        promise = tracked

        tracked.then(
          value => {
            tracked.status = 'RESOLVED'
            tracked.value = value
            if (ctor.id !== undefined) {
              setSyncModule(ctor.id, value)
            }
          },
          error => {
            tracked.status = 'REJECTED'
            tracked.reason = error
          },
        )
      }

      return promise
    }

    function canLoadSync(props: Props): boolean {
      const chunkId = ctor.id ?? ctor.chunkName?.(props)
      return Boolean(
        (ctor.isReady && ctor.isReady(props)) ||
          (chunkId !== undefined && hasSyncModule(chunkId)),
      )
    }

    function requireModuleSync(props: Props): Module {
      if (ctor.requireSync) {
        return ctor.requireSync(props)
      }
      const chunkId = ctor.id ?? ctor.chunkName?.(props)
      if (chunkId !== undefined && hasSyncModule(chunkId)) {
        return getSyncModule(chunkId) as Module
      }
      throw new Error(
        `loadable: module "${chunkId ?? 'unknown'}" is not available synchronously`,
      )
    }

    class InnerLoadable extends React.Component<
      InnerLoadableProps<Props>,
      InnerLoadableState
    > {
      private mounted = false
      private suspenseResult: any = null

      static getDerivedStateFromProps(
        props: InnerLoadableProps<Props>,
        state: InnerLoadableState,
      ): Partial<InnerLoadableState> | null {
        const cleanProps = stripInternalProps(props) as Props
        const nextCacheKey = getCacheKey(cleanProps)
        if (state.cacheKey !== nextCacheKey) {
          return {
            ...state,
            cacheKey: nextCacheKey,
            loading: true,
            error: null,
          }
        }
        return null
      }

      constructor(props: InnerLoadableProps<Props>) {
        super(props)
        const cleanProps = stripInternalProps(props) as Props
        this.state = {
          result: null,
          error: null,
          loading: true,
          cacheKey: getCacheKey(cleanProps),
        }

        if (props.__chunkExtractor) {
          if (options.ssr === false) {
            return
          }

          const chunkId = ctor.id ?? ctor.chunkName?.(cleanProps)
          invariant(
            Boolean(ctor.requireSync) ||
              (chunkId !== undefined && hasSyncModule(chunkId)),
            'SSR requires `@loadable-vite/plugin`, please install it',
          )

          this.loadSync()

          if (chunkId !== undefined) {
            props.__chunkExtractor.addChunk(chunkId)
          }
          return
        }

        if (options.ssr !== false && canLoadSync(cleanProps)) {
          this.loadSync()
        }
      }

      componentDidMount(): void {
        this.mounted = true

        if (options.suspense) {
          const cachedPromise = cache[this.state.cacheKey]
          if (cachedPromise && cachedPromise.status === 'REJECTED') {
            const reason = cachedPromise.reason
            delete cache[this.state.cacheKey]
            this.safeSetState({ error: reason, loading: false })
            return
          }
          if (this.suspenseResult !== null && config.onLoad) {
            config.onLoad(this.suspenseResult, this.props)
          }
          return
        }

        if (!this.state.loading && this.state.result !== null) {
          this.triggerOnLoad()
          return
        }

        const cachedPromise = cache[this.state.cacheKey]
        if (cachedPromise && cachedPromise.status === 'REJECTED') {
          delete cache[this.state.cacheKey]
        }

        if (this.state.loading) {
          this.loadAsync()
        }
      }

      componentDidUpdate(
        _prevProps: InnerLoadableProps<Props>,
        prevState: InnerLoadableState,
      ): void {
        if (prevState.cacheKey !== this.state.cacheKey) {
          if (options.suspense) {
            if (this.suspenseResult !== null && config.onLoad) {
              config.onLoad(this.suspenseResult, this.props)
            }
          } else {
            this.loadAsync()
          }
        }
      }

      componentWillUnmount(): void {
        this.mounted = false
      }

      private safeSetState(
        nextState: Partial<InnerLoadableState>,
        callback?: () => void,
      ): void {
        if (this.mounted) {
          this.setState(nextState as InnerLoadableState, callback)
        }
      }

      private triggerOnLoad(): void {
        if (config.onLoad) {
          config.onLoad(this.state.result, this.props)
        }
      }

      private loadSync(): void {
        if (!this.state.loading) return

        const cleanProps = stripInternalProps(this.props) as Props
        try {
          const loadedModule = requireModuleSync(cleanProps)
          const result = resolve(loadedModule, this.props, Loadable)
          const state = this.state as unknown as InnerLoadableState
          state.result = result
          state.loading = false
        } catch (error) {
          const state = this.state as unknown as InnerLoadableState
          state.error = error
          state.loading = false
        }
      }

      private loadAsync(): TrackedPromise<Module> {
        const requestKey = this.state.cacheKey
        const cleanProps = stripInternalProps(this.props) as Props
        const promise = cachedLoad(cleanProps)

        promise
          .then(loadedModule => {
            if (this.state.cacheKey !== requestKey) return
            const result = resolve(loadedModule, this.props, Loadable)
            this.safeSetState({ result, loading: false, error: null }, () => {
              this.triggerOnLoad()
            })
          })
          .catch(error => {
            if (this.state.cacheKey !== requestKey) return
            this.safeSetState({ error, loading: false })
          })

        return promise
      }

      render(): React.ReactNode {
        const {
          forwardedRef,
          fallback: propFallback,
          __chunkExtractor: _chunkExtractor,
          ...restProps
        } = this.props

        const fallback = propFallback !== undefined ? propFallback : (options.fallback ?? null)
        const props =
          forwardedRef !== null && forwardedRef !== undefined
            ? { ...restProps, ref: forwardedRef }
            : restProps

        if (this.state.error) {
          throw this.state.error
        }

        if (options.suspense) {
          const cleanProps = stripInternalProps(this.props) as Props
          const cacheKey = this.state.cacheKey
          let cachedPromise = cache[cacheKey]

          if (!cachedPromise) {
            cachedPromise = cachedLoad(cleanProps)
          }

          if (cachedPromise.status === 'PENDING') {
            throw cachedPromise
          }

          if (cachedPromise.status === 'REJECTED') {
            return fallback
          }

          if (cachedPromise.status === 'RESOLVED') {
            const result = resolve(cachedPromise.value as Module, this.props, Loadable)
            this.suspenseResult = result
            return config.render({ fallback, result, options, props })
          }

          throw cachedPromise
        }

        if (this.state.loading) {
          return fallback
        }

        return config.render({
          fallback,
          result: this.state.result,
          options,
          props,
        })
      }
    }

    const EnhancedInnerLoadable = withChunkExtractor<any>(InnerLoadable)

    const Loadable = React.forwardRef<unknown, InnerLoadableProps<Props>>((props, ref) =>
      React.createElement(EnhancedInnerLoadable, {
        ...props,
        forwardedRef: ref,
      }),
    )

    Loadable.displayName = 'Loadable'

    const LoadableWithStatics = Loadable as unknown as LoadableComponentType<Props>

    LoadableWithStatics.load = (props: Props = {} as Props) => cachedLoad(props)

    LoadableWithStatics.preload = (props: Props = {} as Props) => {
      LoadableWithStatics.load(props)
    }

    return LoadableWithStatics
  }

  function lazy<Props, Module>(
    loadableConstructor: LoadableConstructor<Props, Module>,
    options: LoadableOptions<Props, Module> = {},
  ): LoadableComponentType<Props> {
    return loadable(loadableConstructor, { ...options, suspense: true })
  }

  return {
    loadable: loadable as unknown as LoadableFactory,
    lazy: lazy as unknown as LoadableFactory,
  }
}
