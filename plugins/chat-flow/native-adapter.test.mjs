import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { CORE_DIR } from '../../scripts/core-path.mjs';

const nativeClientSource = readFileSync(join(CORE_DIR, 'lib', 'native-client.js'), 'utf8');
const pluginSource = readFileSync(join(import.meta.dirname, 'native-chat-flow-core.js'), 'utf8');
const boot = context => { vm.runInContext(nativeClientSource, context); vm.runInContext(pluginSource, context); return context.__agyNativeAdapter; };

test('master switch restores renamed native hooks and reuses saved enhancements on enable',async()=>{
  const original={checkpointConfig:{enabled:true},plannerConfig:{noToolExplanation:true}};
  const nativeResolve=()=>original,nativeSegment=()=>({body:{type:'collapsible'}}),send=payload=>payload;
  const service={forkConversation(){},sendUserCascadeMessage:send};
  const element={'__reactFiber$fixture':{tag:10,type:{},memoizedProps:{value:service},return:null}};
  const context=vm.createContext({document:{querySelector:()=>element},renamedResolve:nativeResolve,renamedSegment:nativeSegment,
    __agyNativeBindings:{names:{resolve:'renamedResolve',segment:'renamedSegment',menu:'renamedMenu'}},I:{},tc:(_,value)=>structuredClone(value),Wb:(_,value)=>value});
  boot(context);
  const adapter=context.__agyNativeAdapter;
  adapter.setStageUpdates(true);
  assert.equal(context.renamedResolve().plannerConfig.noToolExplanation,false);
  adapter.setEnabled(false);
  assert.equal(context.renamedResolve,nativeResolve);assert.equal(context.renamedSegment,nativeSegment);assert.equal(service.sendUserCascadeMessage,send);
  assert.equal(adapter.stageUpdates,false);assert.equal(context.sjc,undefined);assert.equal(context.Yyc,undefined);
  adapter.setEnabled(true);
  const config=context.renamedResolve();assert.equal(config.plannerConfig.noToolExplanation,false);
  assert.equal(config.plannerConfig.promptSectionCustomizationConfig,undefined,'stage/IO/coding rules ship as plugin rule files, not injected prompt sections');
  adapter.setGoalBar(true);
  adapter.setConversationGoal('conv-goal',{
    text:'Ship all tests green',
    status:'active',
    checklist:[{id:'c1',text:'Update unit tests',done:true},{id:'c2',text:'Run full suite',done:false}],
    guardrails:['run_tests','minimal_diff']
  });
  const sentWithGoal=await service.sendUserCascadeMessage({cascadeId:'conv-goal',items:[{chunk:{case:'text',value:'continue'}}]});
  const goalPrompt=sentWithGoal.cascadeConfig.plannerConfig.promptSectionCustomizationConfig.appendPromptSections.find(p=>p.title==='powertools_active_goal')?.content||'';
  assert.ok(goalPrompt.includes('Ship all tests green'));
  assert.ok(goalPrompt.includes('- [x] Update unit tests')&&goalPrompt.includes('- [ ] Run full suite'));
  assert.ok(goalPrompt.includes('Execution Guardrails:')&&goalPrompt.includes('smallest necessary surgical changes'));
  adapter.setConversationGoal('conv-goal',{text:'Ship all tests green',status:'paused',pausedNative:true});
  const sentWhilePausedNative=await service.sendUserCascadeMessage({cascadeId:'conv-goal',items:[{chunk:{case:'text',value:'继续'}}]});
  assert.ok(sentWhilePausedNative.cascadeConfig.plannerConfig.promptSectionCustomizationConfig.appendPromptSections.some(p=>p.title==='powertools_active_goal'&&p.content.includes('GOAL_CANCELLED')&&!p.content.includes('<GOAL>')));
  adapter.setConversationGoal('conv-goal',{text:'Ship all tests green',status:'paused',pausedNative:false});
  const sentWhilePausedClean=await service.sendUserCascadeMessage({cascadeId:'conv-goal',items:[{chunk:{case:'text',value:'继续'}}]});
  assert.equal((sentWhilePausedClean.cascadeConfig?.plannerConfig?.promptSectionCustomizationConfig?.appendPromptSections||[]).some(p=>p.title==='powertools_active_goal'),false);
  adapter.setConversationGoal('conv-goal',null);
  adapter.dispose();assert.equal(context.renamedResolve,nativeResolve);assert.equal(context.renamedSegment,nativeSegment);
});


test('/goal with long pastes keeps the paste refs, not chip ids or pasted bodies',async()=>{
  const service={forkConversation(){},sendUserCascadeMessage:payload=>payload};
  const element={'__reactFiber$fixture':{tag:10,type:{},memoizedProps:{value:service},return:null}};
  const built='/goal [Pasted text #1 +2 lines] 写好代码\n\n---\n[Pasted text #1 +2 lines]\n第一行\n第二行';
  const context=vm.createContext({document:{querySelector:()=>element,querySelectorAll:()=>[]},I:{},tc:(_,value)=>structuredClone(value),Wb:(_,value)=>value,
    __agyLongPaste:{prepareOutgoingPayload:payload=>({build:async()=>({...payload,items:[{chunk:{case:'text',value:built}}]}),commit(){},recover(){}})}});
  boot(context);
  const adapter=context.__agyNativeAdapter;
  const detected=[];adapter.onGoalDetected((_,goal)=>detected.push(goal.text));
  adapter.setGoalBar(true);
  // Before the paste build a chip is still its bare id in the text.
  const sent=await service.sendUserCascadeMessage({cascadeId:'conv-paste',items:[{chunk:{case:'text',value:'/goal 3f2a9c1e-0000-4000-8000-000000000001 写好代码'}}]});
  assert.deepEqual(detected,['[Pasted text #1 +2 lines] 写好代码']);
  const goalPrompt=sent.cascadeConfig.plannerConfig.promptSectionCustomizationConfig.appendPromptSections.find(p=>p.title==='powertools_active_goal')?.content||'';
  assert.ok(goalPrompt.includes('<GOAL>\n[Pasted text #1 +2 lines] 写好代码'));
  assert.ok(goalPrompt.includes('pasted in full')&&!goalPrompt.includes('第一行'));
  adapter.dispose();
});

test('/goal with compacted document appendix strips index card body and detects spaceless CJK /goal',async()=>{
  const service={forkConversation(){},sendUserCascadeMessage:payload=>payload};
  const element={'__reactFiber$fixture':{tag:10,type:{},memoizedProps:{value:service},return:null}};
  const built='/goal这个项目之前做过了 [Document #1: 第5章.docx] 跑第一轮实验\n\n---\n[Document: 第5章.docx | DOCX | 182.7 KiB -> Lossless local index]\n- Full extracted Markdown: `/tmp/document.md`';
  const context=vm.createContext({document:{querySelector:()=>element,querySelectorAll:()=>[]},I:{},tc:(_,value)=>structuredClone(value),Wb:(_,value)=>value,
    __agyLongPaste:{prepareOutgoingPayload:payload=>({build:async()=>({...payload,items:[{chunk:{case:'text',value:built}}]}),commit(){},recover(){}})}});
  boot(context);
  const adapter=context.__agyNativeAdapter;
  const detected=[];adapter.onGoalDetected((_,goal)=>detected.push(goal.text));
  adapter.setGoalBar(true);
  const sent=await service.sendUserCascadeMessage({cascadeId:'conv-doc-goal',items:[{chunk:{case:'text',value:'/goal这个项目之前做过了 3f2a9c1e-0000-4000-8000-000000000002 跑第一轮实验'}}]});
  assert.deepEqual(detected,['这个项目之前做过了 [Document #1: 第5章.docx] 跑第一轮实验']);
  const goalPrompt=sent.cascadeConfig.plannerConfig.promptSectionCustomizationConfig.appendPromptSections.find(p=>p.title==='powertools_active_goal')?.content||'';
  assert.ok(goalPrompt.includes('<GOAL>\n这个项目之前做过了 [Document #1: 第5章.docx] 跑第一轮实验'));
  assert.ok(goalPrompt.includes('compacted document attached')&&!goalPrompt.includes('Lossless local index'));
  adapter.dispose();
});

