import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { CORE_DIR } from '../../scripts/core-path.mjs';

const nativeClientSource = readFileSync(join(CORE_DIR, 'lib', 'native-client.js'), 'utf8');
const pluginSource = readFileSync(join(import.meta.dirname, 'native-telemetry-core.js'), 'utf8');
const boot = context => { vm.runInContext(nativeClientSource, context); vm.runInContext(pluginSource, context); return context.__agyNativeAdapter; };

test('shared native media hook keeps paste and drop on the native attachment path', async () => {
  const attached = [], pasted = [], transformed = [];
  const native = { handleMediaFiles: files => attached.push(Array.from(files)), handleMediaPaste: item => pasted.push(item) };
  const originalHook = () => native;
  const allowed = new Map([['image/png', true], ['image/webp', true]]);
  const image = { type: 'image/png' }, replacement = { type: 'image/webp' }, extra = { type: 'text/plain' };
  const folder = { webkitGetAsEntry: () => ({ isDirectory: true }) };
  const imageItem = { getAsFile: () => image }, textItem = { getAsFile: () => extra };
  const context = vm.createContext({
    composerMediaHook: originalHook,
    __agyNativeBindings: { names: { composerMediaHandler: 'composerMediaHook' } },
    __agyInlineImages: { async compactAttachment(file, _options, mime) { transformed.push(file); assert.equal(mime, allowed); return replacement; } }
  });
  boot(context);
  const handlers = context.composerMediaHook(null, 4, false, null, 5, allowed);
  await handlers.handleMediaPaste(imageItem);
  assert.deepEqual(pasted, [imageItem]);
  context.__agyNativeAdapter.setImageCompact(true);
  await handlers.handleMediaPaste(imageItem);
  await handlers.handleMediaPaste(textItem);
  await handlers.handleMediaPaste(folder);
  await handlers.handleMediaFiles([image, extra]);
  context.__agyNativeAdapter.setImageCompact(false);
  await handlers.handleMediaPaste(imageItem);
  assert.deepEqual(attached, [[replacement], [replacement, extra]]);
  assert.deepEqual(pasted, [imageItem, textItem, folder, imageItem]);
  assert.deepEqual(transformed, [image, image]);
  context.__agyNativeAdapter.dispose();
  assert.equal(context.composerMediaHook, originalHook);
});



test('array return from 2.39 getSlashCommands resolves /compact through sendBackgroundCompact',async()=>{
  const sentMessages=[];
  const convService={
    forkConversation(){},
    async getSlashCommands(){return [{info:{name:'compact',type:1,icon:'collapse_all'}}];},
    async sendUserCascadeMessage(req){sentMessages.push(req);}
  };
  const reduxState={trajectorySummaries:{summaries:{'main-1':{lastModifiedTime:{seconds:10},annotations:{lastUserViewTime:{seconds:10}}}}}};
  const storeObj={getState:()=>reduxState,dispatch(){}};
  const root={'__reactFiber$x':{tag:10,type:{},memoizedProps:{value:{store:storeObj}},return:{tag:10,type:{},memoizedProps:{value:convService},return:null}}};
  const context=vm.createContext({
    document:{querySelector:()=>root,querySelectorAll:()=>[]},
    I:{CascadeConfigSchema:{},TextOrScopeItemSchema:{},ContextScopeItemSchema:{},SlashCommandScopeItemSchema:{},SlashCommandInfoSchema:{}},
    tc:(_,v)=>v,Wb:(_,v)=>v
  });
  const adapter=boot(context);
  const compactRes=await adapter.sendBackgroundCompact('main-1');
  assert.equal(compactRes.ok,true);
  assert.equal(sentMessages.length,1);
  assert.equal(sentMessages[0].items[0].chunk.value.scopeItem.value.info.name,'compact');
});
