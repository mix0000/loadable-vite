import MagicString from 'magic-string'
import { parseSync } from 'vite'
import type {
  LoadableSignature,
  TransformLoadableOptions,
  TransformLoadableResult,
} from './index.js'

export type {
  LoadableSignature,
  TransformLoadableOptions,
  TransformLoadableResult,
} from './index.js'

const DEFAULT_SIGNATURES: readonly LoadableSignature[] = [
  { name: 'default', from: '@loadable-vite/component' },
  { name: 'loadable', from: '@loadable-vite/component' },
  { name: 'lazy', from: '@loadable-vite/component' },
]

const SKIPPED_AST_KEYS = new Set(['start', 'end', 'loc', 'range', 'parent'])

interface AstNode {
  type?: string
  start?: number
  end?: number
  [key: string]: unknown
}

interface PositionedAstNode extends AstNode {
  start: number
  end: number
}

interface ParsedComment {
  type: 'Line' | 'Block'
  value: string
  start: number
  end: number
}

interface TransformTarget {
  kind: 'function' | 'method'
  node: PositionedAstNode
  specifier: string
  comment?: ParsedComment
  ssrDisabled?: boolean
}

function isAstNode(value: unknown): value is AstNode {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as { type?: unknown }).type === 'string'
  )
}

function getSpan(node: AstNode): { start: number; end: number } | null {
  return typeof node.start === 'number' && typeof node.end === 'number'
    ? { start: node.start, end: node.end }
    : null
}

function toPositioned(node: AstNode, span: { start: number; end: number }): PositionedAstNode {
  return { ...node, start: span.start, end: span.end }
}

function walkAst(node: unknown, visitor: (node: AstNode) => void): void {
  if (Array.isArray(node)) {
    for (const item of node) walkAst(item, visitor)
    return
  }

  if (!isAstNode(node)) return

  visitor(node)

  for (const key of Object.keys(node)) {
    if (SKIPPED_AST_KEYS.has(key)) continue

    const value = node[key]
    if (Array.isArray(value)) {
      for (const item of value) {
        if (isAstNode(item)) walkAst(item, visitor)
      }
    } else if (isAstNode(value)) {
      walkAst(value, visitor)
    }
  }
}

function findFirstImportExpression(node: unknown): AstNode | null {
  let found: AstNode | null = null

  walkAst(node, (child) => {
    if (found === null && child.type === 'ImportExpression') found = child
  })

  return found
}

function evaluateStaticString(node: unknown): string | null {
  if (!isAstNode(node)) return null

  if (node.type === 'Literal' && typeof node.value === 'string') {
    return node.value
  }

  if (node.type === 'TemplateLiteral') {
    if (Array.isArray(node.expressions) && node.expressions.length === 0) {
      const quasis = node.quasis
      if (Array.isArray(quasis) && quasis.length > 0) {
        const first = quasis[0]
        if (isAstNode(first) && typeof first.value === 'object' && first.value !== null) {
          const value = first.value as { cooked?: unknown; raw?: unknown }
          if (typeof value.cooked === 'string') return value.cooked
          if (typeof value.raw === 'string') return value.raw
        }
      }
      return ''
    }
    return null
  }

  if (node.type === 'BinaryExpression' && node.operator === '+') {
    const left = evaluateStaticString(node.left)
    const right = evaluateStaticString(node.right)
    if (left !== null && right !== null) return left + right
    return null
  }

  return null
}