test('/goal with compacted document strips [Document:] appendix, skips Turn-1 prefixLock duplication, and handles no-space CJK',async()=>{
  const service={forkConversation(){},sendUserCascadeMessage:payload=>payload};
  const element={'__reactFiber$fixture':{tag:10,type:{},memoizedProps:{value:service},return:null}};
  const docBuilt='/goal这个项目之前做过了 [Document #1: 第5章.docx] 快速跑完\n\n---\n[Document: 第5章.docx | DOCX | 182.7 KiB -> Lossless local index]\n- Full extracted Markdown: `/tmp/doc.md`';
  let useDocBuild=true;
  const context=vm.createContext({document:{querySelector:()=>element,querySelectorAll:()=>[]},I:{},tc:(_,value)=>structuredClone(value),Wb:(_,value)=>value,
    __agyLongPaste:{prepareOutgoingPayload:payload=>useDocBuild?({build:async()=>({...payload,items:[{chunk:{case:'text',value:docBuilt}}]}),commit(){},recover(){}}):null}});
  boot(context);
  const adapter=context.__agyNativeAdapter;
  const detected=[];adapter.onGoalDetected((_,goal)=>detected.push(goal?.text ?? null));
  adapter.setGoalBar(true);
  adapter.setPrefixLock(true);

  // Turn 1: detects clean goal without [Document:] index card, and does NOT duplicate <GOAL> in __agy_tail_ctx__
  const turn1=await service.sendUserCascadeMessage({cascadeId:'conv-doc',items:[{chunk:{case:'text',value:'/goal doc-id'}}]});
  assert.deepEqual(detected,['这个项目之前做过了 [Document #1: 第5章.docx] 快速跑完']);
  const turn1Tail=turn1.items.find(it=>it?.chunk?.value?.scopeItem?.value?.providerLabel==='__agy_tail_ctx__')?.chunk?.value?.scopeItem?.value?.itemValue||'';
  assert.equal(turn1Tail.includes('<GOAL>'),false,'Turn 1 must not duplicate <GOAL> into __agy_tail_ctx__ under prefixLock');

  // Turn 2: follow-up turn injects concise <GOAL> plus the [Document #N: ...] reference note, without the index card body
  useDocBuild=false;
  const turn2=await service.sendUserCascadeMessage({cascadeId:'conv-doc',items:[{chunk:{case:'text',value:'只用本地机器跑'}}]});
  const turn2Tail=turn2.items.find(it=>it?.chunk?.value?.scopeItem?.value?.providerLabel==='__agy_tail_ctx__')?.chunk?.value?.scopeItem?.value?.itemValue||'';
  assert.ok(turn2Tail.includes('<GOAL>\n这个项目之前做过了 [Document #1: 第5章.docx] 快速跑完'));
  assert.ok(turn2Tail.includes('compacted document attached'));
  assert.equal(turn2Tail.includes('Lossless local index'),false);

  // /goals and /goal-check must not trigger goal detection
  await service.sendUserCascadeMessage({cascadeId:'conv-other',items:[{chunk:{case:'text',value:'/goals show all'}}]});
  await service.sendUserCascadeMessage({cascadeId:'conv-other',items:[{chunk:{case:'text',value:'/goal-check now'}}]});
  assert.equal(detected.length,1);
  adapter.dispose();
});

test('in-place edit removing /goal clears superseded goal before prompt build, emits onEditReverted, and restores on failed send',async()=>{
  const makeNode=tag=>({tag,dataset:{},style:{},children:[],isConnected:true,
    setAttribute(){},removeAttribute(){},addEventListener(){},removeEventListener(){},
    appendChild(c){c.parentElement=this;this.children.push(c);return c;},
    insertBefore(c){c.parentElement=this;this.children.push(c);return c;},
    remove(){this.isConnected=false;},querySelector:()=>null,closest:()=>null,scrollIntoView(){}});
  let failSend=true;
  const sentPayloads=[];
  const revertedEvents=[];
  const detectedEvents=[];
  const service={
    forkConversation(){},
    cancelCascadeInvocation:async()=>{},
    sendUserCascadeMessage:async payload=>{
      sentPayloads.push(payload);
      if(failSend)throw new Error('network down');
      return {ok:true};
    }
  };
  const box={lexicalRef:{current:{getEditorState:()=>({toJSON:()=>({root:{children:[]}})}),parseEditorState:v=>v,setEditorState(){},focus(){}}},getMediaAttachments:()=>[],setMediaAttachments(){},getInputCardElement:()=>null};
  const chat={sendMessage:payload=>service.sendUserCascadeMessage(payload),stepHandler:{revertToIndex:async()=>{},isViewOnlyMode:()=>false},inputBoxRef:{current:box}};
  const inputBox=makeNode('div');
  const view=makeNode('div');
  view.querySelector=sel=>sel.includes('agent-input-box')?inputBox:null;
  const userEl=makeNode('div');
  userEl.closest=sel=>sel.includes('conversation-view')?view:null;
  userEl['__reactFiber$edit']={
    tag:0,memoizedProps:{cascadeId:'conv-edit',metadata:{index:3},step:{items:[{chunk:{case:'text',value:'/goal 旧目标'}}],media:[]}},
    return:{
      tag:10,memoizedProps:{value:service},
      return:{
        tag:10,memoizedProps:{value:chat},
        return:{tag:10,memoizedProps:{value:{inputBoxRef:{current:box},getLexicalEditor:()=>box.lexicalRef.current}},return:null}
      }
    }
  };
  const context=vm.createContext({
    document:{querySelector:()=>userEl,querySelectorAll:()=>[],createElement:makeNode},
    HU:m=>m.index,LN:items=>JSON.stringify(items),IJ:(_,v)=>v,
    I:{CascadeConfigSchema:{}},tc:(_,v)=>structuredClone(v),Wb:(_,v)=>v
  });
  boot(context);
  const adapter=context.__agyNativeAdapter;
  adapter.setGoalBar(true);
  adapter.setPrefixLock(true);
  adapter.setConversationGoal('conv-edit',{text:'旧目标',status:'active',stepIndex:3,activeAfterStepIndex:2});
  adapter.onEditReverted((cid,step,hasNew)=>revertedEvents.push([cid,step,hasNew]));
  adapter.onGoalDetected((cid,g)=>detectedEvents.push([cid,g?.status??null,g?.text??null]));

  // Failed edit restores old goal instead of persisting an unsent paused goal
  await adapter.beginEdit(userEl);
  await assert.rejects(()=>service.sendUserCascadeMessage({cascadeId:'conv-edit',items:[{chunk:{case:'text',value:'算了直接聊架构'}}]}),/network down/);
  assert.equal(revertedEvents.length,0);
  assert.deepEqual(detectedEvents.at(-1),['conv-edit','active','旧目标']);
  assert.equal(adapter.isEditSubmitting('conv-edit'),false);

  // Successful edit without /goal does NOT inject old <GOAL> and notifies onEditReverted(cid, 3, false)
  failSend=false;
  await adapter.beginEdit(userEl);
  await service.sendUserCascadeMessage({cascadeId:'conv-edit',items:[{chunk:{case:'text',value:'算了直接聊架构'}}]});
  const tail=sentPayloads.at(-1).items.find(it=>it?.chunk?.value?.scopeItem?.value?.providerLabel==='__agy_tail_ctx__')?.chunk?.value?.scopeItem?.value?.itemValue||'';
  assert.equal(tail.includes('<GOAL>'),false,'edited non-goal message must not inherit old <GOAL>');
  assert.deepEqual(revertedEvents,[['conv-edit',3,false]]);
  assert.equal(adapter.isEditSubmitting('conv-edit'),false);
  adapter.dispose();
});


test('detaching a side conversation leaves it intact when the native fork fails', async () => {
  const events = [];
  let forkId;
  const service = {
    async forkConversation() {
      if (forkId === undefined) throw new Error('native fork failed');
      return { newCascadeId: forkId };
    },
    async updateConversationAnnotations(...args) { events.push(['annotate', ...args]); },
    async deleteCascadeTrajectory(id) { events.push(['delete', id]); }
  };
  const store = {
    getState: () => ({ trajectorySummaries: { summaries: { parent: { annotations: { sideQuestionCascadeIds: ['side'] } } } } }),
    dispatch: action => events.push(['dispatch', action.type])
  };
  const element = { '__reactFiber$fixture': { tag: 10, type: {}, memoizedProps: { value: { store } }, return: {
    tag: 10, type: {}, memoizedProps: { value: service }, return: null
  } } };
  const context = vm.createContext({ document: { querySelector: () => element, querySelectorAll: () => [element] } });
  boot(context);
  const adapter = context.__agyNativeAdapter;
  await assert.rejects(() => adapter.detachBtwConversation('side', 'parent'), /native fork failed/);
  forkId = 'side';
  await assert.rejects(() => adapter.detachBtwConversation('side', 'parent'), /未能创建独立会话/);
  assert.deepEqual(events, []);

  forkId = 'promoted';
  assert.equal((await adapter.detachBtwConversation('side', 'parent')).newConversationId, 'promoted');
  assert.deepEqual(events.find(event => event[0] === 'delete'), ['delete', 'side']);
});


