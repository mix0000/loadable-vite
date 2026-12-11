import path from 'node:path'
import { PassThrough } from 'node:stream'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { renderToPipeableStream, renderToStaticMarkup } from 'react-dom/server'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import loadable from '@loadable-vite/component'
import manifest from '../__fixtures__/manifest.json' with { type: 'json' }
import { ChunkExtractor, type ViteManifest } from './ChunkExtractor.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const fixturesDir = path.resolve(__dirname, '../__fixtures__')
const distDir = path.resolve(fixturesDir, 'dist')
const manifestFile = path.resolve(fixturesDir, 'manifest.json')

const typedManifest = manifest as ViteManifest

describe('ChunkExtractor', () => {
  let extractor: ChunkExtractor

  beforeEach(() => {
    extractor = new ChunkExtractor({
      manifest: typedManifest,
      entrypoints: 'src/main.tsx',
      publicPath: '/dist/',
      outputPath: distDir,
    })
  })

  describe('#resolvePublicUrl', () => {
    it('should default publicPath to "/" when omitted', () => {
      const defaultExtractor = new ChunkExtractor({
        manifest: typedManifest,
      })
      expect(defaultExtractor.resolvePublicUrl('assets/main.js')).toBe('/assets/main.js')
    })

    it('should use publicPath from ChunkExtractor options', () => {
      const testExtractor = new ChunkExtractor({
        manifest: typedManifest,
        publicPath: 'https://cdn.example.org/v1.1.0/',
        outputPath: distDir,
      })

      expect(testExtractor.resolvePublicUrl('assets/main.js')).toBe(
        'https://cdn.example.org/v1.1.0/assets/main.js',
      )
    })

    it('should support base as an alias for publicPath', () => {
      const testExtractor = new ChunkExtractor({
        manifest: typedManifest,
        base: '/web/static/',
        outputPath: distDir,
      })

      expect(testExtractor.resolvePublicUrl('assets/main.js')).toBe('/web/static/assets/main.js')
    })
  })

  describe('#manifest / #stats compatibility', () => {
    it('should load manifest from manifestFile', () => {
      const fileExtractor = new ChunkExtractor({
        manifestFile,
      })

      expect(fileExtractor.manifest).toEqual(typedManifest)
    })

    it('should accept statsFile / stats aliases for 1:1 migration from @loadable/server', () => {
      const statsFileExtractor = new ChunkExtractor({
        statsFile: manifestFile,
      })
      expect(statsFileExtractor.manifest).toEqual(typedManifest)

      const statsExtractor = new ChunkExtractor({
        stats: typedManifest,
      })
      expect(statsExtractor.manifest).toEqual(typedManifest)
    })

    it('should auto-discover isEntry chunks when entrypoints is omitted', () => {
      const autoExtractor = new ChunkExtractor({
        manifest: typedManifest,
        publicPath: '/dist/',
      })

      expect(autoExtractor.entrypoints).toEqual(['src/main.tsx'])
    })

    it('should resolve entrypoints specified by Vite chunk name', () => {
      const namedExtractor = new ChunkExtractor({
        manifest: typedManifest,
        entrypoints: 'main',
        publicPath: '/dist/',
      })

      const scripts = namedExtractor.getMainAssets('script')
      expect(scripts.map(a => a.url)).toEqual(['/dist/assets/vendor.js', '/dist/assets/main.js'])
    })
  })

  describe('#addChunk', () => {
    it('should reference chunk', () => {
      extractor.addChunk('src/letters/A.tsx')
      expect(extractor.chunks).toEqual(['src/letters/A.tsx'])
    })

    it('should deduplicate repeated chunks', () => {
      extractor.addChunk('src/letters/A.tsx')
      extractor.addChunk('src/letters/B.tsx')
      extractor.addChunk('src/letters/B.tsx')
      expect(extractor.chunks).toEqual(['src/letters/A.tsx', 'src/letters/B.tsx'])
    })
  })

  describe('#getMainAssets', () => {
    it('returns only entrypoint + imported shared scripts before collectChunks runs', () => {
      const assets = extractor.getMainAssets('script')
      expect(assets.map(a => a.url)).toEqual(['/dist/assets/vendor.js', '/dist/assets/main.js'])
    })

    it('deduplicates shared imports across entry and dynamic chunks', () => {
      extractor.addChunk('src/letters/A.tsx')
      const assets = extractor.getMainAssets('script')
      expect(assets.map(a => a.url)).toEqual([
        '/dist/assets/vendor.js',
        '/dist/assets/main.js',
        '/dist/assets/letters-A.js',
      ])
    })

    it('orders dependency (vendor) CSS before entry and lazy chunk CSS', () => {
      extractor.addChunk('src/letters/A.tsx')
      const styles = extractor.getMainAssets('style')
      expect(styles.map(a => a.url)).toEqual([
        '/dist/assets/vendor.css',
        '/dist/assets/main.css',
        '/dist/assets/letters-A.css',
      ])
    })
  })

  describe('#getScriptTags', () => {
    it('should return required chunks script and module script tags without async', () => {
      const tags = extractor.getScriptTags()
      expect(tags).toBe(
        [
          '<script id="__LOADABLE_REQUIRED_CHUNKS__" type="application/json">[]</script>',
          '<script type="module" data-chunk="_vendor.js" src="/dist/assets/vendor.js"></script>',
          '<script type="module" data-chunk="src/main.tsx" src="/dist/assets/main.js"></script>',
        ].join('\n'),
      )
      expect(tags).not.toContain(' async')
    })

    it('should use namespaced required chunks id when namespace is set', () => {
      const testExtractor = new ChunkExtractor({
        namespace: 'testapp',
        manifest: typedManifest,
        entrypoints: 'src/main.tsx',
        publicPath: '/dist/',
      })
      expect(testExtractor.getScriptTags()).toBe(
        [
          '<script id="testapp__LOADABLE_REQUIRED_CHUNKS__" type="application/json">[]</script>',
          '<script type="module" data-chunk="_vendor.js" src="/dist/assets/vendor.js"></script>',
          '<script type="module" data-chunk="src/main.tsx" src="/dist/assets/main.js"></script>',
        ].join('\n'),
      )
    })

    it('should include referenced chunks and deduplicate shared imports', () => {
      extractor.addChunk('src/letters/A.tsx')
      expect(extractor.getScriptTags()).toBe(
        [
          '<script id="__LOADABLE_REQUIRED_CHUNKS__" type="application/json">["src/letters/A.tsx"]</script>',
          '<script type="module" data-chunk="_vendor.js" src="/dist/assets/vendor.js"></script>',
          '<script type="module" data-chunk="src/main.tsx" src="/dist/assets/main.js"></script>',
          '<script type="module" data-chunk="src/letters/A.tsx" src="/dist/assets/letters-A.js"></script>',
        ].join('\n'),
      )
    })

    it('should allow query params in chunk asset filenames', () => {
      extractor.addChunk('src/letters/E.tsx')
      expect(extractor.getScriptTags()).toContain(
        '<script type="module" data-chunk="src/letters/E.tsx" src="/dist/assets/letters-E.js?param"></script>',
      )
    })

    it('should not duplicate type="module" or overwrite type="application/json" when passed in extraProps', () => {
      const tags = extractor.getScriptTags({ type: 'module' })
      expect(tags).toContain(
        '<script id="__LOADABLE_REQUIRED_CHUNKS__" type="application/json">[]</script>',
      )
      expect(tags).toContain(
        '<script type="module" data-chunk="src/main.tsx" src="/dist/assets/main.js"></script>',
      )
      expect(tags).not.toContain('type="module" type="module"')
      expect(tags).not.toContain('type="application/json" type="module"')
    })

    it('should add integrity if available in manifest', () => {
      const manifestWithIntegrity: ViteManifest = {
        ...typedManifest,
        'src/main.tsx': {
          ...typedManifest['src/main.tsx']!,
          integrity: 'sha384-main-hash',
        },
      }
      const testExtractor = new ChunkExtractor({
        manifest: manifestWithIntegrity,
        entrypoints: 'src/main.tsx',
        publicPath: '/dist/',
      })
      const tags = testExtractor.getScriptTags({ crossorigin: 'anonymous' })
      expect(tags).toContain(
        '<script type="module" data-chunk="src/main.tsx" src="/dist/assets/main.js" integrity="sha384-main-hash" crossorigin="anonymous"></script>',
      )
    })

    it('should add extra props if specified - object argument', () => {
      extractor.addChunk('src/letters/A.tsx')
      expect(extractor.getScriptTags({ nonce: 'testnonce' })).toBe(
        [
          '<script id="__LOADABLE_REQUIRED_CHUNKS__" type="application/json" nonce="testnonce">["src/letters/A.tsx"]</script>',
          '<script type="module" data-chunk="_vendor.js" src="/dist/assets/vendor.js" nonce="testnonce"></script>',
          '<script type="module" data-chunk="src/main.tsx" src="/dist/assets/main.js" nonce="testnonce"></script>',
          '<script type="module" data-chunk="src/letters/A.tsx" src="/dist/assets/letters-A.js" nonce="testnonce"></script>',
        ].join('\n'),
      )
    })

    it('should add extra props if specified - function argument', () => {
      extractor.addChunk('src/letters/A.tsx')
      expect(
        extractor.getScriptTags(asset => ({
          nonce: asset ? asset.chunk : 'anonymous',
        })),
      ).toBe(
        [
          '<script id="__LOADABLE_REQUIRED_CHUNKS__" type="application/json" nonce="anonymous">["src/letters/A.tsx"]</script>',
          '<script type="module" data-chunk="_vendor.js" src="/dist/assets/vendor.js" nonce="_vendor.js"></script>',
          '<script type="module" data-chunk="src/main.tsx" src="/dist/assets/main.js" nonce="src/main.tsx"></script>',
          '<script type="module" data-chunk="src/letters/A.tsx" src="/dist/assets/letters-A.js" nonce="src/letters/A.tsx"></script>',
        ].join('\n'),
      )
    })
  })

  describe('#getScriptElements', () => {
    it('should return React script elements with type="module" and without async', () => {
      const elements = extractor.getScriptElements()
      const html = renderToStaticMarkup(<>{elements}</>)
      expect(html).toBe(
        [
          '<script id="__LOADABLE_REQUIRED_CHUNKS__" type="application/json">[]</script>',
          '<script type="module" data-chunk="_vendor.js" src="/dist/assets/vendor.js"></script>',
          '<script type="module" data-chunk="src/main.tsx" src="/dist/assets/main.js"></script>',
        ].join(''),
      )
    })

    it('should support namespaced id, referenced chunks, and extraProps object/function', () => {
      const testExtractor = new ChunkExtractor({
        namespace: 'testapp',
        manifest: typedManifest,
        entrypoints: 'src/main.tsx',
        publicPath: 'https://cdn.example.org/v1.1.0/',
      })
      testExtractor.addChunk('src/letters/A.tsx')
      const elements = testExtractor.getScriptElements(asset => ({
        nonce: asset ? asset.chunk : 'anonymous',
      }))
      const html = renderToStaticMarkup(<>{elements}</>)
      expect(html).toContain('id="testapp__LOADABLE_REQUIRED_CHUNKS__')
      expect(html).toContain('nonce="anonymous"')
      expect(html).toContain('src="https://cdn.example.org/v1.1.0/assets/letters-A.js"')
      expect(html).toContain('nonce="src/letters/A.tsx"')
    })
  })

  describe('#getStyleTags', () => {
    it('should return main and dependency style tags in topological order', () => {
      expect(extractor.getStyleTags()).toBe(
        [
          '<link data-chunk="_vendor.js" rel="stylesheet" href="/dist/assets/vendor.css">',
          '<link data-chunk="src/main.tsx" rel="stylesheet" href="/dist/assets/main.css">',
        ].join('\n'),
      )
    })

    it('should return other chunks if referenced', () => {
      extractor.addChunk('src/letters/A.tsx')
      expect(extractor.getStyleTags()).toBe(
        [
          '<link data-chunk="_vendor.js" rel="stylesheet" href="/dist/assets/vendor.css">',
          '<link data-chunk="src/main.tsx" rel="stylesheet" href="/dist/assets/main.css">',
          '<link data-chunk="src/letters/A.tsx" rel="stylesheet" href="/dist/assets/letters-A.css">',
        ].join('\n'),
      )
    })

    it('should allow query params in style filenames', () => {
      extractor.addChunk('src/letters/E.tsx')
      expect(extractor.getStyleTags()).toContain(
        '<link data-chunk="src/letters/E.tsx" rel="stylesheet" href="/dist/assets/letters-E.css?param">',
      )
    })

    it('should add extraProps if specified - object and function arguments', () => {
      extractor.addChunk('src/letters/A.tsx')
      expect(extractor.getStyleTags({ nonce: 'testnonce' })).toContain(
        '<link data-chunk="src/letters/A.tsx" rel="stylesheet" href="/dist/assets/letters-A.css" nonce="testnonce">',
      )
      expect(
        extractor.getStyleTags(asset => ({
          nonce: asset ? asset.chunk : 'anonymous',
        })),
      ).toContain(
        '<link data-chunk="src/letters/A.tsx" rel="stylesheet" href="/dist/assets/letters-A.css" nonce="src/letters/A.tsx">',
      )
    })
  })

  describe('#getStyleElements', () => {
    it('should return style link elements with optional extraProps', () => {
      extractor.addChunk('src/letters/A.tsx')
      const html = renderToStaticMarkup(
        <>{extractor.getStyleElements(asset => ({ nonce: asset?.chunk }))}</>,
      )
      expect(html).toContain('href="/dist/assets/vendor.css"')
      expect(html).toContain('href="/dist/assets/main.css"')
      expect(html).toContain('href="/dist/assets/letters-A.css"')
      expect(html).toContain('nonce="src/letters/A.tsx"')
    })
  })

  describe('#getInlineStyleTags & #getInlineStyleElements & #getCssString', () => {
    it('should return inline style tags as a promise', async () => {
      extractor.addChunk('src/letters/A.tsx')
      const data = await extractor.getInlineStyleTags({ nonce: 'testnonce' })
      expect(data).toContain('<style type="text/css" data-chunk="_vendor.js" nonce="testnonce">')
      expect(data).toContain('/* Vendor CSS */')
      expect(data).toContain('/* Main CSS */')
      expect(data).toContain('/* A CSS */')
    })

    it('should return inline style React elements as a promise', async () => {
      extractor.addChunk('src/letters/A.tsx')
      const elements = await extractor.getInlineStyleElements()
      expect(elements).toHaveLength(3)
      const html = renderToStaticMarkup(<>{elements}</>)
      expect(html).toContain('/* Vendor CSS */')
      expect(html).toContain('/* Main CSS */')
      expect(html).toContain('/* A CSS */')
    })

    it('should return concatenated CSS string and support custom inputFileSystem', async () => {
      extractor.addChunk('src/letters/A.tsx')
      const css = await extractor.getCssString()
      expect(css).toContain('/* Vendor CSS */')
      expect(css).toContain('/* Main CSS */')
      expect(css).toContain('/* A CSS */')

      const customReadFile = vi.fn(
        (
          _file: string,
          _encoding: BufferEncoding,
          callback: (err: NodeJS.ErrnoException | null, data: string) => void,
        ) => callback(null, 'foo\n'),
      )
      extractor.inputFileSystem = {
        readFileSync: vi.fn(() => ''),
        readFile: customReadFile,
      }
      const customCss = await extractor.getCssString()
      expect(customReadFile).toHaveBeenCalledTimes(3)
      expect(customCss).toBe('foo\n\nfoo\n\nfoo\n')
    })
  })

  describe('#getPreAssets & #getLinkTags & #getLinkElements', () => {
    it('should return preload assets with styles before scripts via getPreAssets', () => {
      extractor.addChunk('src/letters/A.tsx')
      const preAssets = extractor.getPreAssets()
      expect(preAssets.map(a => `${a.scriptType}:${a.linkType}:${a.url}`)).toEqual([
        'style:preload:/dist/assets/vendor.css',
        'style:preload:/dist/assets/main.css',
        'style:preload:/dist/assets/letters-A.css',
        'script:modulepreload:/dist/assets/vendor.js',
        'script:modulepreload:/dist/assets/main.js',
        'script:modulepreload:/dist/assets/letters-A.js',
      ])
    })

    it('should emit preload links for CSS first, followed by modulepreload links for scripts', () => {
      extractor.addChunk('src/letters/A.tsx')
      expect(extractor.getLinkTags()).toBe(
        [
          '<link data-chunk="_vendor.js" rel="preload" as="style" href="/dist/assets/vendor.css">',
          '<link data-chunk="src/main.tsx" rel="preload" as="style" href="/dist/assets/main.css">',
          '<link data-chunk="src/letters/A.tsx" rel="preload" as="style" href="/dist/assets/letters-A.css">',
          '<link data-chunk="_vendor.js" rel="modulepreload" href="/dist/assets/vendor.js">',
          '<link data-chunk="src/main.tsx" rel="modulepreload" href="/dist/assets/main.js">',
          '<link data-chunk="src/letters/A.tsx" rel="modulepreload" href="/dist/assets/letters-A.js">',
        ].join('\n'),
      )
    })

    it('should support extraProps object and function on link tags and elements', () => {
      extractor.addChunk('src/letters/A.tsx')
      expect(extractor.getLinkTags({ nonce: 'testnonce' })).toContain(
        '<link data-chunk="src/letters/A.tsx" rel="modulepreload" href="/dist/assets/letters-A.js" nonce="testnonce">',
      )
      const elements = extractor.getLinkElements(asset => ({
        nonce: asset ? asset.chunk : 'anonymous',
      }))
      const html = renderToStaticMarkup(<>{elements}</>)
      expect(html).toContain('rel="preload" as="style" href="/dist/assets/letters-A.css"')
      expect(html).toContain('rel="modulepreload" href="/dist/assets/letters-A.js"')
      expect(html).toContain('nonce="src/letters/A.tsx"')
    })
  })

  describe('#getEntrypointPath', () => {
    it('should resolve output file path of the first entrypoint', () => {
      expect(extractor.getEntrypointPath()).toBe(path.join(distDir, 'assets/main.js'))
    })
  })

  describe('#collectChunks with streaming SSR (renderToPipeableStream)', () => {
    it('collects chunks during renderToPipeableStream and resolves tags at onShellReady', async () => {
      const ModA = { default: () => <span>Letter A</span> }
      const LetterA = loadable({
        id: 'src/letters/A.tsx',
        chunkName: () => 'src/letters/A.tsx',
        resolve: () => 'src/letters/A.tsx',
        requireAsync: async () => ModA,
        requireSync: () => ModA,
        isReady: () => true,
      })

      const jsx = extractor.collectChunks(
        <div>
          <LetterA />
        </div>,
      )

      const { html, styleTags, scriptTags } = await new Promise<{
        html: string
        styleTags: string
        scriptTags: string
      }>((resolve, reject) => {
        const stream = new PassThrough()
        let collectedHtml = ''
        let capturedStyles = ''
        let capturedScripts = ''
        stream.on('data', chunk => {
          collectedHtml += chunk.toString('utf8')
        })
        stream.on('end', () => {
          resolve({ html: collectedHtml, styleTags: capturedStyles, scriptTags: capturedScripts })
        })
        stream.on('error', reject)

        const { pipe } = renderToPipeableStream(jsx, {
          onShellReady() {
            capturedStyles = extractor.getStyleTags()
            capturedScripts = extractor.getScriptTags()
            pipe(stream)
          },
          onShellError: reject,
          onError: reject,
        })
      })

      expect(html).toContain('<span>Letter A</span>')
      expect(styleTags).toContain('/dist/assets/vendor.css')
      expect(styleTags).toContain('/dist/assets/main.css')
      expect(styleTags).toContain('/dist/assets/letters-A.css')
      expect(scriptTags).toContain('["src/letters/A.tsx"]')
      expect(scriptTags).toContain('/dist/assets/letters-A.js')
    })
  })
})

