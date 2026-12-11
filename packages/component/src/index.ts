import type * as React from 'react'

export {
  __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED,
  type ChunkExtractorLike,
} from './sharedInternals.js'

export interface DefaultImportedComponent<Props> {
  default: React.ComponentType<Props>
}

export type DefaultComponent<Props> =
  | React.ComponentType<Props>
  | DefaultImportedComponent<Props>

export type ComponentResolver<Props, Module = DefaultComponent<Props>> = (
  module: Module,
  props: Props,
) => React.ComponentType<Props>

export interface LoadableDescriptor<Props = any, Module = unknown> {
  id?: string
  requireAsync(props: Props): Promise<Module>
  requireSync?(props: Props): Module
  isReady?(props: Props): boolean
  resolve?(props: Props): string | undefined
  chunkName?(props: Props): string | undefined
}

export type LoadableLoader<Props = any, Module = unknown> =
  | ((props: Props) => Promise<Module>)
  | LoadableDescriptor<Props, Module>

export interface OptionsWithoutResolver<Props> {
  cacheKey?(props: Props): any
  fallback?: React.ReactNode | undefined
  ssr?: boolean | undefined
}

export interface Options<Props, Module = DefaultComponent<Props>>
  extends OptionsWithoutResolver<Props> {
  resolveComponent?: ComponentResolver<Props, Module> | undefined
}

export interface OptionsWithResolver<Props, Module = DefaultComponent<Props>>
  extends OptionsWithoutResolver<Props> {
  resolveComponent: ComponentResolver<Props, Module>
}

export interface LoadableReadyOptions {
  namespace?: string | undefined
  /** @deprecated Webpack-only option retained for 1:1 API compatibility; ignored in Vite. */
  chunkLoadingGlobal?: string | undefined
}

export interface LoadableComponentMethods<Props> {
  preload(props?: Props): void
  load(props?: Props): Promise<unknown>
}

export interface ExtraComponentProps {
  fallback?: React.ReactNode | undefined
}

export type LoadableComponent<Props> = React.ComponentType<Props & ExtraComponentProps> &
  LoadableComponentMethods<Props>

export interface ExtraClassComponentProps<Component extends React.ComponentClass<any>>
  extends ExtraComponentProps,
    React.RefAttributes<InstanceType<Component>> {}

export type LoadableClassComponent<Component extends React.ComponentClass<any>> =
  React.ComponentType<React.ComponentProps<Component> & ExtraClassComponentProps<Component>> &
    LoadableComponentMethods<React.ComponentProps<Component>>

export type LoadableLibrary<Module, Props = Record<string, unknown>> = React.ComponentType<
  Props & {
    fallback?: React.ReactNode | undefined
    children?: ((module: Module) => React.ReactNode) | undefined
    ref?: React.Ref<Module> | undefined
  }
> &
  LoadableComponentMethods<Props>

export interface LoadableFn {
  <Props, Module = DefaultComponent<Props>>(
    loadFn: LoadableLoader<Props, Module>,
    options: OptionsWithResolver<Props, Module>,
  ): LoadableComponent<Props>
  <Props = Record<string, unknown>>(
    loadFn: LoadableLoader<Props, DefaultComponent<Props>>,
    options?: OptionsWithoutResolver<Props>,
  ): LoadableComponent<Props>
  <Component extends React.ComponentClass<any>>(
    loadFn: LoadableLoader<
      React.ComponentProps<Component>,
      Component | { default: Component }
    >,
    options?: Options<React.ComponentProps<Component>, Component>,
  ): LoadableClassComponent<Component>
  lib: <Module, Props = Record<string, unknown>>(
    loadFn: LoadableLoader<Props, Module>,
    options?: OptionsWithoutResolver<Props>,
  ) => LoadableLibrary<Module, Props>
}

export interface LazyFn {
  <Props, Module = DefaultComponent<Props>>(
    loadFn: LoadableLoader<Props, Module>,
    options: OptionsWithResolver<Props, Module>,
  ): LoadableComponent<Props>
  <Props = Record<string, unknown>>(
    loadFn: LoadableLoader<Props, DefaultComponent<Props>>,
    options?: OptionsWithoutResolver<Props>,
  ): LoadableComponent<Props>
  lib: <Module, Props = Record<string, unknown>>(
    loadFn: LoadableLoader<Props, Module>,
    options?: OptionsWithoutResolver<Props>,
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
}) as unknown as LazyFn

lazyImpl.lib = () => {
  throw new Error('Not implemented: lazy.lib')
}

export const loadable: LoadableFn = loadableImpl
export const lazy: LazyFn = lazyImpl

export function loadableReady(
  _done?: () => any,
  _options?: LoadableReadyOptions,
): Promise<void> {
  throw new Error('Not implemented: loadableReady')
}

export default loadable