test('forked conversations automatically receive an incremented (N) title annotation', async () => {
  const annotationCalls = [];
  const summaries = {
    'source-1': { summary: '优化 README 文件指南' },
    'existing-1': { annotations: { title: '优化 README 文件指南 (1)' } }
  };
  const reduxStore = { getState: () => ({ trajectorySummaries: { summaries } }), dispatch() {} };
  const service = {
    async getCascadeTrajectory() { return { trajectory: { steps: [] } }; },
    async forkConversation() { return { newCascadeId: 'forked-2', newProjectId: 'proj-1', forkedAtStepIndex: -1, warnings: [] }; },
    async updateConversationAnnotations(ids, ann, merge) { annotationCalls.push([ids, ann, merge]); }
  };
  const element = {
    '__reactFiber$fixture': {
      tag: 10, type: {}, memoizedProps: { value: { store: reduxStore } },
      return: { tag: 10, type: {}, memoizedProps: { value: service }, return: null }
    }
  };
  const context = vm.createContext({
    document: { querySelector: () => element, querySelectorAll: () => [] },
    HU: m => m.index,
    YF: { ConversationAnnotationsSchema: 'ann-schema' },
    Wb: (schema, value) => ({ schema, ...value })
  });
  boot(context);
  const adapter = context.__agyNativeAdapter;
  assert.equal(adapter.nextBranchTitle('测试会话', []), '测试会话 (1)');
  assert.equal(adapter.nextBranchTitle('测试会话 (1)', ['测试会话', '测试会话 (1)']), '测试会话 (2)');

  await adapter.fork('source-1');
  assert.equal(annotationCalls.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(annotationCalls[0])), [['forked-2'], { schema: 'ann-schema', title: '优化 README 文件指南 (2)' }, true]);
});


test('message editing rewinds conversation only and preserves attachment and reference data', async () => {
  const calls = [];
  const scope = { chunk: { case: 'item', value: { file: 'reference.md' } } };
  const media = [{ uri: 'attachment.png' }];
  const message = { cascadeId: 'source', metadata: { index: 4 }, step: { items: [{ chunk: { case: 'text', value: 'before' } }, scope, { chunk: { case: 'text', value: 'after' } }], media, artifactComments: [{ comment: 'keep' }] } };
  const value = { stepHandler: { async revertToIndex(...args) { calls.push(['revert', ...args]); } }, async sendMessage(payload) { calls.push(['send', payload]); } };
  const context = vm.createContext({ document: { querySelector() {} }, HU: metadata => metadata.index });
  const element = { '__reactFiber$fixture': { tag: 0, memoizedProps: message, return: { tag: 10, type: {}, memoizedProps: { value }, return: null } } };
  boot(context);
  await context.__agyNativeAdapter.editAndResend(element, 'replacement');
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), ['revert', 'source', 3, { conversationOnly: true }]);
  assert.equal(calls[1][1].items[0].chunk.value, 'replacement');
  assert.equal(calls[1][1].items[1], scope); assert.equal(calls[1][1].items.length, 2);
  assert.equal(calls[1][1].media, media);
  assert.equal(calls[1][1].commentOverrides.artifactComments, message.step.artifactComments);
  await assert.rejects(context.__agyNativeAdapter.editAndResend(element, '  '), /请输入/);
  assert.equal(calls.length, 2);
  value.stepHandler.revertToIndex = async () => { throw new Error('failed'); };
  await assert.rejects(context.__agyNativeAdapter.editAndResend(element, 'retry'), /failed/);
  assert.equal(calls.length, 2);
});


test('composer-driven message editing loads rich quotes and media into Lexical, supports cancel draft restore, and rewinds before native send', async () => {
  const events = [];
  let editorState = 'draft-before', attachments = [{ uri: 'draft.png' }];
  const quoteItem = { chunk: { case: 'item', value: { scopeItem: { case: 'quote', value: { text: 'quoted snippet' } } } } };
  const message = {
    cascadeId: 'conv-1',
    metadata: { index: 6 },
    step: {
      items: [{ chunk: { case: 'text', value: 'hello ' } }, quoteItem],
      media: [{ uri: 'artifact://img1.png', mimeType: 'image/png' }],
      artifactComments: [{ comment: 'note' }]
    }
  };
  const editor = {
    getEditorState: () => editorState,
    setEditorState: next => { editorState = next; events.push(['editor', next]); },
    focus: () => events.push(['focus'])
  };
  const box = {
    lexicalRef: { current: editor },
    getMediaAttachments: () => attachments,
    setMediaAttachments: next => { attachments = next; events.push(['media', next]); },
    floatingContentRef: { current: {} }
  };
  const service = {
    forkConversation() {},
    async cancelCascadeInvocation(req) { events.push(['cancelRun', req]); },
    async sendUserCascadeMessage(payload) { events.push(['rpcSend', payload]); return { ok: true }; }
  };
  const stepHandler = {
    resolveArtifactUrl: uri => `https://local.test/${encodeURIComponent(uri)}`,
    async revertToIndex(...args) { events.push(['revert', ...args]); }
  };
  const optimistic = {
    applyOptimisticRevert(id, idx) { events.push(['optRevert', id, idx]); return { dispose: () => events.push(['optDispose']) }; }
  };
  const inputBox = { parentNode: null, nextSibling: null };
  const bottomDock = {
    isConnected: true,
    children: [inputBox],
    insertBefore(node, before) {
      node.parentNode?.children?.splice?.(node.parentNode.children.indexOf(node), 1);
      const idx = before ? this.children.indexOf(before) : this.children.length;
      this.children.splice(idx < 0 ? this.children.length : idx, 0, node);
      node.parentNode = this;
      node.nextSibling = before || null;
    }
  };
  inputBox.parentNode = bottomDock;
  inputBox.parentElement = bottomDock;
  const makeNode = tag => ({
    tag, dataset: {}, className: '', textContent: '', children: [],
    append(...items) { for (const item of items) { item.parentNode?.children?.splice?.(item.parentNode.children.indexOf(item), 1); item.parentNode = this; this.children.push(item); } },
    addEventListener() {},
    remove() { if (this.parentNode?.children) { const i = this.parentNode.children.indexOf(this); if (i >= 0) this.parentNode.children.splice(i, 1); } this.parentNode = null; }
  });
  const element = {
    attrs: new Set(), children: [],
    setAttribute(k) { this.attrs.add(k); },
    removeAttribute(k) { this.attrs.delete(k); },
    prepend(node) { node.parentNode = this; this.children.unshift(node); },
    closest: () => ({ querySelector: () => inputBox }),
    '__reactFiber$fixture': {
      tag: 0, memoizedProps: message,
      return: {
        tag: 10, type: {}, memoizedProps: { value: { stepHandler, restoreReviewComments: arg => events.push(['comments', arg.cascadeId]) } },
        return: {
          tag: 10, type: {}, memoizedProps: { value: { inputBoxRef: { current: box }, getLexicalEditor: () => editor } },
          return: {
            tag: 10, type: {}, memoizedProps: { value: optimistic },
            return: { tag: 10, type: {}, memoizedProps: { value: service }, return: null }
          }
        }
      }
    }
  };
  const context = vm.createContext({
    document: { querySelector: sel => sel ? null : element, createElement: makeNode },
    HU: m => m.index,
    LN: items => ({ serialized: items }),
    IJ: (_, json) => ({ parsed: json }),
    fetch: async () => ({ ok: true, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }),
    I: { CascadeConfigSchema: {} }, tc: (_, v) => structuredClone(v), Wb: (_, v) => v
  });
  boot(context);
  const adapter = context.__agyNativeAdapter;

  await adapter.beginEdit(element);
  assert.equal(adapter.pendingEdit.stepIndex, 6);
  assert.equal(element.attrs.has('data-agy-editing-target'), true);
  assert.equal(inputBox.parentNode, adapter.pendingEdit.inlineHost);
  assert.deepEqual(JSON.parse(JSON.stringify(editorState)), { parsed: { serialized: message.step.items } });
  assert.equal(attachments.length, 1);
  assert.equal(attachments[0].uri, '');
  assert.deepEqual(Array.from(attachments[0].payload.value), [1, 2, 3]);

  adapter.cancelEdit();
  assert.equal(adapter.pendingEdit, null);
  assert.equal(element.attrs.has('data-agy-editing-target'), false);
  assert.equal(inputBox.parentNode, bottomDock);
  assert.equal(editorState, 'draft-before');
  assert.deepEqual(JSON.parse(JSON.stringify(attachments)), [{ uri: 'draft.png' }]);

  events.length = 0;
  await adapter.beginEdit(element);
  assert.equal(inputBox.parentNode, adapter.pendingEdit.inlineHost);
  const editedItems = [{ chunk: { case: 'text', value: 'updated ' } }, quoteItem];
  const editedMedia = [...attachments, { uri: 'new-upload.png', mimeType: 'image/png' }];
  await service.sendUserCascadeMessage({ cascadeId: 'conv-1', items: editedItems, media: editedMedia, deliveryStrategy: 2 });
  assert.equal(adapter.pendingEdit, null);
  assert.equal(inputBox.parentNode, bottomDock);
  assert.equal(element.attrs.has('data-agy-editing-target'), false);
  const revertIdx = events.findIndex(e => e[0] === 'revert');
  const sendIdx = events.findIndex(e => e[0] === 'rpcSend');
  assert.ok(revertIdx >= 0 && sendIdx > revertIdx);
  assert.deepEqual(JSON.parse(JSON.stringify(events[revertIdx])), ['revert', 'conv-1', 5, { conversationOnly: true }]);
  const sent = events[sendIdx][1];
  assert.equal(sent.items, editedItems);
  assert.equal(sent.media, editedMedia);
  assert.equal(sent.deliveryStrategy, undefined);
  assert.equal(sent.artifactComments, message.step.artifactComments);
  assert.ok(events.some(e => e[0] === 'optDispose'));
});