describe('#edge cases', () => {
  const createExtractor = (): ChunkExtractor =>
    new ChunkExtractor({
      manifest: typedManifest,
      entrypoints: 'src/main.tsx',
      publicPath: '/dist/',
      outputPath: distDir,
    })

  it('should throw an invariant error when no manifest is provided', () => {
    expect(() => new ChunkExtractor()).toThrowError(
      /ChunkExtractor requires manifest, manifestFile, stats, or statsFile/,
    )
  })

  it('should handle circular imports without infinite recursion and deduplicate assets', () => {
    const circularManifest: ViteManifest = {
      'src/entry.tsx': {
        file: 'assets/entry.js',
        name: 'entry',
        src: 'src/entry.tsx',
        isEntry: true,
        imports: ['src/a.tsx'],
      },
      'src/a.tsx': {
        file: 'assets/a.js',
        name: 'a',
        src: 'src/a.tsx',
        imports: ['src/b.tsx'],
      },
      'src/b.tsx': {
        file: 'assets/b.js',
        name: 'b',
        src: 'src/b.tsx',
        imports: ['src/a.tsx', 'src/entry.tsx'],
      },
    }

    const circularExtractor = new ChunkExtractor({
      manifest: circularManifest,
      entrypoints: ['src/entry.tsx', 'src/a.tsx'],
      publicPath: '/',
    })

    const scripts = circularExtractor.getMainAssets('script')
    expect(scripts.map(asset => asset.url)).toEqual([
      '/assets/b.js',
      '/assets/a.js',
      '/assets/entry.js',
    ])
    expect(new Set(scripts.map(asset => asset.url)).size).toBe(scripts.length)
  })

  it('should skip missing or inlined chunks while preserving required chunk ids', () => {
    const partialManifest: ViteManifest = {
      'src/main.tsx': {
        file: 'assets/main.js',
        name: 'main',
        src: 'src/main.tsx',
        isEntry: true,
      },
      'src/inline.tsx': {
        file: '',
        name: 'inline',
        src: 'src/inline.tsx',
        isDynamicEntry: true,
      },
    }

    const partialExtractor = new ChunkExtractor({
      manifest: partialManifest,
      entrypoints: 'src/main.tsx',
      publicPath: '/dist/',
      outputPath: distDir,
    })

    partialExtractor.addChunk('src/inline.tsx')
    partialExtractor.addChunk('src/missing.tsx')

    expect(partialExtractor.getScriptTags()).toBe(
      [
        '<script id="__LOADABLE_REQUIRED_CHUNKS__" type="application/json">["src/inline.tsx","src/missing.tsx"]</script>',
        '<script type="module" data-chunk="src/main.tsx" src="/dist/assets/main.js"></script>',
      ].join('\n'),
    )
    expect(partialExtractor.getStyleTags()).toBe('')
    expect(partialExtractor.getLinkTags()).toBe(
      '<link data-chunk="src/main.tsx" rel="modulepreload" href="/dist/assets/main.js">',
    )
  })

  it('should infer outputPath from a manifestFile inside .vite', () => {
    const nestedManifestFile = path.resolve(distDir, '.vite', 'manifest.json')
    const viteExtractor = new ChunkExtractor({
      manifestFile: nestedManifestFile,
      inputFileSystem: {
        readFileSync: vi.fn(() => JSON.stringify(typedManifest)),
        readFile: vi.fn(),
      },
    })

    expect(viteExtractor.outputPath).toBe(distDir)
    expect(viteExtractor.getEntrypointPath()).toBe(path.join(distDir, 'assets/main.js'))
  })

  it('should preserve required JSON type and module script type with a type extraProp', () => {
    const edgeExtractor = createExtractor()
    const html = renderToStaticMarkup(<>{edgeExtractor.getScriptElements({ type: 'module' })}</>)

    expect(html).toContain(
      '<script id="__LOADABLE_REQUIRED_CHUNKS__" type="application/json">[]</script>',
    )
    expect(html).toContain(
      '<script type="module" data-chunk="src/main.tsx" src="/dist/assets/main.js"></script>',
    )
    expect(html).not.toContain('type="module" type="module"')
  })

  it('should render boolean true and omit false or undefined extraProps in HTML tags', () => {
    const edgeExtractor = createExtractor()
    const scriptTags = edgeExtractor.getScriptTags({
      'data-enabled': true,
      'data-auto': false,
      nonce: undefined,
    })
    expect(scriptTags).toContain(
      '<script id="__LOADABLE_REQUIRED_CHUNKS__" type="application/json" data-enabled>[]</script>',
    )
    expect(scriptTags).toContain(
      '<script type="module" data-chunk="src/main.tsx" src="/dist/assets/main.js" data-enabled></script>',
    )
    expect(scriptTags).not.toContain('data-auto')
    expect(scriptTags).not.toContain('nonce')

    const styleTags = edgeExtractor.getStyleTags({ 'data-enabled': true, 'data-auto': false })
    expect(styleTags).toContain('/dist/assets/vendor.css" data-enabled>')
    expect(styleTags).not.toContain('data-auto')
  })

  it('should throw an invariant error when entrypoint is missing from the manifest', () => {
    const edgeExtractor = createExtractor()
    expect(() => edgeExtractor.getEntrypointPath('src/unknown.tsx')).toThrowError(
      /asset not found for entrypoint "src\/unknown.tsx"/,
    )
  })

  it('should cache main assets, invalidate on addChunk, and protect the cache from mutation', () => {
    const cachedExtractor = createExtractor()

    const initialScripts = cachedExtractor.getMainAssets('script')
    expect(initialScripts.map(asset => asset.url)).toEqual([
      '/dist/assets/vendor.js',
      '/dist/assets/main.js',
    ])

    const initialStyleTags = cachedExtractor.getStyleTags()
    const initialScriptTags = cachedExtractor.getScriptTags()
    const initialLinkTags = cachedExtractor.getLinkTags()

    expect(cachedExtractor.getStyleTags()).toBe(initialStyleTags)
    expect(cachedExtractor.getScriptTags()).toBe(initialScriptTags)
    expect(cachedExtractor.getLinkTags()).toBe(initialLinkTags)

    const mutableAssets = cachedExtractor.getMainAssets()
    mutableAssets.push({
      filename: 'assets/corrupt.js',
      integrity: null,
      scriptType: 'script',
      chunk: 'corrupt',
      url: '/dist/assets/corrupt.js',
      path: path.join(distDir, 'assets/corrupt.js'),
      type: 'mainAsset',
      linkType: 'modulepreload',
    })

    expect(cachedExtractor.getMainAssets().map(asset => asset.url)).toEqual([
      '/dist/assets/vendor.js',
      '/dist/assets/vendor.css',
      '/dist/assets/main.js',
      '/dist/assets/main.css',
    ])

    cachedExtractor.addChunk('src/letters/A.tsx')

    const styleTagsAfterAdd = cachedExtractor.getStyleTags()
    const scriptTagsAfterAdd = cachedExtractor.getScriptTags()

    expect(styleTagsAfterAdd).toContain('/dist/assets/letters-A.css')
    expect(scriptTagsAfterAdd).toContain('/dist/assets/letters-A.js')
    expect(scriptTagsAfterAdd).toContain('["src/letters/A.tsx"]')
    expect(cachedExtractor.getMainAssets('script').map(asset => asset.url)).toContain(
      '/dist/assets/letters-A.js',
    )
  })

  it('should prefer isEntry chunks by name and share the manifest index across extractors', () => {
    const sharedManifest: ViteManifest = {
      'src/shared-non-entry.tsx': {
        file: 'assets/shared-non-entry.js',
        name: 'shared',
        src: 'src/shared-non-entry.tsx',
        isDynamicEntry: true,
      },
      'src/shared-entry.tsx': {
        file: 'assets/shared-entry.js',
        name: 'shared',
        src: 'src/shared-entry.tsx',
        isEntry: true,
      },
    }

    const firstExtractor = new ChunkExtractor({
      manifest: sharedManifest,
      entrypoints: 'shared',
      publicPath: '/dist/',
      outputPath: distDir,
    })
    const secondExtractor = new ChunkExtractor({
      manifest: sharedManifest,
      entrypoints: 'shared',
      publicPath: '/dist/',
      outputPath: distDir,
    })

    const expectedUrls = ['/dist/assets/shared-entry.js']

    expect(firstExtractor.getMainAssets('script').map(asset => asset.url)).toEqual(expectedUrls)
    expect(secondExtractor.getMainAssets('script').map(asset => asset.url)).toEqual(expectedUrls)
    expect(firstExtractor.getEntrypointPath()).toBe(
      path.join(distDir, 'assets/shared-entry.js'),
    )
    expect(secondExtractor.getEntrypointPath('src/shared-non-entry.tsx')).toBe(
      path.join(distDir, 'assets/shared-non-entry.js'),
    )
  })
})
