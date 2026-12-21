import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { createHdImagePasteStore } from '../plugins/chat-flow/hd-image-paste-store.mjs';
import { createOversizedPasteStore } from '../plugins/chat-flow/oversized-paste-store.mjs';
import { createPriorityStore } from '../plugins/workspace-nav/lib/priority.mjs';
import { isValidConversationId } from '../plugins/workspace-nav/lib/transcript-search.mjs';

const VALID = 'rc~abc~def';
const INVALID = ['~abc', 'a/b', '..'];

test('conversation ID validators accept Remote Control rc~ IDs and reject unsafe IDs', () => {
  assert.equal(isValidConversationId(VALID), true);
  assert.equal(isValidConversationId('a'.repeat(128)), true);
  assert.equal(isValidConversationId('a'.repeat(129)), false);
  for (const id of INVALID) assert.equal(isValidConversationId(id), false, id);

  const dir = mkdtempSync(join(tmpdir(), 'agy-rc-id-'));
  try {
    const hd = createHdImagePasteStore(join(dir, 'hd'));
    const oversized = createOversizedPasteStore(join(dir, 'paste'));
    const priority = createPriorityStore(join(dir, 'priority'));
    assert.doesNotThrow(() => hd.begin({ conversationId: VALID, mimeType: 'image/png', width: 2048, height: 2048, totalSize: 16 }, { clientId: 'c1' }));
    assert.doesNotThrow(() => oversized.begin({ conversationId: VALID, totalSize: 16 }, { clientId: 'c1' }));
    for (const id of INVALID) {
      assert.throws(() => hd.begin({ conversationId: id, mimeType: 'image/png', width: 2048, height: 2048, totalSize: 16 }, { clientId: 'c2' }), /会话标识无效/, id);
      assert.throws(() => oversized.begin({ conversationId: id, totalSize: 16 }, { clientId: 'c2' }), /会话标识无效/, id);
    }
    const saved = priority.save('local', {
      entries: [VALID, ...INVALID].map(id => [id, { attentionState: 'unread' }])
    });
    assert.deepEqual(saved.entries.map(([id]) => id), [VALID]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function loadExtractor(rel) {
  const source = readFileSync(new URL(rel, import.meta.url), 'utf8');
  const start = source.indexOf('const SAFE_CONVERSATION_ID_RE');
  assert.notEqual(start, -1, `${rel} missing SAFE_CONVERSATION_ID_RE`);
  const fnStart = source.indexOf('const extractConversationIdFromPath', start);
  assert.notEqual(fnStart, -1, `${rel} missing extractConversationIdFromPath`);
  const braceStart = source.indexOf('{', source.indexOf('=>', fnStart));
  let depth = 0;
  let i = braceStart;
  for (; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) { i++; break; }
  }
  const code = `${source.slice(start, i)};\nextractConversationIdFromPath;`;
  return vm.runInNewContext(code);
}

for (const rel of [
  '../plugins/chat-flow/native-chat-flow-ui.js',
  '../plugins/chat-flow/native-chat-tree.js',
  '../plugins/chat-flow/prism-workbench.js',
  '../plugins/telemetry/telemetry-client.js'
]) {
  test(`path helper parses conversation IDs in ${rel.split('/').pop()}`, () => {
    const extract = loadExtractor(rel);
    assert.equal(extract('/c/rc~a~b'), 'rc~a~b');
    assert.equal(extract('/c/rc%7Ea%7Eb'), 'rc~a~b');
    assert.equal(extract('/c/id1+id2'), 'id1');
    assert.equal(extract('/c/id1+id2?x=1#y'), 'id1');
    assert.equal(extract('/c/rc~a~b/child'), 'rc~a~b');
    assert.equal(extract('/c/%E0%A4%A'), '');
    assert.equal(extract('/c/~abc'), '');
    assert.equal(extract('/c/id1+'), '');
    assert.equal(extract('/c/'), '');
    assert.equal(extract('/other'), '');
    assert.equal(extract(undefined), '');
    assert.equal(extract('/c/id1+id2', { allowComposite: false }), '');
  });
}