function hasStaticSsrFalse(optionsArg: unknown): boolean {
  let node = optionsArg

  while (
    isAstNode(node) &&
    (node.type === 'ParenthesizedExpression' ||
      node.type === 'TSAsExpression' ||
      node.type === 'TSSatisfiesExpression')
  ) {
    node = node.expression
  }

  if (
    !isAstNode(node) ||
    node.type !== 'ObjectExpression' ||
    !Array.isArray(node.properties)
  ) {
    return false
  }

  let ssrFalse = false

  for (const prop of node.properties) {
    if (!isAstNode(prop)) continue

    if (prop.type === 'SpreadElement') {
      // A spread after `ssr: false` could override `ssr` at runtime.
      ssrFalse = false
      continue
    }

    if (prop.type !== 'Property' || prop.kind !== 'init') continue

    const key = prop.key
    if (!isAstNode(key)) continue

    const isSsrKey =
      prop.computed === false
        ? (key.type === 'Identifier' && key.name === 'ssr') ||
          (key.type === 'Literal' && key.value === 'ssr')
        : key.type === 'Literal' && key.value === 'ssr'

    if (!isSsrKey) continue

    const value = prop.value
    ssrFalse = isAstNode(value) && value.type === 'Literal' && value.value === false
  }

  return ssrFalse
}

function collectMatchedBindings(
  program: unknown,
  signatures: readonly LoadableSignature[],
): Set<string> {
  const matched = new Set<string>()

  if (!isAstNode(program) || !Array.isArray(program.body)) return matched

  for (const statement of program.body) {
    if (!isAstNode(statement) || statement.type !== 'ImportDeclaration') continue
    if (statement.importKind === 'type') continue

    const sourceNode = statement.source
    if (!isAstNode(sourceNode) || typeof sourceNode.value !== 'string') continue
    const source = sourceNode.value

    const matching = signatures.filter((sig) => sig.from === source)
    if (matching.length === 0) continue
    if (!Array.isArray(statement.specifiers)) continue

    for (const spec of statement.specifiers) {
      if (!isAstNode(spec)) continue
      if (spec.importKind === 'type') continue

      const localNode = spec.local
      if (!isAstNode(localNode) || typeof localNode.name !== 'string') continue
      const localName = localNode.name

      if (spec.type === 'ImportDefaultSpecifier') {
        if (matching.some((sig) => sig.name === 'default')) {
          matched.add(localName)
        }
      } else if (spec.type === 'ImportSpecifier') {
        const importedNode = spec.imported
        if (!isAstNode(importedNode)) continue

        const importedName =
          importedNode.type === 'Identifier'
            ? typeof importedNode.name === 'string'
              ? importedNode.name
              : null
            : typeof importedNode.value === 'string'
              ? importedNode.value
              : null

        if (importedName !== null && matching.some((sig) => sig.name === importedName)) {
          matched.add(localName)
        }
      }
    }
  }

  return matched
}

function toPosix(filePath: string): string {
  return filePath.replace(/\\/g, '/')
}