test('suspendEdit preserves edited text and media across session switch without leaking into bottom composer', async () => {
  const makeSerialized = text => ({ text, toJSON: () => ({ root: { text } }) });
  let editorState1 = makeSerialized('normal-draft'), attachments1 = [{ uri: 'normal.png' }];
  const message = {
    cascadeId: 'conv-a',
    metadata: { index: 4 },
    step: {
      items: [{ chunk: { case: 'text', value: 'original msg' } }],
      media: [{ uri: 'artifact://orig.png', mimeType: 'image/png' }],
      artifactComments: []
    }
  };
  const makeNode = tag => ({
    tag, dataset: {}, className: '', textContent: '', children: [],
    append(...items) { for (const item of items) { item.parentNode?.children?.splice?.(item.parentNode.children.indexOf(item), 1); item.parentNode = this; this.children.push(item); } },
    addEventListener() {},
    remove() { if (this.parentNode?.children) { const i = this.parentNode.children.indexOf(this); if (i >= 0) this.parentNode.children.splice(i, 1); } this.parentNode = null; }
  });
  const buildSessionDom = (getEd, setEd, getAtt, setAtt) => {
    const editor = { getEditorState: getEd, setEditorState: setEd, focus() {} };
    const box = { lexicalRef: { current: editor }, getMediaAttachments: getAtt, setMediaAttachments: setAtt, floatingContentRef: { current: {} } };
    const inputBox = { parentNode: null, nextSibling: null };
    const bottomDock = {
      isConnected: true, children: [inputBox],
      insertBefore(node, before) {
        node.parentNode?.children?.splice?.(node.parentNode.children.indexOf(node), 1);
        const idx = before ? this.children.indexOf(before) : this.children.length;
        this.children.splice(idx < 0 ? this.children.length : idx, 0, node);
        node.parentNode = this; node.nextSibling = before || null;
      }
    };
    inputBox.parentNode = bottomDock; inputBox.parentElement = bottomDock;
    const service = { forkConversation() {}, async cancelCascadeInvocation() {}, async sendUserCascadeMessage(p) { return p; } };
    const stepHandler = { resolveArtifactUrl: uri => `https://local.test/${encodeURIComponent(uri)}`, async revertToIndex() {} };
    const element = {
      isConnected: true, attrs: new Set(), children: [],
      setAttribute(k) { this.attrs.add(k); }, removeAttribute(k) { this.attrs.delete(k); },
      prepend(node) { node.parentNode = this; this.children.unshift(node); },
      closest: () => ({ querySelector: () => inputBox }),
      '__reactFiber$fixture': {
        tag: 0, memoizedProps: message,
        return: {
          tag: 10, type: {}, memoizedProps: { value: { stepHandler } },
          return: {
            tag: 10, type: {}, memoizedProps: { value: { inputBoxRef: { current: box }, getLexicalEditor: () => editor } },
            return: { tag: 10, type: {}, memoizedProps: { value: service }, return: null }
          }
        }
      }
    };
    return { element, inputBox, bottomDock };
  };

  const dom1 = buildSessionDom(() => editorState1, v => { editorState1 = v; }, () => attachments1, v => { attachments1 = v; });
  const context = vm.createContext({
    document: { querySelector: () => dom1.element, createElement: makeNode },
    HU: m => m.index,
    LN: items => JSON.stringify({ root: { items } }),
    IJ: (_, json) => ({ parsed: JSON.parse(json), toJSON: () => JSON.parse(json) }),
    fetch: async () => ({ ok: true, arrayBuffer: async () => new Uint8Array([9, 8]).buffer }),
    I: { CascadeConfigSchema: {} }, tc: (_, v) => structuredClone(v), Wb: (_, v) => v
  });
  boot(context);
  const adapter = context.__agyNativeAdapter;

  await adapter.beginEdit(dom1.element);
  // User edits text and adds another image while editing turn #4
  editorState1 = makeSerialized('in-progress edit');
  attachments1 = [...attachments1, { uri: 'extra-paste.png', mimeType: 'image/png' }];

  // User switches to another session -> suspendEdit restores original normal draft to bottom composer
  const suspended = adapter.suspendEdit();
  assert.ok(suspended);
  assert.equal(adapter.pendingEdit, null);
  assert.equal(dom1.inputBox.parentNode, dom1.bottomDock);
  assert.deepEqual(JSON.parse(JSON.stringify(editorState1.parsed)), { root: { text: 'normal-draft' } });
  assert.deepEqual(JSON.parse(JSON.stringify(attachments1)), [{ uri: 'normal.png' }]);
  assert.equal(adapter.getSuspendedEdit('conv-a').stepIndex, 4);

  // User switches back to conv-a with freshly mounted DOM & editor
  let editorState2 = makeSerialized('normal-draft'), attachments2 = [{ uri: 'normal.png' }];
  const dom2 = buildSessionDom(() => editorState2, v => { editorState2 = v; }, () => attachments2, v => { attachments2 = v; });
  const resumed = adapter.resumeEdit(dom2.element);
  assert.ok(resumed);
  assert.equal(adapter.getSuspendedEdit('conv-a'), null);
  assert.equal(dom2.inputBox.parentNode, adapter.pendingEdit.inlineHost);
  assert.deepEqual(JSON.parse(JSON.stringify(editorState2.parsed)), { root: { text: 'in-progress edit' } });
  assert.equal(attachments2.length, 2);
  assert.equal(attachments2[1].uri, 'extra-paste.png');

  // Canceling after resume still restores the original pre-edit bottom draft cleanly
  adapter.cancelEdit();
  assert.equal(dom2.inputBox.parentNode, dom2.bottomDock);
  assert.deepEqual(JSON.parse(JSON.stringify(editorState2.parsed)), { root: { text: 'normal-draft' } });
  assert.deepEqual(JSON.parse(JSON.stringify(attachments2)), [{ uri: 'normal.png' }]);
});


