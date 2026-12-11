import '@testing-library/jest-dom/vitest'
import React from 'react'
import { render, cleanup, waitFor } from '@testing-library/react'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import loadable, { lazy } from './index.js'

afterEach(cleanup)

const unresolvableLoad = vi.fn(() => new Promise<never>(() => {}))

const resolvedToDefault = <T,>(value: T) =>
  vi.fn<(...args: any[]) => Promise<{ default: T }>>().mockResolvedValue({ default: value })

function mockDelayedResolvedValueOnce<T>(
  fn: ReturnType<typeof vi.fn<(...args: any[]) => Promise<T>>>,
  resolvedValue: T,
  delayMs = 50,
) {
  return fn.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        setTimeout(() => resolve(resolvedValue), delayMs)
      }),
  )
}

class Catch extends React.Component<{ children?: React.ReactNode }, { error: boolean }> {
  state = { error: false }

  static getDerivedStateFromError() {
    return { error: true }
  }

  render() {
    return this.state.error ? 'error' : this.props.children
  }
}

class ErrorBoundary extends React.Component<
  { children?: React.ReactNode; fallback?: React.ReactNode; retries?: number },
  { error: boolean; retries: number }
> {
  constructor(props: { children?: React.ReactNode; fallback?: React.ReactNode; retries?: number }) {
    super(props)

    this.state = {
      error: false,
      retries: props.retries || 0,
    }
  }

  componentDidCatch() {
    this.setState(prevState => ({
      error: true,
      retries: prevState.retries - 1,
    }))
  }

  render() {
    const { children, fallback } = this.props
    const { error, retries } = this.state

    if (error) {
      return (retries >= 0 && children) || fallback || null
    }

    return children || null
  }
}

