import { existsSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Where tests find the core: AGY_MAX_CORE_DIR, else a sibling agy-max checkout, else the core installed as a dev
// dependency (`npm i -D github:wangbingnan136/agy-max#v<version>`), so this repository can be tested on its own.
const sibling = fileURLToPath(new URL('../../agy-max/', import.meta.url));
const installed = fileURLToPath(new URL('../node_modules/agy-max/', import.meta.url));
const selected = process.env.AGY_MAX_CORE_DIR
  ? resolve(process.env.AGY_MAX_CORE_DIR)
  : existsSync(resolve(sibling, 'packages/core/catalog.mjs')) || !existsSync(resolve(installed, 'packages/core/catalog.mjs')) ? sibling : installed;

// Keep the loader and Node's relative imports on the same ESM instance (e.g. /tmp on macOS).
export const CORE_DIR = existsSync(selected) ? realpathSync.native(selected) : selected;
export const corePath = (...parts) => resolve(CORE_DIR, ...parts);
export const coreUrl = rel => pathToFileURL(corePath(rel));
