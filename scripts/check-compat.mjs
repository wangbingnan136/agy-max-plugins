#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { corePath } from './core-path.mjs';

const script = corePath('scripts/check-compat.mjs');
const res = spawnSync(process.execPath, [script, ...process.argv.slice(2)], { stdio: 'inherit' });
process.exit(res.status ?? 1);