test('stage updates reach the native config resolver, show live updates and fold them before the final answer',()=>{
  const service={forkConversation(){},sendUserCascadeMessage(payload){return payload;}};
  const element={'__reactFiber$fixture':{tag:10,type:{},memoizedProps:{value:service},return:null}};
  const base={plannerConfig:{noToolExplanation:true,promptSectionCustomizationConfig:{appendPromptSections:[{title:'existing',content:'preserve'}]}},checkpointConfig:{enabled:true}};
  const resolve=()=>base;
  const modelText={type:'step',step:{step:{case:'plannerResponse',value:{response:'Reading the next file.'}}}};
  const final={type:'lastTextResponse',step:{step:{case:'plannerResponse',value:{response:'Final answer'}}}};
  const render=arg=>({leadingSteps:arg.leadingSteps||[],tailSteps:[final],body:{type:'collapsible',isActive:arg.running,content:{groups:arg.groups}}});
  const context=vm.createContext({document:{querySelector:()=>element},sjc:resolve,Yyc:render,I:{},tc:(_,value)=>structuredClone(value),Wb:(_,value)=>value});
  boot(context);
  const adapter=context.__agyNativeAdapter;
  assert.equal(adapter.setContextLimit,undefined,'retired experimental contextLimit setter is removed');
  adapter.setStageUpdates(true);
  const patchedResolve=context.sjc;
  boot(context);
  // The window re-runs plugin scripts after the core; native-ui then applies saved settings again.
  adapter.setStageUpdates(true);
  assert.equal(context.__agyNativeAdapter,adapter);
  assert.equal(context.sjc,patchedResolve);
  const config=context.sjc({});
  assert.equal(config.plannerConfig.noToolExplanation,false);
  assert.equal(config.checkpointConfig.enabled,true);
  assert.equal(config.checkpointConfig.maxTokenLimit,undefined);
  assert.deepEqual(Array.from(config.plannerConfig.promptSectionCustomizationConfig.appendPromptSections,p=>p.title),['existing']);
  assert.equal(base.plannerConfig.noToolExplanation,true);
  assert.equal(base.plannerConfig.promptSectionCustomizationConfig.appendPromptSections.length,1);
  const content=context.Yyc({groups:[modelText],running:true}).body;
  assert.equal(content.type,'inline');assert.equal(content.content.groups[0],modelText);
  const complete=context.Yyc({groups:[modelText],leadingSteps:[modelText],running:false});
  assert.equal(complete.body.type,'collapsible');assert.equal(complete.body.defaultExpanded,false);
  assert.equal(complete.leadingSteps.length,0);assert.equal(complete.body.content.groups.length,2);
  assert.equal(complete.tailSteps[0],final);assert.ok(!complete.body.content.groups.includes(final));
  const thinking={type:'thinkingIndicator',thinking:'not user-facing'};
  assert.equal(context.Yyc({groups:[thinking]}).body.type,'collapsible');
  adapter.setStageUpdates(false);
  assert.equal(context.Yyc,render);
  assert.equal(context.sjc({}),base);
  adapter.dispose();assert.equal(context.Yyc,render);
  assert.equal(adapter.active,false);
  boot(context);
  assert.notEqual(context.__agyNativeAdapter,adapter);
  assert.equal(context.__agyNativeAdapter.active,true);
});


test('stable sendUserCascadeMessage wrapper preserves edit revert even when composer destructured send while config overrides were off', async () => {
  const events = [];
  let editorJson = { root: {} }, failSend = false;
  const editor = { getEditorState: () => ({ toJSON: () => editorJson }), setEditorState(value) { editorJson = value; }, focus() {} };
  const box = { lexicalRef: { current: editor }, getMediaAttachments: () => [], setMediaAttachments() {}, floatingContentRef: { current: {} } };
  const inputBox = { parentNode: null, nextSibling: null };
  const bottomDock = { isConnected: true, children: [inputBox], insertBefore() {} };
  inputBox.parentNode = bottomDock; inputBox.parentElement = bottomDock;
  const service = {
    forkConversation() {},
    async cancelCascadeInvocation() {},
    async sendUserCascadeMessage(payload) { events.push(['send', payload.cascadeId]); if(failSend)throw new Error('send failed'); return payload; }
  };
  const stepHandler = {
    async revertToIndex(id, idx, opts) { events.push(['revert', id, idx, opts]); }
  };
  const message = { cascadeId: 'conv-stable', metadata: { index: 4 }, step: { items: [{ chunk: { case: 'text', value: 'old' } }], media: [], artifactComments: [], fileDiffComments: [], fileComments: [] } };
  const element = {
    isConnected: true, attrs: new Set(), children: [],
    setAttribute() {}, removeAttribute() {}, prepend() {},
    closest: () => ({ querySelector: () => inputBox }),
    '__reactFiber$fixture': {
      tag: 0, memoizedProps: message,
      return: {
        tag: 10, type: {}, memoizedProps: { value: { stepHandler } },
        return: {
          tag: 10, type: {}, memoizedProps: { value: { inputBoxRef: { current: box }, getLexicalEditor: () => editor } },
          return: { tag: 10, type: {}, memoizedProps: { value: service }, return: null }
        }
      }
    }
  };
  const makeNode = () => ({ dataset: {}, className: '', textContent: '', append() {}, addEventListener() {}, remove() {} });
  const context = vm.createContext({
    document: { querySelector: () => element, createElement: makeNode },
    HU: m => m.index,
    LN: items => JSON.stringify({ root: { items } }),
    IJ: (_, json) => JSON.parse(json),
    I: { CascadeConfigSchema: {} }, tc: (_, v) => structuredClone(v), Wb: (_, v) => v
  });
  boot(context);
  const adapter = context.__agyNativeAdapter;
  // All config overrides OFF when conversation mounts and destructures sendUserCascadeMessage (just like native useMemo)
  adapter.setStageUpdates(false);
  adapter.ensureRequestHook();
  const capturedSend = service.sendUserCascadeMessage;

  // Later user clicks Edit -> composer calls the previously captured send closure
  await adapter.beginEdit(element);
  await capturedSend({ cascadeId: 'conv-stable', items: [{ chunk: { case: 'text', value: 'edited' } }], media: [] });
  assert.deepEqual(JSON.parse(JSON.stringify(events)), [
    ['revert', 'conv-stable', 3, { conversationOnly: true }],
    ['send', 'conv-stable']
  ]);
  failSend = true;
  await adapter.beginEdit(element);
  await assert.rejects(() => service.sendUserCascadeMessage({ cascadeId: 'conv-stable', items: [{ chunk: { case: 'text', value: 'edited again' } }], media: [] }), /send failed/);
  assert.ok(JSON.stringify(editorJson).includes('edited again'));
});


