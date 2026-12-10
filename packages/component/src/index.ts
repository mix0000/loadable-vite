import type React from 'react'

export {
  __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED,
  type ChunkExtractorLike,
} from './sharedInternals.js'

export interface LoadableDescriptor<Props = Record<string, unknown>, Module = unknown> {
  id?: string
  requireAsync(props: Props): Promise<Module>
  requireSync?(props: Props): Module
  isReady?(props: Props): boolean
  resolve?(props: Props): string | undefined
  chunkName?(props: Props): string | undefined
}

export type LoadableLoader<Props = Record<string, unknown>, Module = unknown> =
  | ((props: Props) => Promise<Module>)
  | LoadableDescriptor<Props, Module>

export interface LoadableOptions<Props = Record<string, unknown>, Module = unknown, Resolved = React.ComponentType<Props>> {
  fallback?: React.ReactNode
  ssr?: boolean
  suspense?: boolean
  cacheKey?: (props: Props) => string
  resolveComponent?: (loadedModule: Module, props: Props) => Resolved
}

export interface LoadableComponentProps {
  fallback?: React.ReactNode
}

export type LoadableComponent<Props> = React.ForwardRefExoticComponent<
  React.PropsWithoutRef<Props & LoadableComponentProps> & React.RefAttributes<unknown>
> & {
  preload(props?: Props): void
  load(props?: Props): Promise<unknown>
}

export type LoadableLibraryProps<Module> = LoadableComponentProps & {
  children?: (loadedModule: Module) => React.ReactNode
}

export type LoadableLibrary<Module, Props = Record<string, unknown>> = React.ForwardRefExoticComponent<
  React.PropsWithoutRef<Props & LoadableLibraryProps<Module>> & React.RefAttributes<Module>
> & {
  preload(props?: Props): void
  load(props?: Props): Promise<Module>
}

export interface LoadableReadyOptions {
  namespace?: string
}

export interface LoadableFn {
  <Props = Record<string, unknown>, Module = { default: React.ComponentType<Props> }>(
    loader: LoadableLoader<Props, Module>,
    options?: LoadableOptions<Props, Module, React.ComponentType<Props>>,
  ): LoadableComponent<Props>
  lib: <Module = Record<string, unknown>, Props = Record<string, unknown>>(
    loader: LoadableLoader<Props, Module>,
    options?: LoadableOptions<Props, Module, Module>,
  ) => LoadableLibrary<Module, Props>
}

const loadableImpl = (() => {
  throw new Error('Not implemented: loadable')
}) as unknown as LoadableFn

loadableImpl.lib = () => {
  throw new Error('Not implemented: loadable.lib')
}

const lazyImpl = (() => {
  throw new Error('Not implemented: lazy')
}) as unknown as LoadableFn

lazyImpl.lib = () => {
  throw new Error('Not implemented: lazy.lib')
}

export const loadable: LoadableFn = loadableImpl
export const lazy: LoadableFn = lazyImpl

export function loadableReady(
  _done?: () => void,
  _options?: LoadableReadyOptions,
): Promise<void> {
  throw new Error('Not implemented: loadableReady')
}

export default loadable
