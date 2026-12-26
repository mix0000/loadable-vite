# @loadable-vite/plugin

Vite 8 Oxc transform and manifest plugin for `@loadable-vite` (replaces `@loadable/babel-plugin` and `@loadable/webpack-plugin`).

## Install

```bash
npm install -D @loadable-vite/plugin
```

## Usage

```ts
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import loadableVitePlugin from '@loadable-vite/plugin'

export default defineConfig({
  plugins: [react(), loadableVitePlugin()],
})
```

## Requirements

- Node.js >= 22
- Vite 8

## Credits & License

Ported from [`gregberge/loadable-components`](https://github.com/gregberge/loadable-components) by Greg Bergé.

MIT