export function toManifestKey(resolved: string | null, specifier: string, root?: string): string {
  if (!resolved) return specifier
  const clean = resolved.split(/[?#]/)[0] ?? resolved
  const posixResolved = toPosix(clean)
  if (!root) return posixResolved
  const posixRoot = toPosix(root).replace(/\/+$/, '')
  if (posixResolved.toLowerCase().startsWith(`${posixRoot.toLowerCase()}/`)) {
    return posixResolved.slice(posixRoot.length + 1)
  }
  return posixResolved
}

function getPropertyKey(node: PositionedAstNode, code: string): string | null {
  const key = node.key
  if (!isAstNode(key)) return null
  const span = getSpan(key)
  if (!span) return null
  const keyCode = code.slice(span.start, span.end)
  return node.computed === true ? `[${keyCode}]` : keyCode
}

// Transform `@loadable-vite/component` (and custom signature) call expressions and
// `#__LOADABLE__`-annotated loader functions into loadable descriptors.
//
// Returns `null` when the module contains no relevant code, no transform targets,
// or cannot be parsed (Vite will surface syntax errors on its own).
export async function transformLoadable(
  code: string,
  options: TransformLoadableOptions,
): Promise<TransformLoadableResult | null> {
  const effectiveSignatures = [...DEFAULT_SIGNATURES, ...(options.signatures ?? [])]

  if (
    !code.includes('#__LOADABLE__') &&
    !effectiveSignatures.some((sig) => code.includes(sig.from))
  ) {
    return null
  }

  const filename = options.id.split(/[?#]/)[0] || 'module.tsx'

  let parsed: ReturnType<typeof parseSync>
  try {
    parsed = parseSync(filename, code)
  } catch {
    return null
  }

  if (parsed.errors && parsed.errors.length > 0) return null

  const program: unknown = parsed.program
  const matchedLocals = collectMatchedBindings(program, effectiveSignatures)
  const comments: ParsedComment[] = parsed.comments

  const sortedComments = [...comments].sort((a, b) => a.start - b.start)
  const commentByStart = new Map<number, ParsedComment>(
    sortedComments.map((comment) => [comment.start, comment]),
  )
  const magicTargets = new Map<number, ParsedComment>()

  for (const magicComment of sortedComments) {
    if (!/#__LOADABLE__/.test(magicComment.value)) continue

    let pos = magicComment.end
    let moved = true

    while (moved) {
      moved = false

      while (pos < code.length && /^\s/.test(code[pos] ?? '')) {
        pos += 1
        moved = true
      }

      const nextComment = commentByStart.get(pos)
      if (nextComment) {
        pos = nextComment.end
        moved = true
      }
    }

    magicTargets.set(pos, magicComment)
  }

  const targets: TransformTarget[] = []
  const targetByStart = new Map<number, TransformTarget>()

  const addTarget = (target: TransformTarget): void => {
    const existing = targetByStart.get(target.node.start)
    if (existing) {
      if (target.comment && !existing.comment) existing.comment = target.comment
      if (target.ssrDisabled) existing.ssrDisabled = true
      return
    }
    targetByStart.set(target.node.start, target)
    targets.push(target)
  }

  walkAst(program, (node) => {
    if (node.type === 'CallExpression') {
      const callee = node.callee
      let isLoadableCall = false

      if (isAstNode(callee)) {
        if (callee.type === 'Identifier') {
          isLoadableCall =
            typeof callee.name === 'string' && matchedLocals.has(callee.name)
        } else if (callee.type === 'MemberExpression' && callee.computed === false) {
          const object = callee.object
          const property = callee.property
          isLoadableCall =
            isAstNode(object) &&
            object.type === 'Identifier' &&
            typeof object.name === 'string' &&
            matchedLocals.has(object.name) &&
            isAstNode(property) &&
            property.type === 'Identifier' &&
            property.name === 'lib'
        }
      }

      if (isLoadableCall && Array.isArray(node.arguments)) {
        const arg0 = node.arguments[0]

        if (
          isAstNode(arg0) &&
          (arg0.type === 'ArrowFunctionExpression' || arg0.type === 'FunctionExpression')
        ) {
          const span = getSpan(arg0)
          const importExpression = findFirstImportExpression(arg0)
          const specifier = importExpression
            ? evaluateStaticString(importExpression.source)
            : null

          if (span && specifier !== null) {
            addTarget({
              kind: 'function',
              node: toPositioned(arg0, span),
              specifier,
              ssrDisabled: hasStaticSsrFalse(node.arguments[1]),
            })
          }
        }
      }
    }

    if (typeof node.start !== 'number') return

    const magicComment = magicTargets.get(node.start)
    if (!magicComment) return

    if (node.type === 'Property' && node.method === true) {
      const value = node.value
      if (
        isAstNode(value) &&
        (value.type === 'ArrowFunctionExpression' || value.type === 'FunctionExpression')
      ) {
        const span = getSpan(node)
        const importExpression = findFirstImportExpression(value)
        const specifier = importExpression
          ? evaluateStaticString(importExpression.source)
          : null

        if (span && specifier !== null) {
          addTarget({
            kind: 'method',
            node: toPositioned(node, span),
            specifier,
            comment: magicComment,
          })
        }
      }
    } else if (
      node.type === 'ArrowFunctionExpression' ||
      node.type === 'FunctionExpression'
    ) {
      const span = getSpan(node)
      const importExpression = findFirstImportExpression(node)
      const specifier = importExpression ? evaluateStaticString(importExpression.source) : null

      if (span && specifier !== null) {
        addTarget({
          kind: 'function',
          node: toPositioned(node, span),
          specifier,
          comment: magicComment,
        })
      }
    }
  })

  if (targets.length === 0) return null

  targets.sort((a, b) => a.node.start - b.node.start)

  // Avoid nested/overlapping edits (MagicString disallows them). Outer targets win.
  const orderedTargets: TransformTarget[] = []
  let previousEnd = -1
  for (const target of targets) {
    if (target.node.start < previousEnd) continue
    orderedTargets.push(target)
    previousEnd = target.node.end
  }

  const ms = new MagicString(code)

  const resolvedPaths = await Promise.all(
    orderedTargets.map((target) =>
      options.resolveImport ? options.resolveImport(target.specifier, options.id) : null,
    ),
  )

  for (let i = 0; i < orderedTargets.length; i += 1) {
    const target = orderedTargets[i]
    if (!target) continue

    const resolved = resolvedPaths[i] ?? null
    const manifestKey = toManifestKey(resolved, target.specifier, options.root)
    const idLiteral = JSON.stringify(manifestKey)

    if (target.comment) {
      let removeEnd = target.comment.end
      if (code[removeEnd] === ' ') removeEnd += 1
      ms.remove(target.comment.start, removeEnd)
    }

    if (options.ssr) {
      if (target.ssrDisabled) {
        const descriptor =
          `{ id: ${idLiteral}, chunkName() { return ${idLiteral}; }, ` +
          `resolve() { return ${idLiteral}; }, ` +
          `requireAsync: () => Promise.resolve({}), ` +
          `requireSync() { return {}; }, ` +
          `isReady() { return false; } }`

        if (target.kind === 'method') {
          const propKey = getPropertyKey(target.node, code)
          if (propKey !== null) {
            ms.overwrite(target.node.start, target.node.end, `${propKey}: ${descriptor}`)
          }
        } else {
          ms.overwrite(target.node.start, target.node.end, descriptor)
        }
      } else {
        const specifierLiteral = JSON.stringify(target.specifier)
        const descriptor =
          `{ id: ${idLiteral}, chunkName() { return ${idLiteral}; }, ` +
          `resolve() { return ${idLiteral}; }, ` +
          `requireAsync: () => Promise.resolve(require(${specifierLiteral})), ` +
          `requireSync() { return require(${specifierLiteral}); }, ` +
          `isReady() { return true; } }`

        if (target.kind === 'method') {
          const propKey = getPropertyKey(target.node, code)
          if (propKey !== null) {
            ms.overwrite(target.node.start, target.node.end, `${propKey}: ${descriptor}`)
          }
        } else {
          ms.overwrite(target.node.start, target.node.end, descriptor)
        }
      }
    } else if (target.kind === 'function') {
      const fnCode = code.slice(target.node.start, target.node.end)
      const descriptor =
        `{ id: ${idLiteral}, chunkName() { return ${idLiteral}; }, ` +
        `resolve() { return ${idLiteral}; }, ` +
        `requireAsync: ${fnCode} }`
      ms.overwrite(target.node.start, target.node.end, descriptor)
    } else {
      const fnValue = target.node.value
      const propKey = getPropertyKey(target.node, code)

      if (isAstNode(fnValue) && propKey !== null) {
        const fnSpan = getSpan(fnValue)
        if (fnSpan) {
          const asyncPrefix = fnValue.async === true ? 'async ' : ''
          const fnBody = code.slice(fnSpan.start, fnSpan.end)
          const fnCode = `${asyncPrefix}function${fnBody}`
          const descriptor =
            `{ id: ${idLiteral}, chunkName() { return ${idLiteral}; }, ` +
            `resolve() { return ${idLiteral}; }, ` +
            `requireAsync: ${fnCode} }`
          ms.overwrite(target.node.start, target.node.end, `${propKey}: ${descriptor}`)
        }
      }
    }
  }

  return {
    code: ms.toString(),
    map: ms.generateMap({ hires: 'boundary', source: options.id }),
  }
}
