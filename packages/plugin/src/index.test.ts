import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, it, expect } from 'vitest'
import {
  loadableVitePlugin,
  transformLoadable,
  type TransformLoadableOptions,
} from './index.js'
import {
  augmentManifestWithDynamicModules,
  type BundleOutputLike,
  type ViteManifest,
} from './manifest.js'

const ROOT = '/project'
const IMPORTER = '/project/src/App.tsx'

async function runTransform(
  code: string,
  options: Partial<TransformLoadableOptions> = {},
): Promise<string> {
  const result = await transformLoadable(code, {
    id: IMPORTER,
    root: ROOT,
    ssr: false,
    resolveImport: (specifier, importer) => {
      if (specifier.startsWith('.')) {
        const resolved = path.posix.resolve(path.posix.dirname(importer), specifier)
        return resolved.endsWith('.tsx') || resolved.endsWith('.ts') || resolved.endsWith('.js')
          ? resolved
          : `${resolved}.tsx`
      }
      return specifier
    },
    ...options,
  })
  return result ? result.code : code
}

describe('@loadable-vite/plugin — transformLoadable', () => {
  describe('fast-path skip', () => {
    it('returns null without parsing files that do not reference loadable/lazy/#__LOADABLE__', async () => {
      const result = await transformLoadable('export const answer = 42\n', {
        id: IMPORTER,
        root: ROOT,
      })
      expect(result).toBeNull()
    })
  })

  describe('simple import (browser mode)', () => {
    it('should work with static template literal', async () => {
      const result = await runTransform(`
        import loadable from '@loadable-vite/component'
        loadable(() => import(\`./ModA\`))
      `)

      expect(result).toContain('id: "src/ModA.tsx"')
      expect(result).toContain('requireAsync: () => import(`./ModA`)')
      expect(result).toContain('chunkName')
      expect(result).toContain('resolve')
    })

    it('should work with lazy if imported from @loadable-vite/component', async () => {
      const result = await runTransform(`
        import { lazy } from '@loadable-vite/component'
        lazy(() => import(\`./ModA\`))
      `)

      expect(result).toContain('id: "src/ModA.tsx"')
      expect(result).toContain('requireAsync: () => import(`./ModA`)')
    })

    it('should not transform lazy if imported from react', async () => {
      const source = `
        import React, { lazy } from 'react'
        lazy(() => import(\`./ModA\`))
      `
      const result = await runTransform(source)

      expect(result).toBe(source)
    })

    it('should work with renamed default specifier', async () => {
      const result = await runTransform(`
        import renamedLoadable from '@loadable-vite/component'
        renamedLoadable(() => import('./ModA'))
      `)

      expect(result).toContain('renamedLoadable({')
      expect(result).toContain('id: "src/ModA.tsx"')
    })

    it('should work with renamed lazy specifier', async () => {
      const result = await runTransform(`
        import { lazy as renamedLazy } from '@loadable-vite/component'
        renamedLazy(() => import('./ModA'))
      `)

      expect(result).toContain('renamedLazy({')
      expect(result).toContain('id: "src/ModA.tsx"')
    })

    it('should work with static + concatenation', async () => {
      const result = await runTransform(`
        import loadable from '@loadable-vite/component'
        loadable(() => import('./Mod' + 'A'))
      `)

      expect(result).toContain('id: "src/ModA.tsx"')
      expect(result).toContain("requireAsync: () => import('./Mod' + 'A')")
    })

    it('should normalize relative paths into POSIX project-relative manifest keys', async () => {
      const result = await runTransform(
        `
        import loadable from '@loadable-vite/component'
        loadable(() => import('../foo/bar'))
      `,
        { id: '/project/src/pages/Home.tsx' },
      )

      expect(result).toContain('id: "src/foo/bar.tsx"')
    })

    it('should tolerate legacy webpack magic comments without breaking', async () => {
      const result = await runTransform(`
        import loadable from '@loadable-vite/component'
        loadable(() => import(/* webpackPrefetch: true, webpackChunkName: "ChunkA" */ './ModA'))
      `)

      expect(result).toContain('id: "src/ModA.tsx"')
      expect(result).toContain("import(/* webpackPrefetch: true, webpackChunkName: \"ChunkA\" */ './ModA')")
    })

    it('should preserve resolveComponent and other loadable options', async () => {
      const result = await runTransform(`
        import loadable from '@loadable-vite/component'
        export const Alerts = loadable(() => import('./Alerts'), {
          resolveComponent: m => m.Alerts,
        })
      `)

      expect(result).toContain('id: "src/Alerts.tsx"')
      expect(result).toContain('resolveComponent: m => m.Alerts')
    })

    it('should work with a complex promise wrapper around import()', async () => {
      const result = await runTransform(`
        import loadable from '@loadable-vite/component'
        loadable(() => timeout(import('./ModA'), 2000))
      `)

      expect(result).toContain('id: "src/ModA.tsx"')
      expect(result).toContain("requireAsync: () => timeout(import('./ModA'), 2000)")
    })
  })

  describe('SSR mode (lazy require)', () => {
    it('emits lazy requireSync / requireAsync / isReady without top-level import hoisting', async () => {
      const result = await runTransform(
        `
        import loadable from '@loadable-vite/component'
        export const ModA = loadable(() => import('./ModA'), {
          resolveComponent: m => m.ModA,
        })
      `,
        { ssr: true },
      )

      expect(result).not.toContain('import * as __loadable_')
      expect(result).toContain('id: "src/ModA.tsx"')
      expect(result).toContain('requireSync() { return require("./ModA"); }')
      expect(result).toContain('requireAsync: () => Promise.resolve(require("./ModA"))')
      expect(result).toContain('isReady() { return true; }')
      expect(result).toContain('resolveComponent: m => m.ModA')
    })

    it('emits lazy require() for each call when a file contains multiple loadable() calls', async () => {
      const result = await runTransform(
        `
        import loadable from '@loadable-vite/component'
        export const ModA = loadable(() => import('./ModA'))
        export const ModB = loadable(() => import('./ModB'))
      `,
        { ssr: true },
      )

      expect(result).not.toContain('import * as __loadable_')
      expect(result).toContain('return require("./ModA")')
      expect(result).toContain('return require("./ModB")')
      expect(result).toContain('id: "src/ModA.tsx"')
      expect(result).toContain('id: "src/ModB.tsx"')
    })

    it('omits module require entirely in SSR mode when { ssr: false } is statically set', async () => {
      const result = await runTransform(
        `
        import loadable from '@loadable-vite/component'
        export const ClientOnly = loadable(() => import('./ClientOnly'), {
          ssr: false,
          fallback: null,
        })
      `,
        { ssr: true },
      )

      expect(result).not.toContain('require("./ClientOnly")')
      expect(result).not.toContain('import * as __loadable_')
      expect(result).toContain('id: "src/ClientOnly.tsx"')
      expect(result).toContain('isReady() { return false; }')
      expect(result).toContain('requireSync() { return {}; }')
    })

    it('falls back to lazy require() when a spread follows ssr: false, and keeps browser import() when ssr is false', async () => {
      const ssrResult = await runTransform(
        `
        import loadable from '@loadable-vite/component'
        const extra = {}
        export const ClientOnly = loadable(() => import('./ClientOnly'), {
          ssr: false,
          ...extra,
        })
      `,
        { ssr: true },
      )

      expect(ssrResult).toContain('return require("./ClientOnly")')
      expect(ssrResult).toContain('isReady() { return true; }')

      const browserResult = await runTransform(
        `
        import loadable from '@loadable-vite/component'
        export const ClientOnly = loadable(() => import('./ClientOnly'), {
          ssr: false,
        })
      `,
        { ssr: false },
      )

      expect(browserResult).toContain("requireAsync: () => import('./ClientOnly')")
    })
  })

  describe('aggressive dynamic template imports (deferred from v1)', () => {
    it.todo('should work with destructuration: loadable(({ foo }) => import(`./${foo}`))')
    it.todo('should support simple dynamic request: loadable(props => import(`./${props.foo}`))')
    it.todo('should support complex dynamic request: loadable(props => import(`./dir/${props.foo}/test`))')
    it.todo('should support destructuring in complex request: loadable(({ foo }) => import(`./dir/${foo}/test`))')
  })

  describe('loadable.lib', () => {
    it('should transform loadable.lib calls', async () => {
      const result = await runTransform(`
        import loadable from '@loadable-vite/component'
        loadable.lib(() => import('moment'))
      `)

      expect(result).toContain('loadable.lib({')
      expect(result).toContain('id: "moment"')
      expect(result).toContain("requireAsync: () => import('moment')")
    })
  })

  describe('custom signatures', () => {
    it('should match custom default signature', async () => {
      const result = await runTransform(
        `
        import myLoadable from 'myLoadablePackage'
        myLoadable(() => import('./ModA'))
      `,
        { signatures: [{ name: 'default', from: 'myLoadablePackage' }] },
      )

      expect(result).toContain('myLoadable({')
      expect(result).toContain('id: "src/ModA.tsx"')
    })

    it('should match custom named signature', async () => {
      const result = await runTransform(
        `
        import { myLoadable } from 'myLoadablePackage'
        myLoadable(() => import('./ModA'))
      `,
        { signatures: [{ name: 'myLoadable', from: 'myLoadablePackage' }] },
      )

      expect(result).toContain('myLoadable({')
      expect(result).toContain('id: "src/ModA.tsx"')
    })

    it('named signature should not match default import', async () => {
      const source = `
        import myLoadable from 'myLoadablePackage'
        myLoadable(() => import('./ModA'))
      `
      const result = await runTransform(source, {
        signatures: [{ name: 'myLoadable', from: 'myLoadablePackage' }],
      })

      expect(result).toBe(source)
    })

    it('should not match undeclared specifiers', async () => {
      const source = `
        import myLoadable from 'myLoadablePackage'
        myLoadable(() => import('./ModA'))
      `
      const result = await runTransform(source)

      expect(result).toBe(source)
    })
  })

  describe('Magic comment /* #__LOADABLE__ */', () => {
    it('should transform shorthand object methods', async () => {
      const result = await runTransform(`
        const obj = {
          /* #__LOADABLE__ */
          load() {
            return import('moment')
          }
        }
      `)

      expect(result).toContain('id: "moment"')
      expect(result).toContain("import('moment')")
      expect(result).not.toContain('#__LOADABLE__')
    })

    it('should transform arrow functions', async () => {
      const result = await runTransform(`
        const load = /* #__LOADABLE__ */ () => import('moment')
      `)

      expect(result).toContain('id: "moment"')
      expect(result).toContain("requireAsync: () => import('moment')")
      expect(result).not.toContain('#__LOADABLE__')
    })

    it('should transform function expressions', async () => {
      const result = await runTransform(`
        const load = /* #__LOADABLE__ */ function () {
          return import('moment')
        }
      `)

      expect(result).toContain('id: "moment"')
      expect(result).toContain("import('moment')")
      expect(result).not.toContain('#__LOADABLE__')
    })

    it('should remove only #__LOADABLE__ comment and preserve other comments', async () => {
      const result = await runTransform(`
        const load = /* #__LOADABLE__ */ /* IMPORTANT! */ () => import('moment')
      `)

      expect(result).toContain('/* IMPORTANT! */')
      expect(result).not.toContain('#__LOADABLE__')
      expect(result).toContain('id: "moment"')
    })
  })
})

