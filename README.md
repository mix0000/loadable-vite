# @loadable-vite

A standalone, **ESM-only**, **Vite 8** port of [`gregberge/loadable-components`](https://github.com/gregberge/loadable-components) providing a 1:1 compatible public API for React code-splitting and synchronous SSR hydration without Webpack or Babel.

## Credits & Upstream Attribution

This project is a Vite 8 port/adaptation of [`@loadable/component`](https://github.com/gregberge/loadable-components), originally created by **Greg Bergé**.
If this library helps you, please consider supporting the original author via [GitHub Sponsors](https://github.com/sponsors/gregberge).

## Packages

| Package | Replaces | Description |
|---|---|---|
| `@loadable-vite/component` | `@loadable/component` + `@types/loadable__component` | `loadable`, `loadable.lib`, `lazy`, `lazy.lib`, `loadableReady` (ESM registry + fixed-point nested chunk hydration) |
| `@loadable-vite/server` | `@loadable/server` + `@types/loadable__server` | `ChunkExtractor` and `ChunkExtractorManager` powered by Vite's `manifest.json` |
| `@loadable-vite/plugin` | `@loadable/babel-plugin` + `@loadable/webpack-plugin` | Vite 8 Oxc AST transform plugin (browser & SSR modes) + manifest build integration |

## Requirements

- Node.js >= 22
- Vite 8 (Rolldown / Oxc)
- React 18 or 19
- ESM only (`"type": "module"`)

## Development

```bash
npm install
npm run typecheck
npm test
npm run build
```
