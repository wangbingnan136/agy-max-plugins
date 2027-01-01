#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { CORE_DIR, corePath } from './core-path.mjs';

function main() {
  const args = process.argv.slice(2);
  const scopeNote = '[agy-max-plugins] 检查范围：验证 Antigravity 源码补丁与核心/可选绑定特征；compat-rules.json 的热更新 DOM 选择器只在运行时叠加，本命令不会验证它们是否命中当前页面 DOM。';

  const script = corePath('scripts/check-compat.mjs');
  let scriptAvailable = false;
  try {
    scriptAvailable = existsSync(script) && statSync(script).isFile();
  } catch {}
  if (!scriptAvailable) {
    console.error(`[agy-max-plugins] check:compat 无法运行：当前核心 ${CORE_DIR} 缺少 scripts/check-compat.mjs（正式版 v1.6.7 未提供）。请更新核心，或用 AGY_MAX_CORE_DIR 指向包含该脚本的新版核心检出。`);
    process.exitCode = 2;
    return;
  }

  if (!args.includes('--json')) console.error(scopeNote);
  const res = spawnSync(process.execPath, [script, ...args], { stdio: 'inherit' });
  if (res.error) {
    console.error(`[agy-max-plugins] check:compat 启动核心体检脚本失败：${res.error.message}`);
    process.exitCode = 2;
    return;
  }
  if (res.signal) {
    console.error(`[agy-max-plugins] check:compat 被信号 ${res.signal} 中断。`);
    process.exitCode = 1;
    return;
  }
  // Assign exitCode so buffered stdout/stderr pipes finish flushing naturally.
  process.exitCode = res.status ?? 1;
}

main();