test('hydrateBtwSummaries clears running status once /btw finishes and conversationDirectory respects split panes', () => {
  const summaries = {
    'main-parent': {
      status: 1,
      summary: 'Daily upstream check',
      lastModifiedTime: { seconds: 500 },
      annotations: {
        lastUserViewTime: { seconds: 500 },
        sideQuestionCascadeIds: ['btw-sec'],
        sideQuestionTitles: { 'btw-sec': 'Security scan fix' }
      },
      trajectoryMetadata: { projectId: 'proj-a', rootConversationId: 'main-parent' }
    },
    'split-right': {
      status: 1,
      summary: 'Second pane chat',
      lastModifiedTime: { seconds: 600 },
      annotations: { lastUserViewTime: { seconds: 300 } },
      trajectoryMetadata: { projectId: 'proj-a' }
    }
  };
  let btwExecStatus = 2;
  let btwMounted = true;
  const reduxState = {
    trajectorySummaries: { summaries, externalSummaries: {} },
    conversation: { localLastViewedTimes: {} },
    multiConvoLayout: {
      rootNode: {
        type: 'split',
        children: [
          { type: 'pane', id: 'p1', cascadeId: 'main-parent' },
          { type: 'pane', id: 'p2', cascadeId: 'split-right' }
        ]
      }
    }
  };
  const reduxStore = {
    getState: () => reduxState,
    dispatch(action) {
      if (action.type === 'trajectorySummaries/applyStreamBatch') {
        for (const [cid, proto] of action.payload.updates) summaries[cid] = proto;
      }
    }
  };
  const storeFiber = { tag: 10, type: {}, memoizedProps: { value: { store: reduxStore } }, return: null };
  const makeBtwInput = () => ({
    '__reactFiber$btw': {
      tag: 10,
      type: {},
      memoizedProps: {
        value: {
          store: reduxStore,
          cascadeContext: {
            state: {
              agentStateProvider: {
                getState: () => ({
                  conversationId: 'btw-sec',
                  status: btwExecStatus,
                  turns: [{ startStepIndex: 0 }]
                })
              }
            }
          }
        }
      },
      return: null
    }
  });
  const context = vm.createContext({
    document: {
      querySelector: () => ({ '__reactFiber$f': storeFiber }),
      querySelectorAll: sel => (btwMounted && sel.includes('Message input') ? [makeBtwInput()] : [])
    }
  });
  boot(context);
  const adapter = context.__agyNativeAdapter;
  adapter.setBtwSubtree(true);

  // 1. While /btw is actively running (status 2), both summary and directory report it running,
  //    but its hydrated trajectoryMetadata keeps its own rootConversationId and never leaks into subagents()
  let dir = adapter.conversationDirectory('main-parent', true);
  assert.equal(summaries['btw-sec'].status, 2);
  assert.equal(summaries['btw-sec'].trajectoryMetadata.projectId, 'proj-a');
  assert.equal(summaries['btw-sec'].trajectoryMetadata.rootConversationId, 'btw-sec');
  assert.deepEqual(Array.from(adapter.subagents('main-parent'), s => s.id), []);
  assert.deepEqual(Array.from(dir.running, r => r.id), ['btw-sec']);
  // Split-view second pane ('split-right') is actively visible, so it is marked viewing and excluded from unread
  assert.equal(dir.byId['split-right'].viewing, true);
  assert.equal(dir.byId['split-right'].unread, false);
  assert.equal(adapter.unreadCount('main-parent', true), 0);

  // 2. When /btw finishes (status 1), conversationDirectory refreshes hydrateBtwSummaries and clears running status (no self-latch!)
  btwExecStatus = 1;
  dir = adapter.conversationDirectory('main-parent', true);
  assert.equal(summaries['btw-sec'].status, 1);
  assert.deepEqual(Array.from(dir.running, r => r.id), []);

  // 3. Even if /btw unmounts while previously synthesized as running, it falls back to idle once unmounted
  btwExecStatus = 2;
  adapter.hydrateBtwSummaries();
  assert.equal(summaries['btw-sec'].status, 2);
  btwMounted = false;
  dir = adapter.conversationDirectory('main-parent', true);
  assert.equal(summaries['btw-sec'].status, 1);
  assert.deepEqual(Array.from(dir.running, r => r.id), []);
});


test('hydrateBtwSummaries reads the page once per pass and hydrates the same summaries on a core without sharedLookups', () => {
  const sideIds = Array.from({ length: 30 }, (_, index) => `btw-${index}`);
  const hydrate = olderCore => {
    const summaries = { parent: { status: 1, summary: 'Parent', lastModifiedTime: { seconds: 500 }, annotations: { sideQuestionCascadeIds: sideIds }, trajectoryMetadata: { projectId: 'proj-a' } } };
    const reduxState = { trajectorySummaries: { summaries, externalSummaries: {} }, conversation: { localLastViewedTimes: {} } };
    const reduxStore = { getState: () => reduxState, dispatch(action) { if (action.type === 'trajectorySummaries/applyStreamBatch') for (const [cid, proto] of action.payload.updates) summaries[cid] = proto; } };
    const running = { conversationId: 'btw-7', status: 2, turns: [{ startStepIndex: 0 }] };
    const input = { '__reactFiber$f': { tag: 10, type: {}, memoizedProps: { value: { store: reduxStore, cascadeContext: { state: { agentStateProvider: { getState: () => running } } } } }, return: null } };
    let queries = 0;
    const context = vm.createContext({ document: { querySelector: () => { queries++; return input; }, querySelectorAll: selector => { queries++; return selector.includes('Message input') ? [input] : []; } } });
    const adapter = boot(context);
    const shares = typeof adapter.kit.sharedLookups === 'function';
    if (olderCore) delete adapter.kit.sharedLookups;
    adapter.setBtwSubtree(true);
    queries = 0;
    adapter.hydrateBtwSummaries();
    return { queries, shares, statuses: sideIds.map(id => summaries[id]?.status).join('') };
  };
  const current = hydrate(false), older = hydrate(true);
  assert.equal(current.statuses, sideIds.map(id => (id === 'btw-7' ? 2 : 1)).join(''));
  assert.equal(older.statuses, current.statuses);
  // The released core may predate sharedLookups; the summaries above must match either way.
  if (current.shares) assert.ok(current.queries * 10 < older.queries, JSON.stringify({ current: current.queries, older: older.queries }));
});


test('installRequestOverrides fails soft when conversation service is unmounted and binds sendService later via ensureRequestHook', async () => {
  const baseConfig = { checkpointConfig: { enabled: true }, plannerConfig: { noToolExplanation: true } };
  const nativeResolve = () => baseConfig;
  const nativeSegment = arg => ({
    leadingSteps: arg.leadingSteps || [],
    tailSteps: [],
    body: { type: 'collapsible', isActive: arg.running, content: { groups: arg.groups || [] } }
  });
  let currentElement = null;
  const context = vm.createContext({
    document: { querySelector: () => currentElement },
    sjc: nativeResolve,
    Yyc: nativeSegment,
    I: { CascadeConfigSchema: {}, CheckpointConfigSchema: {}, CascadePlannerConfigSchema: {}, PromptSectionCustomizationConfigSchema: {}, PromptSectionSchema: {} },
    tc: (_, value) => structuredClone(value),
    Wb: (_, value) => value
  });
  boot(context);
  const adapter = context.__agyNativeAdapter;

  // On cold start / login / /customizations (no conversation service in DOM), setters must NEVER throw
  assert.doesNotThrow(() => {
    adapter.setEnabled(true);
    adapter.setStageUpdates(true);
    adapter.setGoalBar(true);
  });

  // Global hooks that do not require sendService are already active immediately
  const cfg = context.sjc({});
  assert.equal(cfg.plannerConfig.noToolExplanation, false);
  assert.equal(cfg.plannerConfig.promptSectionCustomizationConfig, undefined);
  assert.notEqual(context.Yyc, nativeSegment);

  // Later, when a conversation mounts and ensureRequestHook runs, sendUserCascadeMessage is patched with saved flags
  const sentPayloads = [];
  const mountedService = {
    forkConversation() {},
    async sendUserCascadeMessage(payload) { sentPayloads.push(payload); return payload; }
  };
  currentElement = { '__reactFiber$late': { tag: 10, type: {}, memoizedProps: { value: mountedService }, return: null } };
  adapter.ensureRequestHook(currentElement);
  await mountedService.sendUserCascadeMessage({ cascadeId: 'conv-late', items: [{ chunk: { case: 'text', value: 'hi' } }] });
  assert.equal(sentPayloads.length, 1);
  assert.equal(sentPayloads[0].cascadeConfig.plannerConfig.noToolExplanation, false);
  assert.equal(sentPayloads[0].cascadeConfig.plannerConfig.promptSectionCustomizationConfig, undefined);

  // If React recreates the conversation service provider after cold-start auth hydration, ensureRequestHook rebinds cleanly
  const rebuiltPayloads = [];
  const rebuiltService = {
    forkConversation() {},
    async sendUserCascadeMessage(payload) { rebuiltPayloads.push(payload); return payload; }
  };
  currentElement = { '__reactFiber$rebuilt': { tag: 10, type: {}, memoizedProps: { value: rebuiltService }, return: null } };
  adapter.ensureRequestHook(currentElement);
  await rebuiltService.sendUserCascadeMessage({ cascadeId: 'conv-rebuilt', items: [{ chunk: { case: 'text', value: 'after-auth' } }] });
  assert.equal(rebuiltPayloads.length, 1);
  assert.equal(rebuiltPayloads[0].cascadeConfig.plannerConfig.noToolExplanation, false);

  // A new service copied from the wrapped one already carries our wrapper; it must not become the "native" send (RangeError loop)
  const copiedService = { ...rebuiltService };
  currentElement = { '__reactFiber$copied': { tag: 10, type: {}, memoizedProps: { value: copiedService }, return: null } };
  adapter.ensureRequestHook(currentElement);
  await copiedService.sendUserCascadeMessage({ cascadeId: 'conv-copied', items: [{ chunk: { case: 'text', value: 'after-copy' } }] });
  assert.equal(rebuiltPayloads.length, 2);
  assert.equal(rebuiltPayloads[1].cascadeConfig.plannerConfig.noToolExplanation, false);

  adapter.dispose();
  assert.equal(context.sjc, nativeResolve);
  assert.equal(context.Yyc, nativeSegment);
});