describe('#loadable', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('renders nothing without a fallback', () => {
    const Component = loadable(unresolvableLoad)
    const { container } = render(<Component />)
    expect(container).toBeEmptyDOMElement()
  })

  it('uses option fallback if specified', () => {
    const Component = loadable(unresolvableLoad, { fallback: 'progress' })
    const { container } = render(<Component />)
    expect(container).toHaveTextContent('progress')
  })

  it('uses props fallback if specified', () => {
    const Component = loadable(unresolvableLoad)
    const { container } = render(<Component fallback="progress" />)
    expect(container).toHaveTextContent('progress')
  })

  it('should use props fallback instead of option fallback if specified', () => {
    const Component = loadable(unresolvableLoad, { fallback: 'opt fallback' })
    const { container } = render(<Component fallback="prop fallback" />)
    expect(container).toHaveTextContent('prop fallback')
  })

  it('mounts component when loaded', async () => {
    const load = resolvedToDefault(() => 'loaded')
    const Component = loadable(load)
    const { container } = render(<Component />)
    expect(container).toBeEmptyDOMElement()
    await waitFor(() => expect(container).toHaveTextContent('loaded'))
  })

  it('supports preload', async () => {
    const load = resolvedToDefault(() => 'loaded')
    const Component = loadable<{ foo?: string }>(load)
    expect(load).not.toHaveBeenCalled()
    Component.preload({ foo: 'bar' })
    expect(load).toHaveBeenCalledWith({ foo: 'bar' })
    expect(load).toHaveBeenCalledTimes(1)
    const { container } = render(<Component />)
    expect(container).toBeEmptyDOMElement()
    await waitFor(() => expect(container).toHaveTextContent('loaded'))
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('supports default export', async () => {
    const load = resolvedToDefault(() => 'loaded')
    const Component = loadable(load)
    const { container } = render(<Component />)
    await waitFor(() => expect(container).toHaveTextContent('loaded'))
  })

  it('supports non-default export via resolveComponent (with inferred props)', async () => {
    const importedModule = { exported: ({ someProp }: { someProp: string }) => `loaded:${someProp}` }
    const load = vi.fn().mockResolvedValue(importedModule)
    const resolveComponent = vi.fn(({ exported: component }: typeof importedModule) => component)
    const Component = loadable(load, {
      resolveComponent,
    })
    const { container } = render(<Component someProp="123" />)

    await waitFor(() => expect(container).toHaveTextContent('loaded:123'))
    expect(resolveComponent).toHaveBeenCalledWith(
      importedModule,
      expect.objectContaining({
        someProp: '123',
      }),
    )
  })

  it('forwards props', async () => {
    const load = resolvedToDefault(({ name }: { name: string }) => name)
    const Component = loadable<{ name: string }>(load)
    const { container } = render(<Component name="James Bond" />)
    await waitFor(() => expect(container).toHaveTextContent('James Bond'))
  })

  it('should update component if props change', async () => {
    const load = resolvedToDefault(({ value }: { value: string }) => value)
    const Component = loadable<{ value: string }>(load)
    const { container, rerender } = render(<Component value="first" />)
    await waitFor(() => expect(container).toHaveTextContent('first'))
    rerender(<Component value="second" />)
    await waitFor(() => expect(container).toHaveTextContent('second'))
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('calls load func if cacheKey change', async () => {
    const load = resolvedToDefault(({ value }: { value: string }) => value)
    const Component = loadable<{ value: string }>(load, { cacheKey: ({ value }) => value })
    const { container, rerender } = render(<Component value="first" />)
    await waitFor(() => expect(container).toHaveTextContent('first'))
    expect(load).toHaveBeenCalledTimes(1)
    rerender(<Component value="second" />)
    await waitFor(() => expect(container).toHaveTextContent('second'))
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('calls load func if resolve change', async () => {
    const load = resolvedToDefault(({ value }: { value: string }) => value)
    const Component = loadable<{ value: string }>({
      requireAsync: load,
      resolve: ({ value }) => value,
    })
    const { container, rerender } = render(<Component value="first" />)
    await waitFor(() => expect(container).toHaveTextContent('first'))
    expect(load).toHaveBeenCalledTimes(1)
    rerender(<Component value="second" />)
    await waitFor(() => expect(container).toHaveTextContent('second'))
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('does not call previous component if cacheKey change', async () => {
    const A = vi.fn(({ id }: { name: string; id: number }) => `A-${id}`)
    const B = vi.fn(({ id }: { name: string; id: number }) => `B-${id}`)
    const components: Record<string, React.ComponentType<{ name: string; id: number }>> = { A, B }
    const load = vi.fn(async ({ name }: { name: string; id: number }) => {
      const Comp = components[name]
      return { default: Comp }
    })
    const Component = loadable<{ name: string; id: number }>(load, {
      cacheKey: ({ name }) => name,
    })
    const { container, rerender } = render(<Component name="A" id={0} />)
    await waitFor(() => expect(container).toHaveTextContent('A-0'))
    expect(load).toHaveBeenCalledTimes(1)
    expect(load).toHaveBeenCalledWith({ name: 'A', id: 0 })
    expect(A).toHaveBeenCalledTimes(1)
    expect(A.mock.calls[0]?.[0]).toEqual({ name: 'A', id: 0 })

    rerender(<Component name="A" id={1} />)
    await waitFor(() => expect(container).toHaveTextContent('A-1'))
    expect(A).toHaveBeenCalledTimes(2)
    expect(A.mock.calls[1]?.[0]).toEqual({ name: 'A', id: 1 })

    rerender(<Component name="B" id={2} />)
    await waitFor(() => expect(container).toHaveTextContent('B-2'))
    expect(load).toHaveBeenCalledTimes(2)
    expect(load).toHaveBeenCalledWith({ name: 'B', id: 2 })
    expect(B).toHaveBeenCalledTimes(1)
    expect(B.mock.calls[0]?.[0]).toEqual({ name: 'B', id: 2 })

    // A should not have been rendered with "id: 2"
    expect(A).toHaveBeenCalledTimes(2)
  })

  it('forwards ref', async () => {
    const Forwarded = React.forwardRef<HTMLDivElement, Record<string, unknown>>((props, fref) => (
      <div {...props} ref={fref} />
    ))
    const load = resolvedToDefault(Forwarded)
    const Component = loadable(load)
    const ref = React.createRef<HTMLDivElement>()
    render(<Component ref={ref} />)
    await waitFor(() => expect(ref.current?.tagName).toBe('DIV'))
  })

  it('hoists non-react statics onto the Loadable wrapper', async () => {
    const Target = () => 'static'
    ;(Target as unknown as { customStatic: string }).customStatic = 'hello'
    const load = resolvedToDefault(Target)
    const Component = loadable(load)
    const { container } = render(<Component />)
    await waitFor(() => expect(container).toHaveTextContent('static'))
    expect((Component as unknown as { customStatic?: string }).customStatic).toBe('hello')
  })

  it('throws when an error occurs', async () => {
    const load = vi.fn().mockRejectedValue(new Error('boom'))
    const Component = loadable(load)
    const { container } = render(
      <Catch>
        <Component />
      </Catch>,
    )
    expect(container).toBeEmptyDOMElement()
    await waitFor(() => expect(container).toHaveTextContent('error'))
  })

  it('supports retry from Error Boundary', async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(new Error('Error Boundary'))
      .mockResolvedValueOnce({ default: () => 'loaded' })

    const Component = loadable(load)
    const { container } = render(
      <ErrorBoundary fallback="error" retries={1}>
        <Component />
      </ErrorBoundary>,
    )
    expect(container).toBeEmptyDOMElement()

    await waitFor(() => expect(container).toHaveTextContent('loaded'))
  })

  it('routes synchronous resolveComponent errors to Error Boundary', async () => {
    const load = vi.fn().mockResolvedValue({ exported: () => 'ok' })
    const Component = loadable(load, {
      resolveComponent: () => {
        throw new Error('resolve boom')
      },
    })
    const { container } = render(
      <Catch>
        <Component />
      </Catch>,
    )

    await waitFor(() => expect(container).toHaveTextContent('error'))
  })

  it('ignores stale async resolution when cacheKey changes before previous load settles', async () => {
    const createDeferred = <T,>() => {
      let resolve!: (value: T) => void
      const promise = new Promise<T>(res => {
        resolve = res
      })
      return { promise, resolve }
    }
    const deferredA = createDeferred<{ default: () => string }>()
    const deferredB = createDeferred<{ default: () => string }>()
    const load = vi.fn(({ name }: { name: string }) =>
      name === 'A' ? deferredA.promise : deferredB.promise,
    )
    const Component = loadable<{ name: string }>(load, {
      cacheKey: ({ name }) => name,
    })

    const { container, rerender } = render(<Component name="A" />)
    rerender(<Component name="B" />)

    deferredB.resolve({ default: () => 'B' })
    await waitFor(() => expect(container).toHaveTextContent('B'))

    deferredA.resolve({ default: () => 'A' })
    await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 10))

    expect(container).toHaveTextContent('B')
  })
})

describe('#lazy', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('supports Suspense', async () => {
    const load = resolvedToDefault(() => 'loaded')
    const Component = lazy(load)
    const { container } = render(
      <React.Suspense fallback="progress">
        <Component />
      </React.Suspense>,
    )
    expect(container).toHaveTextContent('progress')
    await waitFor(() => expect(container).not.toHaveTextContent('progress'))
    expect(container).toHaveTextContent('loaded')
  })

  it('should only render both components when both resolve', async () => {
    const load = vi
      .fn<(...args: any[]) => Promise<{ default: React.ComponentType<{ text: string }> }>>()
      .mockResolvedValueOnce({ default: ({ text }) => <>{text}</> })

    mockDelayedResolvedValueOnce(load, { default: ({ text }) => <>{text}</> })

    const Component = lazy<{ text: string }>(load)

    const { container } = render(
      <React.Suspense fallback="progress">
        <>
          <Component text="A" />
          <Component text="B" />
        </>
      </React.Suspense>,
    )
    expect(container).toHaveTextContent('progress')
    await waitFor(() => expect(container).not.toHaveTextContent('progress'))
    expect(container.textContent).toBe('AB')
  })

  it('should render multiple elements of the same async component under contextual Suspense', async () => {
    const load = resolvedToDefault(({ text }: { text: string }) => <>{text}</>)
    const Component = lazy<{ text: string }>(load)
    const { container } = render(
      <>
        <React.Suspense fallback="progressA">
          <Component text="A" />
        </React.Suspense>
        <React.Suspense fallback=" progressB">
          <Component text="B" />
        </React.Suspense>
      </>,
    )
    expect(container).toHaveTextContent('progressA progressB')

    await waitFor(() => expect(container).not.toHaveTextContent('progress'))
    expect(container).toHaveTextContent('AB')
  })

  it("shouldn't trigger nested Suspense for same lazy component", async () => {
    const load = resolvedToDefault(({ text }: { text: string }) => <>{text}</>)
    const Component = lazy<{ text: string }>(load)
    const { container } = render(
      <>
        <React.Suspense fallback="progressA">
          <Component text="A" />
          <React.Suspense fallback=" progressB">
            <Component text="B" />
          </React.Suspense>
        </React.Suspense>
      </>,
    )
    expect(container.textContent).toBe('progressA')

    await waitFor(() => expect(container).not.toHaveTextContent('progressA'))
    expect(container).toHaveTextContent('AB')
  })

  it('should support Error Boundary', async () => {
    const load = vi.fn().mockRejectedValue(new Error('Error Boundary'))
    const Component = lazy(load)
    const { container } = render(
      <ErrorBoundary fallback="error">
        <React.Suspense fallback="progress">
          <Component />
        </React.Suspense>
      </ErrorBoundary>,
    )
    expect(container).toHaveTextContent('progress')
    await waitFor(() => expect(container).toHaveTextContent('error'))
  })

  it('should support retry from Error Boundary', async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(new Error('Error Boundary'))
      .mockResolvedValueOnce({ default: () => 'loaded' })

    const Component = lazy(load)
    const { container } = render(
      <ErrorBoundary fallback="error" retries={1}>
        <React.Suspense fallback="progress">
          <Component />
        </React.Suspense>
      </ErrorBoundary>,
    )
    expect(container).toHaveTextContent('progress')

    await waitFor(() => expect(container).toHaveTextContent('loaded'))
  })
})

describe('#loadable.lib', () => {
  it('loads library as render prop', async () => {
    const library = { it: 'is', a: 'lib' }
    const load = vi.fn().mockResolvedValue(library)
    const Lib = loadable.lib<typeof library>(load)
    const renderFn = vi.fn(() => 'loaded')
    const { container } = render(<Lib>{renderFn}</Lib>)
    expect(container).toBeEmptyDOMElement()
    await waitFor(() => expect(container).toHaveTextContent('loaded'))
    expect(renderFn).toHaveBeenCalledWith(library)
  })

  it('forwards loaded library via ref', async () => {
    const library = { it: 'is', a: 'lib' }
    const load = vi.fn().mockResolvedValue(library)
    const Lib = loadable.lib<typeof library>(load)
    const ref = React.createRef<typeof library>()
    render(<Lib ref={ref} />)
    await waitFor(() => expect(ref.current).toBe(library))
  })
})

describe('#lazy.lib', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('supports Suspense', async () => {
    const library = { it: 'is', a: 'lib' }
    const load = vi.fn().mockResolvedValue(library)
    const Lib = lazy.lib<typeof library>(load)
    const renderFn = vi.fn(() => 'loaded')
    const { container } = render(
      <React.Suspense fallback="progress">
        <Lib>{renderFn}</Lib>
      </React.Suspense>,
    )
    expect(container).toHaveTextContent('progress')
    await waitFor(() => expect(container).toHaveTextContent('loaded'))
  })

  it('supports Error Boundary', async () => {
    const load = vi.fn().mockRejectedValue(new Error('Error Boundary'))
    const Lib = lazy.lib(load)
    const renderFn = vi.fn(() => 'loaded')
    const { container } = render(
      <ErrorBoundary fallback="error">
        <React.Suspense fallback="progress">
          <Lib>{renderFn}</Lib>
        </React.Suspense>
      </ErrorBoundary>,
    )
    expect(container).toHaveTextContent('progress')
    await waitFor(() => expect(container).toHaveTextContent('error'))
  })
})
