# @loadable-vite/server

Server-side rendering chunk extraction for Vite 8 — an ESM-only port of [`@loadable/server`](https://github.com/gregberge/loadable-components).

## Install

```bash
npm install @loadable-vite/server @loadable-vite/component
```

## Usage

```tsx
import path from 'node:path'
import { renderToString } from 'react-dom/server'
import { ChunkExtractor } from '@loadable-vite/server'

const extractor = new ChunkExtractor({
  manifestFile: path.resolve('dist/client/.vite/manifest.json'),
})

const html = renderToString(extractor.collectChunks(<App />))
const scriptTags = extractor.getScriptTags()
const styleTags = extractor.getStyleTags()
```

## Requirements

- Node.js >= 22
- React 18 or 19
- `@loadable-vite/component`

## Credits & License

Ported from [`gregberge/loadable-components`](https://github.com/gregberge/loadable-components) by Greg Bergé.

MIT