describe('@loadable-vite/plugin — Vite 8 plugin hooks', () => {
  it('enables build.manifest automatically on client builds unless disabled', () => {
    const plugin = loadableVitePlugin()
    expect(plugin.name).toBe('loadable-vite')

    const configHook = typeof plugin.config === 'function' ? plugin.config : plugin.config?.handler
    expect(configHook).toBeTypeOf('function')

    const clientPatch = configHook?.call(
      {} as never,
      { build: {} },
      { command: 'build', mode: 'production', isSsrBuild: false },
    )
    expect(clientPatch).toMatchObject({
      resolve: { dedupe: ['@loadable-vite/component'] },
      build: { manifest: true },
    })

    const ssrPatch = configHook?.call(
      {} as never,
      { build: { ssr: true } },
      { command: 'build', mode: 'production', isSsrBuild: true },
    )
    expect(ssrPatch).toMatchObject({
      resolve: { dedupe: ['@loadable-vite/component'] },
    })
    expect(ssrPatch).not.toHaveProperty('build')
  })

  it('respects manifest: false option', () => {
    const plugin = loadableVitePlugin({ manifest: false })
    const configHook = typeof plugin.config === 'function' ? plugin.config : plugin.config?.handler
    const patch = configHook?.call(
      {} as never,
      { build: {} },
      { command: 'build', mode: 'production', isSsrBuild: false },
    )
    expect(patch).toMatchObject({
      resolve: { dedupe: ['@loadable-vite/component'] },
    })
    expect(patch).not.toHaveProperty('build')
  })

  it('respects custom manifest filename string option', () => {
    const plugin = loadableVitePlugin({ manifest: 'custom-manifest.json' })
    const configHook = typeof plugin.config === 'function' ? plugin.config : plugin.config?.handler
    const patch = configHook?.call(
      {} as never,
      { build: {} },
      { command: 'build', mode: 'production', isSsrBuild: false },
    )
    expect(patch).toMatchObject({
      resolve: { dedupe: ['@loadable-vite/component'] },
      build: { manifest: 'custom-manifest.json' },
    })
  })

  it('always dedupes @loadable-vite/component on dev, client build, and SSR build', () => {
    const plugin = loadableVitePlugin()
    const configHook = typeof plugin.config === 'function' ? plugin.config : plugin.config?.handler
    expect(configHook).toBeTypeOf('function')

    const devPatch = configHook?.call(
      {} as never,
      {},
      { command: 'serve', mode: 'development' },
    )
    expect(devPatch).toMatchObject({
      resolve: { dedupe: expect.arrayContaining(['@loadable-vite/component']) },
    })

    const clientPatch = configHook?.call(
      {} as never,
      { build: {} },
      { command: 'build', mode: 'production', isSsrBuild: false },
    )
    expect(clientPatch).toMatchObject({
      resolve: { dedupe: expect.arrayContaining(['@loadable-vite/component']) },
    })

    const ssrPatch = configHook?.call(
      {} as never,
      { build: { ssr: true } },
      { command: 'build', mode: 'production', isSsrBuild: true },
    )
    expect(ssrPatch).toMatchObject({
      resolve: { dedupe: expect.arrayContaining(['@loadable-vite/component']) },
    })
  })

  it('exposes Rolldown/Vite 8 native transform hook filter for id and code', () => {
    const plugin = loadableVitePlugin({
      signatures: [{ name: 'myLoadable', from: 'my-pkg' }],
    })

    const transformHook = plugin.transform
    expect(transformHook).toBeTypeOf('object')

    if (!transformHook || typeof transformHook === 'function') {
      throw new Error('Expected object-form transform hook')
    }

    expect(transformHook.handler).toBeTypeOf('function')
    expect(transformHook.filter).toBeDefined()
    expect(transformHook.filter?.id).toMatchObject({
      include: expect.any(RegExp),
      exclude: expect.any(Array),
    })

    const codeFilter = transformHook.filter?.code as { include?: string[] } | undefined
    expect(codeFilter?.include).toEqual(
      expect.arrayContaining(['#__LOADABLE__', '@loadable-vite/component', 'my-pkg']),
    )
  })

  it('copies generated manifest.json to manifestOutput in writeBundle', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'loadable-vite-manifest-'))
    try {
      const outDir = path.join(tmpDir, 'client')
      const manifestSrc = path.join(outDir, '.vite', 'manifest.json')
      const manifestDest = path.join(tmpDir, 'server', 'manifest.json')
      await fs.mkdir(path.dirname(manifestSrc), { recursive: true })
      await fs.writeFile(manifestSrc, '{"src/main.tsx":{"file":"assets/main.js","isEntry":true}}')

      const plugin = loadableVitePlugin({ manifestOutput: manifestDest })
      const configResolved =
        typeof plugin.configResolved === 'function'
          ? plugin.configResolved
          : plugin.configResolved?.handler
      configResolved?.call(
        {} as never,
        {
          root: tmpDir,
          build: { outDir, manifest: true, ssr: false },
        } as never,
      )

      const writeBundle =
        typeof plugin.writeBundle === 'function'
          ? plugin.writeBundle
          : plugin.writeBundle?.handler
      await writeBundle?.call({} as never, { dir: outDir } as never, {} as never)

      const copied = await fs.readFile(manifestDest, 'utf8')
      expect(copied).toContain('"src/main.tsx"')
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true })
    }
  })

  it('augments manifest in post-order generateBundle for shared, grouped, and entry-inlined dynamic targets', () => {
    const manifest: ViteManifest = {
      'src/entry.tsx': {
        file: 'assets/entry-abc.js',
        name: 'entry',
        src: 'src/entry.tsx',
        isEntry: true,
        css: ['assets/entry-abc.css'],
        dynamicImports: ['_shared-123.js'],
      },
      '_dep-999.js': {
        file: 'assets/dep-999.js',
        name: 'dep',
        css: ['assets/dep-999.css'],
      },
      '_shared-123.js': {
        file: 'assets/shared-123.js',
        name: 'shared',
        imports: ['_dep-999.js'],
        css: ['assets/shared-123.css'],
        assets: ['assets/icon.svg'],
        integrity: 'sha384-abc',
      },
    }

    const bundle: Record<string, BundleOutputLike> = {
      'assets/entry-abc.js': {
        type: 'chunk',
        fileName: 'assets/entry-abc.js',
        moduleIds: [
          '\0rolldown/runtime.js',
          '/project/src/entry.tsx',
          '/project/src/InlinedBanner.tsx',
        ],
      },
      'assets/shared-123.js': {
        type: 'chunk',
        fileName: 'assets/shared-123.js',
        moduleIds: [
          '/project/src/SharedWidget.tsx',
          '/project/src/staticOnly.ts',
        ],
        imports: ['assets/dep-999.js'],
      },
      '.vite/manifest.json': {
        type: 'asset',
        source: JSON.stringify(manifest, null, 2),
      },
    }

    const plugin = loadableVitePlugin()
    const configResolved =
      typeof plugin.configResolved === 'function'
        ? plugin.configResolved
        : plugin.configResolved?.handler
    configResolved?.call(
      {} as never,
      {
        root: '/project',
        build: { outDir: 'dist', manifest: true, ssr: false },
      } as never,
    )

    const generateBundle = plugin.generateBundle
    expect(generateBundle).toBeTypeOf('object')
    if (!generateBundle || typeof generateBundle === 'function') {
      throw new Error('Expected object-form generateBundle hook with order: post')
    }
    expect(generateBundle.order).toBe('post')

    const dynamicTargets = new Set([
      '/project/src/SharedWidget.tsx',
      '/project/src/InlinedBanner.tsx',
      '/project/src/entry.tsx',
    ])

    const fakeEnv = {
      mode: 'build',
      config: { root: '/project', consumer: 'client', build: { manifest: true } },
      manifest: undefined as ViteManifest | undefined,
    }

    generateBundle.handler.call(
      {
        environment: fakeEnv,
        getModuleInfo: (id: string) =>
          dynamicTargets.has(id)
            ? { dynamicImporters: ['/project/src/App.tsx'] }
            : { dynamicImporters: [] },
      } as never,
      {} as never,
      bundle as never,
      true,
    )

    const manifestAsset = bundle['.vite/manifest.json']
    if (!manifestAsset || manifestAsset.type !== 'asset') {
      throw new Error('Expected manifest asset')
    }

    const updated = JSON.parse(String(manifestAsset.source)) as ViteManifest

    // Existing entry chunk is never overwritten.
    expect(updated['src/entry.tsx']?.isEntry).toBe(true)

    // Shared chunk target gets full metadata without name/isEntry.
    expect(updated['src/SharedWidget.tsx']).toEqual({
      file: 'assets/shared-123.js',
      src: 'src/SharedWidget.tsx',
      isDynamicEntry: true,
      imports: ['_dep-999.js'],
      css: ['assets/shared-123.css'],
      assets: ['assets/icon.svg'],
      integrity: 'sha384-abc',
    })

    // Entry-inlined target omits isEntry, name, and dynamicImports.
    expect(updated['src/InlinedBanner.tsx']).toEqual({
      file: 'assets/entry-abc.js',
      src: 'src/InlinedBanner.tsx',
      isDynamicEntry: true,
      css: ['assets/entry-abc.css'],
    })

    // Non-dynamic and virtual modules are not added.
    expect(updated['src/staticOnly.ts']).toBeUndefined()
    expect(Object.keys(updated).some((k) => k.includes('runtime.js'))).toBe(false)

    // Environment manifest reference stays synced.
    expect(fakeEnv.manifest).toEqual(updated)
  })

  it('skips manifest augmentation on SSR builds and normalizes Windows paths to POSIX keys', () => {
    const manifest: ViteManifest = {
      '_shared-1.js': {
        file: 'assets/shared-1.js',
        css: ['assets/shared-1.css'],
      },
    }

    const changed = augmentManifestWithDynamicModules(
      manifest,
      {
        'assets/shared-1.js': {
          type: 'chunk',
          fileName: 'assets/shared-1.js',
          moduleIds: ['C:\\Users\\Dev\\App\\src\\components\\Shared.tsx'],
        },
      },
      {
        root: 'c:\\Users\\Dev\\App',
        getModuleInfo: () => ({ dynamicImporters: ['C:\\Users\\Dev\\App\\src\\App.tsx'] }),
      },
    )

    expect(changed).toBe(true)
    expect(manifest['src/components/Shared.tsx']).toEqual({
      file: 'assets/shared-1.js',
      src: 'src/components/Shared.tsx',
      isDynamicEntry: true,
      css: ['assets/shared-1.css'],
    })

    // SSR build should be a no-op in generateBundle.
    const ssrBundle: Record<string, BundleOutputLike> = {
      'assets/shared-1.js': {
        type: 'chunk',
        fileName: 'assets/shared-1.js',
        moduleIds: ['/project/src/Shared.tsx'],
      },
      '.vite/manifest.json': {
        type: 'asset',
        source: '{"_shared-1.js":{"file":"assets/shared-1.js"}}',
      },
    }

    const ssrPlugin = loadableVitePlugin()
    const configResolved =
      typeof ssrPlugin.configResolved === 'function'
        ? ssrPlugin.configResolved
        : ssrPlugin.configResolved?.handler
    configResolved?.call(
      {} as never,
      {
        root: '/project',
        build: { outDir: 'dist', manifest: true, ssr: true },
      } as never,
    )

    const generateBundle = ssrPlugin.generateBundle
    if (!generateBundle || typeof generateBundle === 'function') {
      throw new Error('Expected object-form generateBundle hook')
    }

    generateBundle.handler.call(
      {
        getModuleInfo: () => ({ dynamicImporters: ['/project/src/App.tsx'] }),
      } as never,
      {} as never,
      ssrBundle as never,
      true,
    )

    const asset = ssrBundle['.vite/manifest.json']
    if (!asset || asset.type !== 'asset') throw new Error('Expected manifest asset')
    expect(JSON.parse(String(asset.source))).toEqual({
      '_shared-1.js': { file: 'assets/shared-1.js' },
    })
  })
})