test('resumeGoalInvocation dispatches continuation via matching ChatContext.sendMessage without disturbing subagent composers', async () => {
  const sent = [];
  const subCard = {
    closest: sel => sel === '[data-testid*="side-question"],[data-testid*="subagent"]' ? {} : null,
    '__reactFiber$sub': {
      tag: 10, type: {},
      memoizedProps: { value: { cascadeContext: { state: { conversationId: 'sub-conv' } }, async sendMessage(p) { sent.push(['sub', p]); } } },
      return: null
    }
  };
  const mainCard = {
    closest: () => null,
    '__reactFiber$main': {
      tag: 10, type: {},
      memoizedProps: { value: { cascadeContext: { state: { conversationId: 'main-conv' } }, async sendMessage(p) { sent.push(['main', p]); } } },
      return: null
    }
  };
  const context = vm.createContext({
    document: {
      querySelector: () => mainCard,
      querySelectorAll: () => [subCard, mainCard]
    },
    I: { TextOrScopeItemSchema: { name: 'TextOrScopeItem' } },
    Wb: (_schema, init) => ({ $typeName: 'exa.cortex_pb.TextOrScopeItem', ...init })
  });
  boot(context);
  const ok = await context.__agyNativeAdapter.resumeGoalInvocation('main-conv', '继续推进当前目标');
  assert.equal(ok, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], 'main');
  assert.equal(sent[0][1].cascadeId, 'main-conv');
  assert.equal(sent[0][1].type, 1);
  assert.equal(sent[0][1].items[0].$typeName, 'exa.cortex_pb.TextOrScopeItem');
  assert.equal(sent[0][1].items[0].chunk.value, '继续推进当前目标');
  assert.equal(await context.__agyNativeAdapter.resumeGoalInvocation('../bad', 'x'), false);
});


test('inline edit submits directly on the configured send key when the composer kept a pre-hook send closure', async () => {
  const run = async ({ text = 'edited text', shortcut, keys, click = false, failRevert = false, failSend = false, upload, cancel = false, holdRevert = false }) => {
    const events = [];
    const goalEdits = [], detected = [];
    let resolveUpload, resolveRevert, recoveredEditor, recoveredMedia;
    const listeners = [];
    const editor = { getEditorState: () => ({ toJSON: () => ({ root: { type: 'root', children: [{ type: 'paragraph', children: [{ text }] }] } }) }), setEditorState(value) { recoveredEditor = value; }, focus() {} };
    const box = { lexicalRef: { current: editor }, getMediaAttachments: () => [], setMediaAttachments(value) { recoveredMedia = value; }, floatingContentRef: { current: {} } };
    const inputBox = { parentNode: null, nextSibling: null };
    const bottomDock = { isConnected: true, children: [inputBox], insertBefore(node) { node.parentNode = this; node.parentElement = this; } };
    inputBox.parentNode = bottomDock; inputBox.parentElement = bottomDock;
    const service = { forkConversation() {}, async cancelCascadeInvocation() {}, async sendUserCascadeMessage() { events.push(['rpcSend']); } };
    const chatCtx = {
      stepHandler: { async revertToIndex(id, idx, opts) { events.push(['revert', id, idx, opts]); if(failRevert)throw new Error('revert failed'); if(holdRevert)await new Promise(resolve=>{resolveRevert=resolve;}); } },
      async sendMessage(payload) { events.push(['ctxSend', payload]); if(failSend==='status')return {status:'failed',error:new Error('send failed')};if(failSend)throw new Error('send failed'); }
    };
    const message = { cascadeId: 'conv-cold', metadata: { index: 4 }, step: { items: [{ chunk: { case: 'text', value: 'old' } }, { chunk: { case: 'item', value: 'mention' } }], media: [] } };
    const element = {
      isConnected: true, setAttribute() {}, removeAttribute() {}, prepend() {},
      closest: () => ({ querySelector: () => inputBox }),
      '__reactFiber$fixture': { tag: 0, memoizedProps: message, return: { tag: 10, type: {}, memoizedProps: { value: chatCtx },
        return: { tag: 10, type: {}, memoizedProps: { value: { inputBoxRef: { current: box }, getLexicalEditor: () => editor } },
          return: { tag: 10, type: {}, memoizedProps: { value: service }, return: null } } } }
    };
    const makeNode = () => ({ dataset: {}, className: '', textContent: '', append(child) { if (child) { child.parentNode = this; child.parentElement = this; } }, addEventListener(type, fn, capture) { listeners.push({ type, fn, capture: Boolean(capture) }); }, remove() {} });
    const context = vm.createContext({
      document: { querySelector: sel => /listbox|menu/.test(sel) ? null : element, createElement: makeNode },
      nativeStorage: { getItems: async () => (shortcut ? { sendMessageShortcut: shortcut } : {}) },
      __agyLongPaste: upload ? { prepareOutgoingPayload: payload => ({ build: async isCurrent => { await new Promise(resolve => { resolveUpload = resolve; }); return isCurrent() ? payload : null; } }) } : undefined,
      HU: m => m.index, LN: items => JSON.stringify({ root: { items } }), IJ: (_, json) => JSON.parse(json),
      I: { CascadeConfigSchema: {} }, tc: (_, v) => structuredClone(v), Wb: (_, v) => v
    });
    boot(context);
    const adapter = context.__agyNativeAdapter;
    adapter.setGoalBar(true);
    adapter.setConversationGoal('conv-cold', { text: 'prior goal', status: 'active', stepIndex: 4 });
    adapter.onEditReverted((...args) => goalEdits.push(args));
    adapter.onGoalDetected((cid, goal) => detected.push(goal?.text));
    await adapter.beginEdit(element);
    await new Promise(r => setImmediate(r));
    const fire = (type, event) => { for (const l of listeners) if (l.type === type && l.capture) l.fn(event); return event; };
    const inEditor = { closest: sel => sel.includes('contenteditable') ? {} : null };
    const results = keys.map(over => fire('keydown', { key: 'Enter', keyCode: 13, target: inEditor, prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() {}, stopImmediatePropagation() {}, ...over }).prevented);
    if (click) results.push(fire('click', { target: { closest: sel => sel.includes('send-button') ? { disabled: false } : null }, prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() {}, stopImmediatePropagation() {} }).prevented);
    if (upload) {
      assert.equal(results[0], true);
      if (cancel) {
        assert.equal(adapter.cancelEdit(), true);
        resolveUpload();
      } else {
        resolveUpload();
        if (holdRevert) {
          while (!resolveRevert) await new Promise(r => setImmediate(r));
          assert.equal(adapter.isEditSubmitting('conv-cold'), true);
          assert.equal(adapter.cancelEdit(), false);
          resolveRevert();
        }
      }
      await new Promise(r => setImmediate(r));
    }
    await new Promise(r => setImmediate(r));
    assert.equal(adapter.isEditSubmitting('conv-cold'), false);
    return { goalEdits, detected, events: JSON.parse(JSON.stringify(events)), results, adapter, inputBox, bottomDock, recoveredEditor, recoveredMedia };
  };

  // Default "Enter" setting: Shift+Enter stays a newline, Enter reverts then resends through the chat context.
  const enter = await run({ keys: [{ shiftKey: true }, {}] });
  assert.deepEqual(enter.results, [false, true]);
  assert.equal(enter.adapter.pendingEdit, null);
  assert.equal(enter.inputBox.parentNode, enter.bottomDock);
  assert.deepEqual(enter.events.map(e => e[0]), ['revert', 'ctxSend']);
  assert.deepEqual(enter.events[0], ['revert', 'conv-cold', 3, { conversationOnly: true }]);
  assert.deepEqual(enter.goalEdits, [['conv-cold', 4, false]]);
  const replacement = await run({ text: '/goal新任务', keys: [{}] });
  assert.deepEqual(replacement.goalEdits, [['conv-cold', 4, true]]);
  assert.deepEqual(replacement.detected, ['新任务']);
  const sent = enter.events[1][1];
  assert.equal(sent.resend, 'edit');
  assert.deepEqual(sent.items, [{ chunk: { case: 'text', value: 'edited text' } }, { chunk: { case: 'item', value: 'mention' } }]);

  // "Cmd/Ctrl+Enter" setting: plain Enter is a newline and is left to the editor; Cmd+Enter submits.
  const mod = await run({ shortcut: 'modEnter', keys: [{}, { metaKey: true }] });
  assert.deepEqual(mod.results, [false, true]);
  assert.deepEqual(mod.events.map(e => e[0]), ['revert', 'ctxSend']);

  // Clicking the inline send button also takes the direct path.
  const click = await run({ keys: [], click: true });
  assert.deepEqual(click.results, [true]);
  assert.deepEqual(click.events.map(e => e[0]), ['revert', 'ctxSend']);

  // Cancelling during the deferred attachment upload invalidates the send before conversation rewind.
  const cancelledUpload = await run({ keys: [{}], upload: true, cancel: true });
  assert.deepEqual(cancelledUpload.events, []);
  assert.equal(cancelledUpload.adapter.pendingEdit, null);

  // Once rewind starts it cannot be cancelled; the validated edit is sent exactly once.
  const finishedUpload = await run({ keys: [{}], upload: true, holdRevert: true });
  assert.deepEqual(finishedUpload.events.map(e => e[0]), ['revert', 'ctxSend']);

  // A failed rewind leaves the active edit intact and permits retry.
  const failedRewind = await run({ keys: [{}], failRevert: true });
  assert.equal(failedRewind.adapter.pendingEdit?.rewinding, false);
  assert.deepEqual(failedRewind.events.map(e => e[0]), ['revert']);

  // If native send fails after a successful rewind, edited content is returned to the composer.
  const failedSend = await run({ keys: [{}], failSend: true });
  assert.deepEqual(failedSend.events.map(e => e[0]), ['revert', 'ctxSend']);
  assert.deepEqual(failedSend.goalEdits, []);
  assert.deepEqual(failedSend.detected, ['prior goal']);
  assert.ok(JSON.stringify(failedSend.recoveredEditor).includes('edited text'));

  // A resolved failure status follows the same recovery path as a rejected send.
  const failedStatus = await run({ keys: [{}], failSend: 'status' });
  assert.deepEqual(failedStatus.events.map(e => e[0]), ['revert', 'ctxSend']);
  assert.ok(JSON.stringify(failedStatus.recoveredEditor).includes('edited text'));

});

