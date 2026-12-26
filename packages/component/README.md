# @loadable-vite/component

React code splitting made easy for Vite 8 — an ESM-only port of [`@loadable/component`](https://github.com/gregberge/loadable-components).

## Install

```bash
npm install @loadable-vite/component
```

## Usage

```tsx
import loadable, { loadableReady } from '@loadable-vite/component'
import { hydrateRoot } from 'react-dom/client'

const OtherComponent = loadable(() => import('./OtherComponent'))

loadableReady(() => {
  hydrateRoot(document.getElementById('root')!, <App />)
})
```

## Requirements

- Node.js >= 22
- React 18 or 19
- Vite 8 (with `@loadable-vite/plugin`)

## Credits & License

Ported from [`gregberge/loadable-components`](https://github.com/gregberge/loadable-components) by Greg Bergé.

MIT
