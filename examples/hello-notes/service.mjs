import { join } from 'node:path';
import { readJsonFile, writeAtomicFile } from '@agy-max/core/settings.mjs';

export const NOTES_FILE = 'hello-notes.json';
const CONVERSATION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const MAX_NOTE = 4000;

// Called each time the plugin is loaded. Everything registered through `scope` is released when it unloads.
export function registerModule(scope, ctx) {
  const path = join(ctx.dataDir, NOTES_FILE);
  const read = () => {
    try { const data = readJsonFile(path); return data && typeof data === 'object' && !Array.isArray(data) ? data : {}; }
    catch { return {}; }
  };
  scope.registerRpc(ctx.moduleId, 'hello-notes.', request => {
    // Input from the window is untrusted: check it before touching disk.
    if (!CONVERSATION_ID_RE.test(String(request.conversationId || ''))) throw new Error('会话标识无效');
    if (request.method === 'hello-notes.get') return { note: String(read()[request.conversationId] || '') };
    if (request.method === 'hello-notes.save') {
      const note = String(request.note ?? '').slice(0, MAX_NOTE);
      const notes = read();
      if (note) notes[request.conversationId] = note;
      else delete notes[request.conversationId];
      writeAtomicFile(path, JSON.stringify(notes, null, 2) + '\n', 0o600);
      return { ok: true };
    }
    throw new Error('不支持的操作');
  });
}

// Optional: undo what the plugin set up outside Max. Declared dataFiles are deleted by the core on purge.
export function uninstallModule() {
  return {};
}