test('switching to another message in the same conversation cannot overwrite an unfinished edit or its attachments', async () => {
  const state = { text: 'bottom-draft', media: [{ uri: 'bottom-draft.png' }] };
  let focusCount = 0;
  const editor = {
    getEditorState: () => ({ toJSON: () => ({ root: state.text }) }),
    setEditorState: value => { state.text = value; },
    focus: () => { focusCount++; }
  };
  const box = {
    lexicalRef: { current: editor },
    getMediaAttachments: () => state.media,
    setMediaAttachments: value => { state.media = value; },
    floatingContentRef: { current: {} }
  };
  const makeNode = () => ({
    dataset: {}, className: '', textContent: '', children: [],
    append(...items) { for (const item of items) { item.parentNode = this; this.children.push(item); } },
    addEventListener() {}, remove() {}
  });
  const inputBox = makeNode();
  const bottomDock = { isConnected: true, children: [inputBox], insertBefore(node) { node.parentNode = this; } };
  inputBox.parentNode = bottomDock; inputBox.parentElement = bottomDock;
  const chat = { stepHandler: { async revertToIndex() {} }, async sendMessage(payload) { return payload; } };
  const makeElement = (index, text) => ({
    isConnected: true, setAttribute() {}, removeAttribute() {}, prepend() {},
    closest: () => ({ querySelector: () => inputBox }),
    '__reactFiber$fixture': {
      tag: 0,
      memoizedProps: { cascadeId: 'conv-a', metadata: { index }, step: { items: [{ chunk: { case: 'text', value: text } }], media: [{ uri: `message-${index}.png` }] } },
      return: { ...{ tag: 10, type: {}, memoizedProps: { value: chat } }, return: { tag: 10, type: {}, memoizedProps: { value: { inputBoxRef: { current: box }, getLexicalEditor: () => editor } }, return: null } }
    }
  });
  const first = makeElement(4, 'first original');
  const second = makeElement(8, 'second original');
  const context = vm.createContext({
    document: { querySelector: () => first, createElement: makeNode },
    HU: metadata => metadata.index,
    LN: items => JSON.stringify({ root: { items } }),
    IJ: (_, value) => JSON.parse(value),
    I: { CascadeConfigSchema: {} }, tc: (_, value) => structuredClone(value), Wb: (_, value) => value
  });
  boot(context);
  const adapter = context.__agyNativeAdapter;
  await adapter.beginEdit(first);
  state.text = 'unfinished edited text';
  state.media = [...state.media, { uri: 'edit-only.png' }];
  const pending = adapter.pendingEdit;
  const beforeMedia = state.media;
  await assert.rejects(() => adapter.beginEdit(second), /请先完成或取消当前消息的编辑/);
  assert.equal(adapter.pendingEdit, pending);
  assert.equal(adapter.pendingEdit.stepIndex, 4);
  assert.equal(state.text, 'unfinished edited text');
  assert.equal(state.media, beforeMedia);
  assert.equal(adapter.getSuspendedEdit('conv-a'), null);
  const focusedBefore = focusCount;
  assert.equal(await adapter.beginEdit(first), pending);
  assert.equal(focusCount, focusedBefore + 1);
  assert.equal(state.text, 'unfinished edited text');
  assert.equal(state.media, beforeMedia);
  assert.equal(adapter.cancelEdit(), true);
  assert.deepEqual(state.text, { root: 'bottom-draft' });
  assert.deepEqual(JSON.parse(JSON.stringify(state.media)), [{ uri: 'bottom-draft.png' }]);
});


test('finalResponseText keeps only the answer after the last tool call', () => {
  const context = vm.createContext({ document: { querySelector: () => null }, I: { CascadeConfigSchema: {} }, tc: (_, v) => v, Wb: (_, v) => v });
  boot(context);
  const at = steps => ({ '__reactFiber$x': { memoizedProps: {}, return: { memoizedProps: { steps }, return: null } } });
  const planner = (response, toolCalls = []) => ({ step: { case: 'plannerResponse', value: { response, toolCalls } } });
  const { finalResponseText } = context.__agyNativeAdapter;
  assert.equal(finalResponseText(at([
    { step: { case: 'userInput', value: {} } },
    planner('Let me look.', [{ id: 't1' }]),
    { step: { case: 'runCommand', value: {} } },
    planner('Found it, checking once more.', [{ id: 't2' }]),
    planner('Here is the fix.'),
    { step: { case: 'notifyUser', value: { message: 'Done.' } } }
  ])), 'Here is the fix.\n\nDone.');
  // A reply that ends on a tool call falls back to the last thing said.
  assert.equal(finalResponseText(at([planner('Only text', [{ id: 't' }])])), 'Only text');
  assert.equal(finalResponseText({}), '');
});



test('sidePanelV2.conversationPanes discovers /btw subtree and suppresses unread count while open',()=>{
  const reduxState={
    trajectorySummaries:{
      summaries:{
        'main-1':{lastModifiedTime:{seconds:10},annotations:{lastUserViewTime:{seconds:10}}},
        'sq-open':{trajectoryType:22,lastModifiedTime:{seconds:20},annotations:{lastUserViewTime:{seconds:5}}}
      }
    },
    sidePanel:{conversationPanes:{'main-1':{isPaneOpen:true}}},
    sidePanelV2:{conversationPanes:{'main-1':{activeTabId:'side_question__sq-open',tabs:[{id:'side_question__sq-open',content:{type:'sideQuestionView',sideQuestionView:{cascadeId:'sq-open',parentCascadeId:'main-1'}}}]}}}
  };
  const reduxStore={getState:()=>reduxState,dispatch(){},subscribe:()=>()=>{}};
  const root={'__reactFiber$x':{tag:10,type:{},memoizedProps:{value:{store:reduxStore}},return:null}};
  const context=vm.createContext({document:{querySelector:sel=>sel==='#root'?{firstElementChild:root}:null,querySelectorAll:()=>[]}});
  const adapter=boot(context);
  const snap=adapter.btwTreeSnapshot();
  assert.equal(snap.parentByChild['sq-open'],'main-1');
  assert.equal(adapter.unreadCount('main-1',true),0);
  reduxState.sidePanel.conversationPanes['main-1'].isPaneOpen=false;
  assert.equal(adapter.unreadCount('main-1',true),1);
});
