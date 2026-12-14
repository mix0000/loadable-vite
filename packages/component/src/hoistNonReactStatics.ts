const REACT_FORWARD_REF_TYPE = Symbol.for('react.forward_ref')
const REACT_MEMO_TYPE = Symbol.for('react.memo')

const REACT_STATICS: Record<string, true> = {
  childContextTypes: true,
  contextType: true,
  contextTypes: true,
  defaultProps: true,
  displayName: true,
  getDefaultProps: true,
  getDerivedStateFromError: true,
  getDerivedStateFromProps: true,
  mixins: true,
  propTypes: true,
  type: true,
}

const KNOWN_STATICS: Record<string, true> = {
  name: true,
  length: true,
  prototype: true,
  caller: true,
  callee: true,
  arguments: true,
  arity: true,
}

const FORWARD_REF_STATICS: Record<string, true> = {
  $$typeof: true,
  render: true,
  defaultProps: true,
  displayName: true,
  propTypes: true,
}

const MEMO_STATICS: Record<string, true> = {
  $$typeof: true,
  compare: true,
  defaultProps: true,
  displayName: true,
  propTypes: true,
  type: true,
}

function getStatics(component: any): Record<string, true> {
  const typeofSymbol = component?.$$typeof
  if (typeofSymbol === REACT_MEMO_TYPE) return MEMO_STATICS
  if (typeofSymbol === REACT_FORWARD_REF_TYPE) return FORWARD_REF_STATICS
  return REACT_STATICS
}

export function hoistNonReactStatics<T, S>(
  targetComponent: T,
  sourceComponent: S,
  blacklist?: Record<string, boolean>,
): T {
  if (typeof sourceComponent === 'string' || !sourceComponent) {
    return targetComponent
  }

  const inheritedComponent = Object.getPrototypeOf(sourceComponent)
  if (inheritedComponent && inheritedComponent !== Object.prototype) {
    hoistNonReactStatics(targetComponent, inheritedComponent, blacklist)
  }

  const keys: Array<string | symbol> = [
    ...Object.getOwnPropertyNames(sourceComponent),
    ...Object.getOwnPropertySymbols(sourceComponent),
  ]

  const targetStatics = getStatics(targetComponent)
  const sourceStatics = getStatics(sourceComponent)

  for (const key of keys) {
    const strKey = typeof key === 'string' ? key : undefined
    if (
      (strKey && KNOWN_STATICS[strKey]) ||
      (strKey && blacklist?.[strKey]) ||
      (strKey && sourceStatics[strKey]) ||
      (strKey && targetStatics[strKey])
    ) {
      continue
    }

    const descriptor = Object.getOwnPropertyDescriptor(sourceComponent, key)
    if (!descriptor) continue

    try {
      Object.defineProperty(targetComponent, key, descriptor)
    } catch {
      // Ignore read-only properties on targetComponent.
    }
  }

  return targetComponent
}
