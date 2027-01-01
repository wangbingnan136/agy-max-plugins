(() => {
  const adapter = globalThis.__agyNativeAdapter;
  if (!adapter || typeof adapter.extend !== 'function' || !adapter.kit) return;
  const kit = adapter.kit;
  let disposed = false;

  const validCascadeId = kit.validCascadeId;
  const activeRouteCascadeId = kit.activeRouteCascadeId;
  const refreshSidebarList = kit.refreshSidebarList;

  let stageUpdatesEnabled=false,goalBarEnabled=false,inlineImagesEnabled=false,prefixLockEnabled=false,docCompactEnabled=false;
  const frozenPlannerSnapshots=new Map();
  const conversationGoals=new Map(),goalDetectListeners=new Set(),editRevertListeners=new Set();
  let pendingEdit=null;
  const suspendedEdits=new Map();
  const submittingEdits=new Map();
  const editListeners=new Set();
  const notifyEdit=()=>{for(const listener of editListeners)listener(pendingEdit);};
  let busyEditCid='';
  function syncEditBusy(){
    const cid=pendingEdit?.cascadeId||'';
    if(busyEditCid&&busyEditCid!==cid)kit.setConversationBusy(busyEditCid,false);
    if(cid&&busyEditCid!==cid)kit.setConversationBusy(cid,true);
    busyEditCid=cid;
  }
  function onEditChange(listener){editListeners.add(listener);return()=>editListeners.delete(listener);}
  function onGoalDetected(listener){goalDetectListeners.add(listener);return()=>goalDetectListeners.delete(listener);}
  function onEditReverted(listener){editRevertListeners.add(listener);return()=>editRevertListeners.delete(listener);}
  const SLASH_GOAL_RE=/^\/goal(?=$|[^A-Za-z0-9_-])/i;
  const SLASH_GOAL_STRIP_RE=/^\/goal(?=$|[^A-Za-z0-9_-])\s*/i;
  const PASTE_APPENDIX_RE=/\n\n---\n\[(?:Pasted text #\d+|Document:)[\s\S]*$/;
  function userMessageText(element){
    const msg=userMessage(element);
    if(!msg?.step?.items)return '';
    return kit.extractItemsPlainText(msg.step.items).replace(SLASH_GOAL_STRIP_RE,'').replace(PASTE_APPENDIX_RE,'').trim();
  }
  const goalGuardrailRules={
    run_tests:'Run relevant automated tests or verification commands and ensure they pass before declaring completion.',
    minimal_diff:'Make only the smallest necessary surgical changes; do not refactor unrelated code or formatting.',
    no_new_deps:'Do not introduce new third-party dependencies unless explicitly requested.',
    final_summary:'Include a concise summary of modified files and verification results upon completion.'
  };
  function buildGoalPromptRule(goal){
    if(!goal||typeof goal!=='object')return '';
    if(goal.status==='cleared'&&goal.clearedNative){
      return 'The user explicitly cancelled and cleared the previous /goal for this conversation. Include <!-- GOAL_CANCELLED --> in your response and follow only the latest user request.';
    }
    if(goal.status==='paused'&&goal.pausedNative){
      return 'The previous /goal for this conversation is currently paused. Include <!-- GOAL_CANCELLED --> in your response so automatic goal continuation stays paused, and address only the latest user request.';
    }
    if(goal.status==='active'&&goal.text){
      const checks=Array.isArray(goal.checklist)?goal.checklist.filter(it=>it&&typeof it.text==='string'&&it.text.trim()):[];
      const checklistBlock=checks.length?`\n\nAcceptance Checklist (every item must be satisfied before emitting <!-- GOAL_COMPLETE -->):\n${checks.map(it=>`- [${it.done?'x':' '}] ${it.text.trim()}`).join('\n')}`:'';
      const rails=Array.isArray(goal.guardrails)?goal.guardrails.map(id=>goalGuardrailRules[id]).filter(Boolean):[];
      const guardrailBlock=rails.length?`\n\nExecution Guardrails:\n${rails.map(rule=>`- ${rule}`).join('\n')}`:'';
      const refNotes=[];
      if(/\[Pasted text #\d+/.test(goal.text))refNotes.push('Each [Pasted text #N] above stands for text the user pasted in full into the message that set this goal; read it there.');
      if(/\[Document #\d+:/.test(goal.text))refNotes.push('Each [Document #N: ...] above refers to a compacted document attached to the message that set this goal; read its index card and disk paths there.');
      const pasteNote=refNotes.length?`\n\n${refNotes.join('\n')}`:'';
      return `Active Conversation Goal (treat this as the authoritative current objective, superseding any earlier /goal wording if edited):\n<GOAL>\n${goal.text}${checklistBlock}${guardrailBlock}${pasteNote}\n</GOAL>\nWork thoroughly until every requirement of this goal is fulfilled. Include <!-- GOAL_COMPLETE --> only when this exact goal is completely satisfied, or <!-- GOAL_CANCELLED --> if cancelled.`;
    }
    return '';
  }
  const TAIL_CTX_PROVIDER='__agy_tail_ctx__';
  function isHiddenTailItem(item){
    const sc=item?.chunk?.case==='item'?item.chunk.value?.scopeItem:(item?.scopeItem||null);
    return sc?.case==='dynamicContext'&&sc.value?.providerLabel===TAIL_CTX_PROVIDER;
  }
  function slashCommandNameOf(item){
    if(item?.chunk?.case==='slashCommand')return String(item.chunk.value?.name||item.chunk.value||'').trim();
    const sc=item?.chunk?.case==='item'?item.chunk.value?.scopeItem:(item?.scopeItem||null);
    if(sc?.case==='slashCommand')return String(sc.value?.info?.name||sc.value?.name||'').trim();
    return '';
  }
  function stripHiddenTailItems(items){
    return Array.isArray(items)?items.filter(it=>!isHiddenTailItem(it)):items;
  }
  function buildTailContextChunk(text){
    const body=String(text||'').trim();
    if(!body)return null;
    const schemas=globalThis.__agyNativeBindings?.commonSchemas||(typeof I==='object'?I:null);
    const dcInit={providerLabel:TAIL_CTX_PROVIDER,itemValue:body,itemLabel:'',uri:'',description:''};
    const dc=(schemas?.DynamicContextScopeItemSchema&&typeof Wb==='function')?Wb(schemas.DynamicContextScopeItemSchema,dcInit):dcInit;
    const csiInit={scopeItem:{case:'dynamicContext',value:dc}};
    const csi=(schemas?.ContextScopeItemSchema&&typeof Wb==='function')?Wb(schemas.ContextScopeItemSchema,csiInit):csiInit;
    const itemSchema=(typeof I==='object'&&I?.TextOrScopeItemSchema)||schemas?.TextOrScopeItemSchema||null;
    const chunkInit={chunk:{case:'item',value:csi}};
    return (itemSchema&&typeof Wb==='function')?Wb(itemSchema,chunkInit):chunkInit;
  }
  function resolveStaticPlannerFlags(cascadeId=''){
    if(prefixLockEnabled&&cascadeId&&frozenPlannerSnapshots.has(cascadeId)){
      return frozenPlannerSnapshots.get(cascadeId);
    }
    return {stageUpdates:stageUpdatesEnabled};
  }
  function collectTailPromptNotes(cascadeId='',inlineImagePromptOverride=null,{skipGoal=false}={}){
    if(!prefixLockEnabled)return '';
    const notes=[];
    const goalRule=!skipGoal&&goalBarEnabled&&cascadeId?buildGoalPromptRule(conversationGoals.get(cascadeId)):'';
    if(goalRule)notes.push(goalRule);
    const inlineImageRule=inlineImagesEnabled
      ?(inlineImagePromptOverride!==null?inlineImagePromptOverride:(globalThis.__agyInlineImages?.buildPromptSectionForCascade?.(cascadeId)||''))
      :'';
    if(inlineImageRule)notes.push(inlineImageRule);
    // Other plugins (e.g. cache keep-alive) can contribute notes to the same prefix-locked tail.
    const extra=kit.collectTailNotes(cascadeId);
    if(extra)notes.push(extra);
    return notes.join('\n\n');
  }
  function configureRequest(base,cascadeId='',inlineImagePromptOverride=null) {
    const config=tc(I.CascadeConfigSchema,base);
    const targetCid=cascadeId||activeRouteCascadeId();
    const staticFlags=resolveStaticPlannerFlags(targetCid);
    if(staticFlags.stageUpdates){
      config.plannerConfig ||= Wb(I.CascadePlannerConfigSchema,{});
      config.plannerConfig.noToolExplanation=false;
      config.plannerConfig.noToolSummary=false;
    }
    const goalRule=(!prefixLockEnabled&&goalBarEnabled&&targetCid)?buildGoalPromptRule(conversationGoals.get(targetCid)):'';
    const inlineImageRule=(!prefixLockEnabled&&inlineImagesEnabled)
      ?(inlineImagePromptOverride!==null?inlineImagePromptOverride:(globalThis.__agyInlineImages?.buildPromptSectionForCascade?.(targetCid)||''))
      :'';
    if(goalRule||inlineImageRule){
      config.plannerConfig ||= Wb(I.CascadePlannerConfigSchema,{});
      const prompts=config.plannerConfig.promptSectionCustomizationConfig||Wb(I.PromptSectionCustomizationConfigSchema,{});
      const names=['powertools_active_goal','powertools_inline_images'];
      prompts.appendPromptSections=[...(prompts.appendPromptSections||[]).filter(p=>!names.includes(p.title)),
        ...(goalRule?[Wb(I.PromptSectionSchema,{title:names[0],content:goalRule})]:[]),
        ...(inlineImageRule?[Wb(I.PromptSectionSchema,{title:names[1],content:inlineImageRule})]:[])];
      config.plannerConfig.promptSectionCustomizationConfig=prompts;
    }
    return config;
  }
  function hasActiveGoalOverrides(){
    if(!goalBarEnabled||!conversationGoals.size)return false;
    for(const g of conversationGoals.values()){
      if((g?.status==='active'&&g.text)||(g?.status==='cleared'&&g.clearedNative)||(g?.status==='paused'&&g.pausedNative))return true;
    }
    return false;
  }
  function detectOutgoingGoal(payload,edit=null){
    if(!goalBarEnabled||!payload?.cascadeId)return null;
    const raw=kit.extractItemsPlainText(payload.items);
    const hasSlash=SLASH_GOAL_RE.test(raw)||(Array.isArray(payload.items)&&payload.items.some(it=>/^\/?goal$/i.test(slashCommandNameOf(it))));
    if(!hasSlash)return null;
    const cleanText=raw.replace(SLASH_GOAL_STRIP_RE,'').replace(PASTE_APPENDIX_RE,'').trim()||'目标任务';
    const priorExec=kit.executionState(payload.cascadeId);
    const editingStep=Number.isInteger(edit?.stepIndex)&&edit.stepIndex>=0?edit.stepIndex:-1;
    const activeAfterStepIndex=editingStep>=0
      ? editingStep-1
      : Math.max(priorExec?.lastStepIndex??-1,priorExec?.turnStartStepIndex??-1);
    const now=Date.now();
    const optimistic={
      text:cleanText,status:'active',startedAtMs:now,updatedAtMs:now,activeAfterStepIndex,custom:false,optimistic:true,
      ...(editingStep>=0?{editedStepIndex:editingStep,stepIndex:editingStep}:{})
    };
    conversationGoals.set(payload.cascadeId,optimistic);
    for(const fn of goalDetectListeners){try{fn(payload.cascadeId,optimistic);}catch{}}
    return optimistic;
  }
  function pauseDetectedGoal(cascadeId,detected){
    if(!detected||!cascadeId||conversationGoals.get(cascadeId)!==detected)return;
    const paused={...detected,status:'paused',pausedElapsedMs:Math.max(0,Date.now()-(detected.startedAtMs||Date.now())),updatedAtMs:Date.now()};
    conversationGoals.delete(cascadeId);
    for(const fn of goalDetectListeners){try{fn(cascadeId,paused);}catch{}}
  }
  function prepareGoal(payload,edit,state){
    const cid=payload?.cascadeId;
    const previous=edit&&cid?conversationGoals.get(cid):null;
    const source=previous?.stepIndex>=0?previous.stepIndex:(previous?.activeAfterStepIndex??-1);
    if(previous&&Number.isInteger(edit.stepIndex)&&source>=edit.stepIndex){
      state.revertedGoal=previous;
      conversationGoals.delete(cid);
    }
    state.detectedGoal=detectOutgoingGoal(payload,edit);
    if(previous&&state.detectedGoal)state.revertedGoal=previous;
  }
  function restoreEditGoal(cid,state){
    if(!cid||(!state.revertedGoal&&!state.detectedGoal))return;
    const current=conversationGoals.get(cid);
    if(current&&current!==state.detectedGoal)return;
    const previous=state.revertedGoal||null;
    if(previous)conversationGoals.set(cid,previous);
    else conversationGoals.delete(cid);
    for(const fn of goalDetectListeners){try{fn(cid,previous);}catch{}}
  }
  function notifyEditReverted(edit,detected){
    for(const fn of editRevertListeners){try{fn(edit.cascadeId,edit.stepIndex,Boolean(detected));}catch{}}
  }
  async function onPrepare(ctx){
    if(ctx.type!=='send'||ctx.internal)return;
    const featureOn=kit.isEnabled();
    // Keep draft paste chips recoverable even while the master switch is off.
    if(!featureOn&&!globalThis.__agyLongPaste?.hasDrafts)return;
    if(ctx.chatFlow)return;
    ctx.chatFlow={inlinePrompt:'',longPaste:null,detectedGoal:null,revertedGoal:null,editPath:false};
    const edit=pendingEdit&&ctx.payload?.cascadeId===pendingEdit.cascadeId?pendingEdit:null;
    const direct=submittingEdits.get(ctx.payload?.cascadeId)?.directGoal;
    let outgoing=ctx.payload;
    const inlinePrepared=featureOn&&inlineImagesEnabled
      ?globalThis.__agyInlineImages?.prepareOutgoingPayload?.(outgoing)
      :null;
    if(inlinePrepared){
      outgoing=inlinePrepared.payload||outgoing;
      ctx.chatFlow.inlinePrompt=inlinePrepared.promptSection||'';
    }
    let longPaste=null;
    ctx.postSuccess.push(()=>{
      globalThis.__agyInlineImages?.onMessageSent?.(outgoing?.cascadeId||'');
      longPaste?.commit?.();
    });
    ctx.postError.push(()=>{
      const cid=ctx.payload?.cascadeId||'';
      if(direct)return;
      if(ctx.chatFlow.editPath){
        restoreEditGoal(cid,ctx.chatFlow);
        return;
      }
      longPaste?.recover?.();
      pauseDetectedGoal(cid,ctx.chatFlow.detectedGoal);
    });
    try{
      longPaste=globalThis.__agyLongPaste?.prepareOutgoingPayload?.(outgoing,edit?.box);
      if(longPaste)outgoing=await longPaste.build(()=>!edit||pendingEdit===edit);
      if(edit&&pendingEdit!==edit)throw new Error('Agy Max: edit cancelled');
    }catch(error){
      ctx.markFailed(error);
      ctx.abort(error);
      return;
    }
    ctx.chatFlow.longPaste=longPaste;
    ctx.payload=outgoing;
    const outCid=outgoing?.cascadeId||'';
    // Direct edits may re-enter the native request pipeline after the composer has been restored.
    if(direct)ctx.chatFlow.detectedGoal=direct.detectedGoal;
    else if(featureOn)prepareGoal(outgoing,edit,ctx.chatFlow);
    ctx.captureTemplate();
    if(featureOn&&prefixLockEnabled&&outCid&&!frozenPlannerSnapshots.has(outCid)){
      frozenPlannerSnapshots.set(outCid,{stageUpdates:stageUpdatesEnabled});
    }
    const rawPlain=kit.extractItemsPlainText(outgoing?.items);
    const isSlashCompact=/^\/compact(?:\s|$)/i.test(rawPlain)||(Array.isArray(outgoing?.items)&&outgoing.items.some(it=>/^\/?compact$/i.test(slashCommandNameOf(it))));
    if(featureOn&&prefixLockEnabled&&outCid&&!isSlashCompact&&Array.isArray(outgoing?.items)){
      // On the initial /goal turn itself, <USER_REQUEST> and the native /goal slash command already carry the goal text.
      const tailNotes=collectTailPromptNotes(outCid,ctx.chatFlow.inlinePrompt,{skipGoal:Boolean(ctx.chatFlow.detectedGoal)});
      const tailChunk=buildTailContextChunk(tailNotes);
      const cleanedItems=stripHiddenTailItems(outgoing.items);
      if(tailChunk)ctx.payload={...outgoing,items:[...cleanedItems,tailChunk]};
      else if(cleanedItems.length!==outgoing.items.length)ctx.payload={...outgoing,items:cleanedItems};
    }
  }
  function onConfigure(ctx){
    if(!kit.isEnabled())return;
    if(ctx.type==='resolve'){
      const hasConfigOverride=prefixLockEnabled||stageUpdatesEnabled||inlineImagesEnabled||hasActiveGoalOverrides();
      if(!hasConfigOverride)return;
      ctx.config=configureRequest(ctx.config,ctx.cascadeId||'',ctx.internal?'':null);
      return;
    }
    if(ctx.type!=='send')return;
    const outCid=ctx.payload?.cascadeId||'';
    const inlinePrompt=ctx.chatFlow?.inlinePrompt||'';
    const hasFrozenSnap=Boolean(prefixLockEnabled&&outCid&&frozenPlannerSnapshots.has(outCid));
    const activeConfigOverride=ctx.internal
      ?(hasFrozenSnap||stageUpdatesEnabled)
      :(hasFrozenSnap||stageUpdatesEnabled||(!prefixLockEnabled&&(hasActiveGoalOverrides()||Boolean(inlinePrompt))));
    if(activeConfigOverride){
      ctx.payload={...ctx.payload,cascadeConfig:configureRequest(Wb(I.CascadeConfigSchema,ctx.payload.cascadeConfig||{}),outCid,ctx.internal?'':inlinePrompt)};
    }
  }
  function checkEditResult(result){
    if(result?.status==='failed'||result?.ok===false)throw result.error||new Error('编辑消息发送失败');
  }
  async function onSendEdit(ctx){
    if(ctx.type!=='send'||ctx.internal||!kit.isEnabled())return;
    const edit=pendingEdit&&ctx.payload?.cascadeId===pendingEdit.cascadeId?pendingEdit:null;
    if(!edit)return;
    if(edit.submitting){ctx.abort(new Error('Agy Max: edit already submitting'));return;}
    edit.submitting=true;
    submittingEdits.set(edit.cascadeId,edit);
    ctx.chatFlow=ctx.chatFlow||{inlinePrompt:'',longPaste:null,detectedGoal:null,revertedGoal:null,editPath:false};
    ctx.chatFlow.editPath=true;
    const outCid=ctx.payload?.cascadeId||'';
    try{
      pendingEdit=null;suspendedEdits.delete(edit.cascadeId);restoreComposerHome(edit);syncEditBusy();notifyEdit();
      const optimisticRevert=edit.optimistic?.applyOptimisticRevert?.(edit.cascadeId,edit.stepIndex-1);
      try{
        await kit.sendService().cancelCascadeInvocation?.({cascadeId:edit.cascadeId}).catch(()=>{});
        await edit.stepHandler.revertToIndex(edit.cascadeId,edit.stepIndex-1,{conversationOnly:true});
        const inlinePrompt=ctx.chatFlow.inlinePrompt||'';
        const hasFrozenSnap=Boolean(prefixLockEnabled&&outCid&&frozenPlannerSnapshots.has(outCid));
        const activeConfigOverride=hasFrozenSnap||stageUpdatesEnabled||(!prefixLockEnabled&&(hasActiveGoalOverrides()||Boolean(inlinePrompt)));
        const nextPayload={
          ...ctx.payload,
          ...(ctx.payload.artifactComments?.length?{}:{artifactComments:edit.comments.artifactComments}),
          ...(ctx.payload.fileDiffComments?.length?{}:{fileDiffComments:edit.comments.fileDiffComments}),
          ...(ctx.payload.fileComments?.length?{}:{fileComments:edit.comments.fileComments}),
          cascadeConfig:activeConfigOverride?configureRequest(Wb(I.CascadeConfigSchema,ctx.payload.cascadeConfig||{}),outCid,inlinePrompt):ctx.payload.cascadeConfig
        };
        delete nextPayload.deliveryStrategy;
        const res=await ctx.callNative(nextPayload);
        checkEditResult(res);
        ctx.markSent();
        notifyEditReverted(edit,ctx.chatFlow.detectedGoal);
        return {handled:res};
      }catch(error){
        restoreFailedEditDraft(edit,ctx.payload?.items||[],ctx.payload?.media||[]);
        ctx.markFailed(error);
        throw error;
      }finally{optimisticRevert?.dispose?.();}
    }finally{edit.submitting=false;edit.rewinding=false;submittingEdits.delete(edit.cascadeId);syncEditBusy();}
  }
  function setGoalBar(enabled){goalBarEnabled=enabled===true;}
  function setPrefixLock(enabled){prefixLockEnabled=enabled===true;if(!prefixLockEnabled)frozenPlannerSnapshots.clear();syncScopePill();}
  let originalScopePill=null,wrappedScopePill=null;
  // Long-paste chips and the hidden tail context render through the native scope-pill hook.
  function syncScopePill(){
    const name=kit.hookNames?.contextScopePill;
    if(!name||typeof globalThis[name]!=='function')return;
    originalScopePill ||= globalThis[name];
    wrappedScopePill ||= function AgyTailHiddenScopePill(props){
      const dc=props?.item?.scopeItem?.case==='dynamicContext'?props.item.scopeItem.value:null;
      if(dc?.providerLabel===TAIL_CTX_PROVIDER)return null;
      const paste=globalThis.__agyLongPaste;
      if(paste&&dc&&(dc.providerLabel===paste.provider||dc.providerLabel===paste.sentProvider))return paste.renderMention(dc,typeof B!=='undefined'?B:null);
      return originalScopePill.apply(this,arguments);
    };
    const pasteState=globalThis.__agyLongPaste;
    const want=(kit.isEnabled()&&(prefixLockEnabled||Boolean(pasteState)))||Boolean(pasteState?.hasDrafts);
    if(want){if(globalThis[name]===originalScopePill)globalThis[name]=wrappedScopePill;}
    else if(globalThis[name]===wrappedScopePill)globalThis[name]=originalScopePill;
  }
  function getFrozenPlannerSnapshot(cascadeId=''){return cascadeId?(frozenPlannerSnapshots.get(cascadeId)||null):null;}
  function setInlineImages(enabled){inlineImagesEnabled=enabled===true;globalThis.__agyInlineImages?.setEnabled?.(kit.isEnabled()&&inlineImagesEnabled);}
  function setInlineImagesLanguage(lang){globalThis.__agyInlineImages?.setLanguage?.(lang);}
  function setDocCompact(enabled){docCompactEnabled=enabled===true;}
  function setConversationGoal(cascadeId,goal){
    if(!cascadeId)return;
    if(!goal||(goal.status!=='active'&&!(goal.status==='cleared'&&goal.clearedNative)&&!(goal.status==='paused'&&goal.pausedNative))){
      conversationGoals.delete(cascadeId);
    }else{
      conversationGoals.set(cascadeId,goal);
    }
  }
  function finalResponseFromSteps(steps) {
    let trailing = [], lastText = '';
    for (const item of Array.isArray(steps) ? steps : []) {
      const c = item?.step?.case, v = item?.step?.value;
      if (!c || ['userInput', 'systemMessage', 'checkpoint', 'ephemeralMessage'].includes(c)) continue;
      const text = String(c === 'plannerResponse' ? (v?.modifiedResponse || v?.response || '') : c === 'notifyUser' ? (v?.message || '') : '').trim();
      if (text) lastText = text;
      const resets = c === 'plannerResponse' ? Boolean(v?.toolCalls?.length) : c !== 'notifyUser';
      if (resets) trailing = [];
      else if (text) trailing.push(text);
    }
    return (trailing.length ? trailing.join('\n\n') : lastText).trim();
  }
  function finalResponseText(element) {
    for (let node = kit.fiber(element); node; node = node.return) {
      const steps = node.memoizedProps?.steps;
      if (Array.isArray(steps) && steps.length) return finalResponseFromSteps(steps);
    }
    return '';
  }
  function userMessage(element) {
    for (let node = kit.fiber(element); node; node = node.return) {
      const props = node.memoizedProps;
      if (props?.step?.items && props.metadata && props.cascadeId) return props;
    }
    return null;
  }
  const domOf = () => globalThis.__agyNativeAdapter?.dom || null;
  function navigateTurn(turn) {
    const dom = domOf();
    const source = dom?.query?.('userInputStep') || dom?.query?.('agentResponse') || document.querySelector('[data-testid="user-input-step"],[data-testid="agent-response"]');
    const nav=kit.providers(source).find(p=>typeof p.value?.jumpTo==='function'&&Array.isArray(p.value.turns))?.value;
    const index=nav?.turns.findIndex(item=>item.startStepIndex===turn.stepIndexStart)??-1;
    if(index>=0){nav.jumpTo(index);return true;}
    const steps = dom?.queryAll ? dom.queryAll('userInputStep') : document.querySelectorAll('[data-testid="user-input-step"]');
    for(const element of steps){
      const message=userMessage(element);
      if(message&&HU(message.metadata)===turn.stepIndexStart){element.scrollIntoView({behavior:'smooth',block:'start'});return true;}
    }
    return false;
  }
  function replaceText(items, text) {
    let inserted = false;
    const result = stripHiddenTailItems(items || []).flatMap(item => {
      if (item.chunk?.case !== 'text') return [item];
      if (inserted) return [];
      inserted = true;
      return [{ ...item, chunk: { case: 'text', value: text } }];
    });
    if (!inserted) result.unshift({ chunk: { case: 'text', value: text } });
    return result;
  }
  async function editAndResend(element, text) {
    if (!text.trim()) throw new Error('请输入消息');
    const message = userMessage(element);
    const context = kit.providers(element).find(p => typeof p.value?.sendMessage === 'function' && p.value?.stepHandler)?.value;
    if (!message || !context?.stepHandler?.revertToIndex) throw new Error('当前消息不支持编辑');
    const stepIndex = HU(message.metadata);
    const items = replaceText(message.step.items, text);
    let reverted = false;
    try {
      // This option explicitly preserves workspace files.
      await context.stepHandler.revertToIndex(message.cascadeId, stepIndex - 1, { conversationOnly: true });
      reverted = true;
      const result=await context.sendMessage({ type: 1, cascadeId: message.cascadeId, items, media: message.step.media || [], resend: 'edit',
        commentOverrides: { artifactComments: message.step.artifactComments || [], fileDiffComments: message.step.fileDiffComments || [], fileComments: message.step.fileComments || [] } });
      checkEditResult(result);
      return { conversationId: message.cascadeId, replacedStepIndex: stepIndex };
    } catch (error) {
      if (reverted) {
        const box = context.inputBoxRef?.current;
        const editor = box?.lexicalRef?.current;
        if (editor && typeof IJ === 'function' && typeof LN === 'function') {
          editor.setEditorState(IJ(editor, LN(items)));
          box.setMediaAttachments?.(message.step.media || []);
        }
      }
      throw error;
    }
  }
  function nextBranchTitle(sourceTitle, existingTitles = []) {
    const base = String(sourceTitle || '').trim().replace(/\s*\(\d+\)$/, '').trim() || '分支会话';
    const taken = new Set((existingTitles || []).map(item => String(item || '').trim()).filter(Boolean));
    let index = 1;
    while (taken.has(`${base} (${index})`)) index++;
    return `${base} (${index})`;
  }
  async function renameForkedConversation(sourceId, newId, fallbackTitle = '') {
    if (!sourceId || !newId || sourceId === newId) return null;
    const svc = kit.service();
    if (typeof svc.updateConversationAnnotations !== 'function') return null;
    const map = kit.store()?.getState?.()?.trajectorySummaries?.summaries || {};
    const sourceEntry = map[sourceId];
    const domSourceTitle = typeof document !== 'undefined'
      ? document.querySelector?.(`a[href="/c/${sourceId}"],a[href^="/c/${sourceId}?"]`)?.textContent?.trim()
      : '';
    const sourceTitle = (sourceEntry?.annotations?.title || sourceEntry?.summary || domSourceTitle || fallbackTitle || '').trim();
    const summaryTitles = Object.values(map).map(entry => (entry?.annotations?.title || entry?.summary || '').trim());
    const domTitles = typeof document !== 'undefined'
      ? [...(document.querySelectorAll?.('a[href^="/c/"]') || [])].map(el => el.textContent?.trim())
      : [];
    const title = nextBranchTitle(sourceTitle, [...summaryTitles, ...domTitles]);
    const annotations = typeof YF === 'object' && YF?.ConversationAnnotationsSchema && typeof Wb === 'function'
      ? Wb(YF.ConversationAnnotationsSchema, { title })
      : { title };
    const apply = () => svc.updateConversationAnnotations([newId], annotations, true);
    try { await apply(); } catch {}
    if (typeof setTimeout === 'function') setTimeout(() => { void Promise.resolve(apply()).catch(() => {}); }, 450);
    return title;
  }
  async function hydrateMedia(media,stepHandler){
    return (await Promise.all((media||[]).map(async item=>{
      if(item?.uri&&!(item.payload?.case==='inlineData'&&item.payload.value?.length>0)){
        const url=stepHandler?.resolveArtifactUrl?.(item.uri);
        if(url&&typeof fetch==='function'){
          try{const res=await fetch(url);if(res.ok){const bytes=new Uint8Array(await res.arrayBuffer());return{...item,uri:'',payload:{case:'inlineData',value:bytes}};}}catch{}
        }
      }
      return item;
    }))).filter(Boolean);
  }
  function snapshotEditorState(editor){
    const state=editor?.getEditorState?.();
    let json=null;
    try{const raw=state?.toJSON?.();if(raw&&typeof raw==='object')json=JSON.stringify(raw);}catch{}
    return{state,json};
  }
  function applyEditorSnapshot(editor,snapshot){
    if(!editor?.setEditorState||!snapshot)return;
    try{
      if(snapshot.json&&typeof IJ==='function'){editor.setEditorState(IJ(editor,snapshot.json));return;}
    }catch{}
    try{if(snapshot.state)editor.setEditorState(snapshot.state);}catch{}
  }
  function restoreComposerHome(record){
    if(!record)return;
    try{
      if(record.inputBox&&record.homeParent&&record.homeParent.isConnected!==false){
        const refNode=record.homeNext?.parentNode===record.homeParent?record.homeNext:null;
        if(record.inputBox.parentNode!==record.homeParent||record.inputBox.nextSibling!==refNode){
          record.homeParent.insertBefore(record.inputBox,refNode);
        }
      }
      record.inlineHost?.remove?.();
      record.element?.removeAttribute?.('data-agy-editing-target');
    }catch{}
  }
  // The client's own "Send message" setting (Enter or Cmd/Ctrl+Enter), read from its app storage.
  let sendShortcut='enter';
  function refreshSendShortcut(){
    try{void Promise.resolve(globalThis.nativeStorage?.getItems?.()).then(items=>{sendShortcut=items?.sendMessageShortcut==='modEnter'?'modEnter':'enter';}).catch(()=>{});}catch{}
  }
  function isSendKey(event){
    if(event.key!=='Enter'||event.shiftKey||event.altKey||event.isComposing||event.keyCode===229)return false;
    const mod=Boolean(event.metaKey||event.ctrlKey);
    return sendShortcut==='modEnter'?mod:!mod;
  }
  function editDraftSnapshots(){
    return [pendingEdit?.savedSnapshot,...[...suspendedEdits.values()].flatMap(edit=>[edit.savedSnapshot,edit.editSnapshot])].filter(Boolean);
  }
  function restoreFailedEditDraft(edit, items, media){
    try{
      const draft=globalThis.__agyLongPaste?.editorItems?.(edit.editor)||[];
      const divider=draft.length?[{chunk:{case:'text',value:'\n\n---\n[编辑重发失败，以下内容尚未发送]\n'}}]:[];
      edit.editor.setEditorState(IJ(edit.editor,LN([...draft,...divider,...items])));
      const restored=[...(edit.savedMedia||[])];
      for(const item of media)if(!restored.includes(item))restored.push(item);
      edit.box?.setMediaAttachments?.(restored);
    }catch{}
  }
  function inlineEditText(edit){
    try{
      const collect=node=>{
        if(!node||typeof node!=='object')return '';
        const paste=globalThis.__agyLongPaste?.originalForNode?.(node);
        if(paste!=null)return paste;
        const inlineNum=globalThis.__agyInlineImages?.parseMentionNodeInlineNumber?.(node);
        if(inlineNum)return `[Image #${inlineNum}]`;
        if(node.type==='linebreak')return '\n';
        if(typeof node.text==='string')return node.text;
        return Array.isArray(node.children)?node.children.map(collect).join(node.type==='root'?'\n':''):'';
      };
      const root=edit.editor?.getEditorState?.()?.toJSON?.()?.root;
      let hasPastedText=false;
      const findPaste=node=>{if(!node||typeof node!=='object')return;if(globalThis.__agyLongPaste?.originalForNode?.(node)!=null)hasPastedText=true;for(const child of node.children||[])findPaste(child);};
      findPaste(root);
      const text=collect(root);
      if(text)return hasPastedText?text:text.trim();
    }catch{}
    const ce=edit.inlineHost?.querySelector?.('[contenteditable="true"]');
    return String(ce?.innerText??ce?.textContent??'').trim();
  }
  // A conversation restored before our hook loaded keeps the original send closure, so the edit
  // never reaches the request pipeline and lands at the bottom. Revert and resend here instead.
  async function submitPendingEditDirectly(edit){
    if(!edit||pendingEdit!==edit||edit.submitting||typeof edit.sendMessage!=='function')return false;
    edit.submitting=true;
    let longPaste,text,items,media,reverted=false;
    try{
      const snapshot=snapshotEditorState(edit.editor);
      text=inlineEditText(edit);
      const rawMedia=[...(edit.box?.getMediaAttachments?.()||[])];
      const editorItems=globalThis.__agyLongPaste?.editorItems?.(edit.editor);
      if(!text&&!rawMedia.length&&!editorItems)return false;
      const sourceItems=editorItems||replaceText(edit.messageItems||[],text);
      const prepared=kit.isEnabled()&&inlineImagesEnabled
        ?globalThis.__agyInlineImages?.prepareOutgoingPayload?.({cascadeId:edit.cascadeId,items:sourceItems,media:rawMedia})
        :null;
      items=prepared?.payload?.items||sourceItems;
      media=prepared?.payload?.media||rawMedia;
      longPaste=globalThis.__agyLongPaste?.prepareOutgoingPayload?.({cascadeId:edit.cascadeId,items,media},edit.box);
      if(longPaste){
        const built=await longPaste.build(()=>pendingEdit===edit);
        if(pendingEdit!==edit||snapshotEditorState(edit.editor).json!==snapshot.json)return false;
        ({items,media}=built);
      }
      submittingEdits.set(edit.cascadeId,edit);
      await adapter.cancelInvocation?.(edit.cascadeId);
      if(pendingEdit!==edit)return false;
      edit.rewinding=true;
      await edit.stepHandler.revertToIndex(edit.cascadeId,edit.stepIndex-1,{conversationOnly:true});
      reverted=true;
      if(pendingEdit===edit)finishEdit(edit,true);
      else if(getSuspendedEdit(edit.cascadeId)?.source===edit)clearSuspendedEdits(edit.cascadeId);
      const payload={type:1,cascadeId:edit.cascadeId,items,media,resend:'edit',commentOverrides:edit.comments};
      edit.directGoal={};
      if(kit.isEnabled())prepareGoal(payload,edit,edit.directGoal);
      const result=await edit.sendMessage(payload);
      checkEditResult(result);
      notifyEditReverted(edit,edit.directGoal.detectedGoal);
      delete edit.directGoal;
      globalThis.__agyInlineImages?.onMessageSent?.(edit.cascadeId);
      longPaste?.commit?.();
      return true;
    }catch(error){
      if(edit.directGoal)restoreEditGoal(edit.cascadeId,edit.directGoal);
      if(reverted)restoreFailedEditDraft(edit,items,media);
      if(longPaste)longPaste.recover();
      else if(text)globalThis.__agyLongPaste?.recoverSendFailure?.(text);
      throw error;
    }finally{edit.submitting=false;edit.rewinding=false;submittingEdits.delete(edit.cascadeId);}
  }
  function mountInlineEdit({element,cascadeId,stepIndex,messageItems,chatCtx,optCtx,box,editor,inputBox,homeParent,homeNext,savedSnapshot,savedMedia,comments,label,cancelLabel}){
    refreshSendShortcut();
    let inlineHost=null;
    if(inputBox&&homeParent&&typeof document.createElement==='function'){
      inlineHost=document.createElement('div');
      inlineHost.dataset.agyEditorSlot='';
      inlineHost.dataset.testid='agy-inline-edit-host';
      inlineHost.className='w-full flex flex-col gap-1.5';
      const header=document.createElement('div');
      header.dataset.testid='agy-edit-banner';
      header.className='flex items-center justify-between gap-2 px-1 text-sm text-muted-foreground select-none';
      const title=document.createElement('span');
      title.className='truncate';
      title.textContent=label;
      const cancelButton=document.createElement('button');
      cancelButton.type='button';
      cancelButton.dataset.testid='agy-edit-cancel';
      cancelButton.className='shrink-0 px-2 py-0.5 rounded-md border border-border bg-card text-foreground hover:bg-secondary transition-colors cursor-pointer';
      cancelButton.textContent=cancelLabel;
      cancelButton.addEventListener('click',event=>{event.stopPropagation();cancelEdit();});
      header.append(title,cancelButton);
      inlineHost.append(header);
      inlineHost.addEventListener('keydown',event=>{
        if(event.key==='Escape'&&!event.defaultPrevented&&!document.querySelector?.('[role="listbox"],[role="menu"],[data-select-popup],[data-testid="agy-context-popup"],[data-testid="agy-stats-popup"]')){
          event.preventDefault();event.stopPropagation();cancelEdit();
        }
      });
      const takeOver=event=>{const edit=pendingEdit;event.preventDefault();event.stopImmediatePropagation?.();event.stopPropagation();void submitPendingEditDirectly(edit).catch(()=>{});};
      const ownsEdit=()=>pendingEdit?.inlineHost===inlineHost&&typeof pendingEdit.sendMessage==='function';
      inlineHost.addEventListener('keydown',event=>{
        if(ownsEdit()&&isSendKey(event)&&event.target?.closest?.('[contenteditable="true"]')&&!document.querySelector?.('[role="listbox"],[role="menu"],[data-select-popup]'))takeOver(event);
      },true);
      inlineHost.addEventListener('click',event=>{
        const send=event.target?.closest?.('[data-testid="send-button"]');
        if(ownsEdit()&&send&&!send.disabled)takeOver(event);
      },true);
      element.setAttribute?.('data-agy-editing-target','');
      if(element.prepend)element.prepend(inlineHost);else element.insertBefore?.(inlineHost,element.firstChild||null);
      inlineHost.append(inputBox);
    }
    pendingEdit={cascadeId,stepIndex,messageItems:Array.isArray(messageItems)?messageItems:[],element,box,editor,inputBox,homeParent,homeNext,inlineHost,stepHandler:chatCtx.stepHandler,sendMessage:typeof chatCtx.sendMessage==='function'?chatCtx.sendMessage.bind(chatCtx):null,optimistic:optCtx,savedEditorState:savedSnapshot?.state,savedSnapshot,savedMedia,comments,label,cancelLabel};
    adapter.ensureRequestHook?.(element);syncEditBusy();notifyEdit();
    editor.focus?.();(inlineHost||box.getInputCardElement?.())?.scrollIntoView?.({behavior:'smooth',block:'nearest'});
    return pendingEdit;
  }
  function suspendEdit(){
    if(!pendingEdit)return null;
    const current=pendingEdit;pendingEdit=null;
    const editSnapshot=snapshotEditorState(current.editor);
    const editMedia=[...(current.box?.getMediaAttachments?.()||[])];
    const record={
      cascadeId:current.cascadeId,
      source:current,
      stepIndex:current.stepIndex,
      editSnapshot,
      editMedia,
      savedSnapshot:current.savedSnapshot,
      savedMedia:current.savedMedia,
      comments:current.comments,
      label:current.label,
      cancelLabel:current.cancelLabel
    };
    suspendedEdits.set(current.cascadeId,record);
    restoreComposerHome(current);
    applyEditorSnapshot(current.editor,current.savedSnapshot);
    try{current.box?.setMediaAttachments?.(current.savedMedia||[]);}catch{}
    adapter.ensureRequestHook?.();syncEditBusy();notifyEdit();
    return record;
  }
  function getSuspendedEdit(cascadeId){return cascadeId?suspendedEdits.get(cascadeId)||null:null;}
  function clearSuspendedEdits(cascadeId){if(cascadeId)suspendedEdits.delete(cascadeId);else suspendedEdits.clear();}
  function cancelEdit({restoreDraft=true}={}){
    if(!pendingEdit||pendingEdit.rewinding)return false;
    return finishEdit(pendingEdit,restoreDraft);
  }
  function finishEdit(current,restoreDraft){
    pendingEdit=null;suspendedEdits.delete(current.cascadeId);restoreComposerHome(current);adapter.ensureRequestHook?.();
    if(restoreDraft){
      applyEditorSnapshot(current.editor,current.savedSnapshot);
      try{current.box?.setMediaAttachments?.(current.savedMedia||[]);}catch{}
    }
    syncEditBusy();notifyEdit();return true;
  }
  async function beginEdit(element,{label='正在编辑此条消息（发送后将从此处重新生成）',cancelLabel='取消',pastedText}={}){
    const message=userMessage(element);
    const list=kit.providers(element);
    const chatCtx=list.find(p=>p.value?.stepHandler?.revertToIndex)?.value;
    const ibCtx=list.find(p=>p.value?.inputBoxRef&&typeof p.value?.getLexicalEditor==='function')?.value;
    const optCtx=list.find(p=>typeof p.value?.applyOptimisticRevert==='function')?.value;
    const box=ibCtx?.inputBoxRef?.current||chatCtx?.inputBoxRef?.current;
    const editor=box?.lexicalRef?.current||ibCtx?.getLexicalEditor?.();
    if(!message||!chatCtx?.stepHandler?.revertToIndex||!box||!editor||typeof IJ!=='function'||typeof LN!=='function')throw new Error('当前消息不支持编辑');
    if(pendingEdit?.cascadeId===message.cascadeId){
      if(!pastedText&&pendingEdit.stepIndex===HU(message.metadata)){
        pendingEdit.editor?.focus?.();
        (pendingEdit.inlineHost||pendingEdit.box?.getInputCardElement?.())?.scrollIntoView?.({behavior:'smooth',block:'nearest'});
        return pendingEdit;
      }
      pendingEdit.editor?.focus?.();
      throw new Error('请先完成或取消当前消息的编辑');
    }
    const messageItems=stripHiddenTailItems(message.step.items||[]);
    const cleanEditItems=globalThis.__agyLongPaste?.draftSentPastes?.(messageItems,editor,box,pastedText)??messageItems;
    const stepIndex=HU(message.metadata);
    const dom=domOf();
    const view=dom?.closest?dom.closest(element,'conversationView'):element.closest?.('[data-testid="conversation-view"]');
    const inputBox=(dom?.query&&view?dom.query('agentInputBox',view):view?.querySelector?.('[data-testid="agent-input-box"]'))||(dom?.closest?dom.closest(box.getInputCardElement?.(),'agentInputBox'):box.getInputCardElement?.()?.closest?.('[data-testid="agent-input-box"]'))||null;
    const priorSuspended=suspendedEdits.get(message.cascadeId);
    suspendedEdits.delete(message.cascadeId);
    const savedSnapshot=priorSuspended?priorSuspended.savedSnapshot:snapshotEditorState(editor);
    const savedMedia=priorSuspended?priorSuspended.savedMedia:[...(box.getMediaAttachments?.()||[])];
    const homeParent=inputBox?.parentElement||null;
    const homeNext=inputBox?.nextSibling||null;
    if(pendingEdit){
      suspendEdit();
    }
    editor.setEditorState(IJ(editor,LN(cleanEditItems)));
    const media=await hydrateMedia(message.step.media,chatCtx.stepHandler);
    box.setMediaAttachments?.(media);
    chatCtx.restoreReviewComments?.({cascadeId:message.cascadeId,comments:message.step});
    return mountInlineEdit({
      element,cascadeId:message.cascadeId,stepIndex,messageItems,chatCtx,optCtx,box,editor,inputBox,homeParent,homeNext,savedSnapshot,savedMedia,
      comments:{artifactComments:message.step.artifactComments||[],fileDiffComments:message.step.fileDiffComments||[],fileComments:message.step.fileComments||[]},
      label,cancelLabel
    });
  }
  function resumeEdit(element){
    if(pendingEdit||!element)return null;
    const message=userMessage(element);
    if(!message)return null;
    const suspended=suspendedEdits.get(message.cascadeId);
    if(!suspended||HU(message.metadata)!==suspended.stepIndex)return null;
    const list=kit.providers(element);
    const chatCtx=list.find(p=>p.value?.stepHandler?.revertToIndex)?.value;
    const ibCtx=list.find(p=>p.value?.inputBoxRef&&typeof p.value?.getLexicalEditor==='function')?.value;
    const optCtx=list.find(p=>typeof p.value?.applyOptimisticRevert==='function')?.value;
    const box=ibCtx?.inputBoxRef?.current||chatCtx?.inputBoxRef?.current;
    const editor=box?.lexicalRef?.current||ibCtx?.getLexicalEditor?.();
    const dom=domOf();
    const view=dom?.closest?dom.closest(element,'conversationView'):element.closest?.('[data-testid="conversation-view"]');
    const inputBox=(dom?.query&&view?dom.query('agentInputBox',view):view?.querySelector?.('[data-testid="agent-input-box"]'))||(dom?.closest?dom.closest(box?.getInputCardElement?.(),'agentInputBox'):box?.getInputCardElement?.()?.closest?.('[data-testid="agent-input-box"]'))||null;
    const homeParent=inputBox?.parentElement||null;
    const homeNext=inputBox?.nextSibling||null;
    if(!chatCtx?.stepHandler?.revertToIndex||!box||!editor||!inputBox||!homeParent)return null;
    suspendedEdits.delete(message.cascadeId);
    applyEditorSnapshot(editor,suspended.editSnapshot);
    try{box.setMediaAttachments?.(suspended.editMedia||[]);}catch{}
    return mountInlineEdit({
      element,cascadeId:suspended.cascadeId,stepIndex:suspended.stepIndex,messageItems:message.step.items||[],chatCtx,optCtx,box,editor,inputBox,homeParent,homeNext,
      savedSnapshot:suspended.savedSnapshot,savedMedia:suspended.savedMedia,comments:suspended.comments,
      label:suspended.label,cancelLabel:suspended.cancelLabel
    });
  }
  let btwSubtreeEnabled=false,btwFoldedSet=new Set(),btwDetachedSet=new Set(),btwArchivedSet=new Set(),btwDeletedSet=new Set(),btwDiskMeta={},btwPersistenceHooks=null;
  let hydratingBtw=false;
  const syncedBtwSummarySig=new Map();
  const isExcludedBtw=cid=>!cid||btwDetachedSet.has(cid)||btwDeletedSet.has(cid);
  function makeProtoTimestamp(sec,sampleTs=null){
    const nSec=Math.floor(Number(sec)||0);
    if(nSec<=0)return undefined;
    if(sampleTs&&typeof sampleTs==='object'){
      const proto=Object.getPrototypeOf(sampleTs);
      const next=proto?Object.create(proto):{};
      return Object.assign(next,sampleTs,{seconds:typeof sampleTs.seconds==='bigint'?BigInt(nSec):nSec,nanos:0});
    }
    return {seconds:typeof BigInt==='function'?BigInt(nSec):nSec,nanos:0};
  }
  // Pure read-only snapshot safe to call inside wrappedSidebarItems during React render
  function btwTreeSnapshot(){
    const s=kit.store()?.getState?.();
    const summaries=s?.trajectorySummaries?.summaries;
    if(!summaries||typeof summaries!=='object')return {parentByChild:{},childrenByParent:{},titlesByChild:{}};
    const extSummaries=s?.trajectorySummaries?.externalSummaries||{};
    const ephemeral=s?.ephemeralFork?.forks||{};
    const sideViews={...(s?.sidePanelV2?.viewsByTreeKey||{}),...(s?.sidePanelV2?.conversationPanes||{})};
    const directParent={};
    const rawOrder=new Map();
    const pushOrder=(pid,cid)=>{
      if(!rawOrder.has(pid))rawOrder.set(pid,[]);
      const arr=rawOrder.get(pid);
      if(!arr.includes(cid))arr.push(cid);
    };
    for(const [pid,sum] of Object.entries(summaries)){
      const ids=sum?.annotations?.sideQuestionCascadeIds;
      if(!Array.isArray(ids)||!ids.length)continue;
      for(const cid of ids){
        if(isExcludedBtw(cid)||cid===pid)continue;
        directParent[cid]=pid;
        pushOrder(pid,cid);
      }
    }
    for(const [cid,meta] of Object.entries(btwDiskMeta)){
      const pid=meta?.parentId;
      if(isExcludedBtw(cid)||!pid||cid===pid||directParent[cid])continue;
      directParent[cid]=pid;
      pushOrder(pid,cid);
    }
    for(const [cid,fork] of Object.entries(ephemeral)){
      const pid=fork?.parentConversationId;
      if(isExcludedBtw(cid)||!pid||cid===pid||directParent[cid])continue;
      directParent[cid]=pid;
      pushOrder(pid,cid);
    }
    for(const view of Object.values(sideViews)){
      const allTabs=[...(view?.tabs||[]),...((view?.closedTabs||[]).map(t=>t?.tab))];
      for(const tab of allTabs){
        if(tab?.content?.type!=='sideQuestionView')continue;
        const {cascadeId:cid,parentCascadeId:pid}=tab.content.sideQuestionView||{};
        if(isExcludedBtw(cid)||!pid||cid===pid||directParent[cid])continue;
        directParent[cid]=pid;
        pushOrder(pid,cid);
      }
    }
    const parentByChild={},childrenByParent={},titlesByChild={};
    const resolveTop=cid=>{
      let cur=directParent[cid]||'',hops=0;
      const seen=new Set([cid]);
      while(cur&&directParent[cur]&&!seen.has(directParent[cur])&&hops++<6){
        seen.add(cur);
        cur=directParent[cur];
      }
      return cur;
    };
    for(const cid of Object.keys(directParent)){
      const immediate=directParent[cid];
      const top=resolveTop(cid);
      if(!top||!summaries[top])continue;
      const listedOnParent=Array.isArray(summaries[immediate]?.annotations?.sideQuestionCascadeIds)
        &&summaries[immediate].annotations.sideQuestionCascadeIds.includes(cid);
      if(!summaries[cid]&&!extSummaries[cid]&&!ephemeral[cid]&&!btwDiskMeta[cid]&&!listedOnParent)continue;
      parentByChild[cid]=top;
      if(!childrenByParent[top])childrenByParent[top]=[];
      if(!childrenByParent[top].includes(cid))childrenByParent[top].push(cid);
      const rawTitle=String(
        summaries[cid]?.annotations?.title
        ||summaries[top]?.annotations?.sideQuestionTitles?.[cid]
        ||summaries[immediate]?.annotations?.sideQuestionTitles?.[cid]
        ||btwDiskMeta[cid]?.title
        ||ephemeral[cid]?.question
        ||''
      ).replace(/\s+/g,' ').trim();
      if(rawTitle)titlesByChild[cid]=rawTitle;
    }
    for(const [top,list] of Object.entries(childrenByParent)){
      const explicit=rawOrder.get(top)||[];
      list.sort((a,b)=>{
        const ia=explicit.indexOf(a),ib=explicit.indexOf(b);
        if(ia>=0&&ib>=0)return ia-ib;
        if(ia>=0)return -1;
        if(ib>=0)return 1;
        const ta=Number(summaries[a]?.createdTime?.seconds||btwDiskMeta[a]?.createdAtSec||0);
        const tb=Number(summaries[b]?.createdTime?.seconds||btwDiskMeta[b]?.createdAtSec||0);
        return (ta-tb)||a.localeCompare(b);
      });
    }
    return {parentByChild,childrenByParent,titlesByChild};
  }
  // Hydrates SIDE_QUESTION entries into Redux summaries via applyStreamBatch so SidebarRow renders
  // the backend AI-generated overview title + accurate relative timestamp (41m, 6h) with IDLE status.
  function hydrateBtwSummaries(metaOverride=null){
    if(metaOverride&&typeof metaOverride==='object'){
      const filtered={};
      for(const [k,v] of Object.entries(metaOverride)){
        if(!btwDeletedSet.has(k)&&!btwDetachedSet.has(k))filtered[k]=v;
      }
      btwDiskMeta={...btwDiskMeta,...filtered};
    }
    if(hydratingBtw)return 0;
    const st=kit.store();
    if(!st?.dispatch)return 0;
    const s=st.getState?.();
    const summaries=s?.trajectorySummaries?.summaries;
    if(!summaries||typeof summaries!=='object')return 0;
    const extSummaries=s?.trajectorySummaries?.externalSummaries||{};
    const snap=btwTreeSnapshot();
    const sampleTs=Object.values(summaries).find(v=>v?.lastModifiedTime)?.lastModifiedTime||null;
    const updates=[];
    // One page lookup answers every side chat in this pass; older cores have no sharedLookups.
    const execById=new Map((kit.sharedLookups||(run=>run()))(()=>Object.keys(snap.parentByChild).map(cid=>[cid,kit.executionState(cid)])));
    for(const [cid,parentId] of Object.entries(snap.parentByChild)){
      const parentSum=summaries[parentId];
      const existing=summaries[cid]||extSummaries[cid]||null;
      const disk=btwDiskMeta[cid]||{};
      const title=String(
        existing?.annotations?.title
        ||snap.titlesByChild[cid]
        ||disk.title
        ||''
      ).replace(/\s+/g,' ').trim();
      const updatedSec=Number(existing?.lastModifiedTime?.seconds||disk.updatedAtSec||parentSum?.lastModifiedTime?.seconds||0);
      const createdSec=Number(existing?.createdTime?.seconds||disk.createdAtSec||updatedSec||0);
      const exec=execById.get(cid);
      const ext=extSummaries[cid]||null;
      // summaries[cid] is written by hydrateBtwSummaries itself; reading its status back latches running=true forever.
      const running=exec?[2,4].includes(exec.status):Boolean(!ext?.killed&&[2,4].includes(ext?.status));
      const status=running?2:1;
      const isArchived=btwArchivedSet.has(cid);
      const stepCount=Number(existing?.stepCount||disk.stepCount||1);
      const sig=`${title}|${updatedSec}|${status}|${isArchived}|${Boolean(summaries[cid])}`;
      if(syncedBtwSummarySig.get(cid)===sig&&summaries[cid]&&Boolean(summaries[cid]?.annotations?.archived)===isArchived)continue;
      const tsUpdated=existing?.lastModifiedTime||(updatedSec>0?makeProtoTimestamp(updatedSec,sampleTs):undefined);
      const tsCreated=existing?.createdTime||(createdSec>0?makeProtoTimestamp(createdSec,sampleTs):undefined);
      const annPayload={
        ...(existing?.annotations||{}),
        archived:isArchived,
        ...(title?{title}:{}),
        ...(tsUpdated&&!existing?.annotations?.lastUserViewTime?{lastUserViewTime:tsUpdated}:{})
      };
      const createProto=(typeof If==='object'&&If&&typeof ic==='function')
        ?[If,ic]
        :(typeof YF==='object'&&YF&&typeof Wb==='function'?[YF,Wb]:null);
      const annObj=createProto&&createProto[0].ConversationAnnotationsSchema
        ?createProto[1](createProto[0].ConversationAnnotationsSchema,annPayload)
        :annPayload;
      const srcMeta=ext?.trajectoryMetadata||parentSum?.trajectoryMetadata||null;
      // Never copy parent's rootConversationId / subagent fields onto a /btw side chat.
      const metaPayload=srcMeta?(()=>{
        const {$typeName:_tn,$unknown:_unk,rootConversationId:_rc,parentConversationId:_pc,nestingDepth:_nd,subagentSpec:_ss,...rest}=srcMeta;
        return {...rest,rootConversationId:cid};
      })():null;
      const baseFields={
        summary:title||(existing?.summary||''),
        stepCount,
        status,
        notFullyIdle:false,
        trajectoryType:22,
        source:0,
        workspaces:existing?.workspaces||parentSum?.workspaces||[],
        waitingSteps:existing?.waitingSteps||[],
        annotations:annObj,
        ...(tsUpdated?{lastModifiedTime:tsUpdated,lastUserInputTime:existing?.lastUserInputTime||tsUpdated}:{}),
        ...(tsCreated?{createdTime:tsCreated}:{}),
        ...(metaPayload?{trajectoryMetadata:metaPayload}:{})
      };
      const summaryProto=createProto&&createProto[0].CascadeTrajectorySummarySchema
        ?createProto[1](createProto[0].CascadeTrajectorySummarySchema,baseFields)
        :baseFields;
      updates.push([cid,summaryProto,sig]);
    }
    if(updates.length){
      hydratingBtw=true;
      for(const [id,,sig] of updates)syncedBtwSummarySig.set(id,sig);
      try{
        st.dispatch({
          type:'trajectorySummaries/applyStreamBatch',
          payload:{updates:updates.map(([id,proto])=>[id,proto]),deletes:[]}
        });
      }catch{
        for(const [id] of updates)syncedBtwSummarySig.delete(id);
      }finally{
        hydratingBtw=false;
      }
    }
    return updates.length;
  }
  function injectBtwChildRows(items,args){
    if(!Array.isArray(items))return items;
    const snap=btwTreeSnapshot();
    const parentsWithChildren=Object.keys(snap.childrenByParent);
    if(!parentsWithChildren.length)return items;
    const summaries=kit.store()?.getState?.()?.trajectorySummaries?.summaries||{};
    const archivedOnly=Boolean(args?.archivedOnly);
    if(!items.length&&!archivedOnly)return items;
    const activeId=activeRouteCascadeId();
    const activeParentId=activeId&&!btwArchivedSet.has(activeId)?snap.parentByChild[activeId]||'':'';
    let working=items;
    // Keep the parent of an active /btw child visible even when collapsed under "See all"
    if(!archivedOnly&&activeParentId&&!working.some(it=>it?.type==='row'&&it.cascadeId===activeParentId)&&Array.isArray(args?.groups)){
      const ownerGroup=args.groups.find(g=>Array.isArray(g?.items)&&g.items.some(x=>x?.cascadeId===activeParentId));
      if(ownerGroup?.id){
        const showMoreIdx=working.findIndex(it=>it?.type==='show-more'&&it.groupId===ownerGroup.id);
        if(showMoreIdx>=0){
          working=[
            ...working.slice(0,showMoreIdx),
            {type:'row',id:activeParentId,cascadeId:activeParentId,isIndented:ownerGroup.id!=='standalone',groupId:ownerGroup.id},
            ...working.slice(showMoreIdx)
          ];
        }
      }
    }
    const out=[];
    const injected=new Set();
    for(const item of working){
      out.push(item);
      if(item?.type!=='row'||!item.cascadeId||snap.parentByChild[item.cascadeId])continue;
      const children=snap.childrenByParent[item.cascadeId];
      if(!children?.length)continue;
      const folded=!archivedOnly&&btwFoldedSet.has(item.cascadeId);
      if(folded)continue;
      for(const sqId of children){
        const sqSum=summaries[sqId];
        const isArch=btwArchivedSet.has(sqId)||Boolean(sqSum?.annotations?.archived);
        if(isArch!==archivedOnly)continue;
        const rowKey=item.groupId==='pinned'?`${sqId}__pinned`:sqId;
        injected.add(sqId);
        out.push({
          type:'row',
          id:rowKey,
          cascadeId:sqId,
          isIndented:Boolean(item.isIndented),
          groupId:item.groupId,
          ...(item.folderId?{folderId:item.folderId}:{}),
          agyAside:true,
          agyParentId:item.cascadeId
        });
      }
    }
    if(archivedOnly){
      for(const [sqId,parentId] of Object.entries(snap.parentByChild)){
        if(injected.has(sqId))continue;
        const sqSum=summaries[sqId];
        const isArch=btwArchivedSet.has(sqId)||Boolean(sqSum?.annotations?.archived);
        if(!isArch)continue;
        out.push({
          type:'row',
          id:sqId,
          cascadeId:sqId,
          isIndented:false,
          groupId:'standalone',
          agyAside:true,
          agyParentId:parentId
        });
      }
    }
    return out;
  }
  function setBtwSubtree(enabled){
    const next=enabled===true;
    const changed=btwSubtreeEnabled!==next;
    btwSubtreeEnabled=next;
    kit.syncSidebarHooks();
    if(changed)refreshSidebarList();
  }
  function setBtwPersistenceHooks(hooks=null){
    btwPersistenceHooks=hooks&&typeof hooks==='object'?hooks:null;
  }
  function setBtwTreeState({foldedIds,detachedIds,archivedIds,deletedIds,btwMeta}={}){
    let changed=false;
    if(Array.isArray(foldedIds)){
      const nextFolded=new Set(foldedIds.filter(validCascadeId));
      if(nextFolded.size!==btwFoldedSet.size||[...nextFolded].some(id=>!btwFoldedSet.has(id))){
        btwFoldedSet=nextFolded;
        changed=true;
      }
    }
    if(Array.isArray(detachedIds)){
      const nextDetached=new Set(detachedIds.filter(validCascadeId));
      if(nextDetached.size!==btwDetachedSet.size||[...nextDetached].some(id=>!btwDetachedSet.has(id))){
        btwDetachedSet=nextDetached;
        changed=true;
      }
    }
    if(Array.isArray(deletedIds)){
      const nextDeleted=new Set(deletedIds.filter(validCascadeId));
      if(nextDeleted.size!==btwDeletedSet.size||[...nextDeleted].some(id=>!btwDeletedSet.has(id))){
        btwDeletedSet=nextDeleted;
        for(const id of btwDeletedSet){
          delete btwDiskMeta[id];
          syncedBtwSummarySig.delete(id);
        }
        changed=true;
      }
    }
    if(Array.isArray(archivedIds)){
      const nextArchived=new Set(archivedIds.filter(id=>validCascadeId(id)&&!btwDeletedSet.has(id)));
      if(nextArchived.size!==btwArchivedSet.size||[...nextArchived].some(id=>!btwArchivedSet.has(id))){
        for(const id of new Set([...btwArchivedSet,...nextArchived]))syncedBtwSummarySig.delete(id);
        btwArchivedSet=nextArchived;
        changed=true;
      }
    }
    if(btwMeta&&typeof btwMeta==='object'){
      const filtered={};
      for(const [k,v] of Object.entries(btwMeta)){
        if(!btwDeletedSet.has(k)&&!btwDetachedSet.has(k))filtered[k]=v;
      }
      btwDiskMeta={...btwDiskMeta,...filtered};
      changed=true;
    }
    if(changed&&btwSubtreeEnabled){
      hydrateBtwSummaries();
      refreshSidebarList();
    }
  }
  async function archiveBtwConversation(sqId,archived=true){
    if(!validCascadeId(sqId))throw new Error('无效的侧边对话 ID');
    const nextArch=Boolean(archived);
    const snap=btwTreeSnapshot();
    const ownerId=snap.parentByChild[sqId]||'';
    if(nextArch)btwArchivedSet.add(sqId);
    else btwArchivedSet.delete(sqId);
    syncedBtwSummarySig.delete(sqId);
    hydrateBtwSummaries();
    if(nextArch&&activeRouteCascadeId()===sqId){
      const r=kit.router();
      if(ownerId)adapter.activateConversationPane?.(ownerId);
      else if(typeof r?.navigate==='function')await r.navigate({to:'/'}).catch(()=>{});
    }
    refreshSidebarList();
    return {ok:true,conversationId:sqId,archived:nextArch,parentId:ownerId};
  }
  async function deleteBtwConversation(sqId,parentId=''){
    if(!validCascadeId(sqId))throw new Error('无效的侧边对话 ID');
    const st=kit.store();
    const summaries=st?.getState?.()?.trajectorySummaries?.summaries||{};
    const snap=btwTreeSnapshot();
    const ownerId=parentId||snap.parentByChild[sqId]||btwDiskMeta[sqId]?.parentId||'';
    // The local store may already have removed this chat. Missing is idempotent,
    // but a different native error must not become a success notification.
    let syncError;
    const noteFailure = err => {
      if (err?.code !== 5 && !/not[\s_-]*found/i.test(String(err?.message || err))) syncError ||= err;
    };
    btwDeletedSet.add(sqId);
    btwArchivedSet.delete(sqId);
    delete btwDiskMeta[sqId];
    syncedBtwSummarySig.delete(sqId);
    st?.dispatch?.({type:'trajectorySummaries/applyOptimisticDelete',payload:{cascadeId:sqId}});
    if(ownerId&&st?.dispatch){
      const rmReq=`agy-del-sq-${Date.now().toString(36)}`;
      st.dispatch({type:'trajectorySummaries/applyOptimisticAnnotationBatch',payload:{cascadeIds:[ownerId],annotations:{removeSideQuestionCascadeId:sqId},requestId:rmReq}});
      st.dispatch({type:'trajectorySummaries/settleOptimisticAnnotationBatch',payload:{cascadeIds:[ownerId],requestId:rmReq}});
      try{
        const svc=kit.service();
        const curIds=summaries[ownerId]?.annotations?.sideQuestionCascadeIds;
        if(Array.isArray(curIds)&&typeof svc?.updateConversationAnnotations==='function'){
          const remaining=curIds.filter(x=>x!==sqId);
          const ann=typeof YF==='object'&&YF?.ConversationAnnotationsSchema&&typeof Wb==='function'
            ?Wb(YF.ConversationAnnotationsSchema,{sideQuestionCascadeIds:remaining})
            :{sideQuestionCascadeIds:remaining};
          await svc.updateConversationAnnotations([ownerId],ann,true);
        }
      }catch(err){noteFailure(err);}
    }
    try{
      const svc=kit.service();
      if(typeof svc?.deleteCascadeTrajectory==='function'){
        await svc.deleteCascadeTrajectory(sqId);
      }else if(typeof svc?.deleteSummary==='function'){
        await svc.deleteSummary({cascadeId:sqId});
      }
    }catch(err){noteFailure(err);}
    if(activeRouteCascadeId()===sqId){
      const r=kit.router();
      if(ownerId)adapter.activateConversationPane?.(ownerId);
      else if(typeof r?.navigate==='function')await r.navigate({to:'/'}).catch(()=>{});
    }
    refreshSidebarList();
    if (syncError) throw syncError;
    return {ok:true,conversationId:sqId,parentId:ownerId};
  }
  async function detachBtwConversation(sqId,parentId='') {
    if(!validCascadeId(sqId))throw new Error('无效的侧边对话 ID');
    const st=kit.store();
    const summaries=st?.getState?.()?.trajectorySummaries?.summaries||{};
    const snap=btwTreeSnapshot();
    const ownerId=parentId||snap.parentByChild[sqId]||'';
    const title=String(summaries[sqId]?.annotations?.title||snap.titlesByChild[sqId]||summaries[sqId]?.summary||'').trim();
    const svc=kit.service();
    const forked=await svc.forkConversation({sourceCascadeId:sqId,forkAtStepIndex:-1,targetForkWorkspace:1});
    const newConversationId=forked?.newCascadeId;
    if(!validCascadeId(newConversationId)||newConversationId===sqId)throw new Error('未能创建独立会话');
    try{
      if(title&&typeof svc.updateConversationAnnotations==='function'){
        const ann=typeof YF==='object'&&YF?.ConversationAnnotationsSchema&&typeof Wb==='function'
          ?Wb(YF.ConversationAnnotationsSchema,{title})
          :{title};
        await svc.updateConversationAnnotations([newConversationId],ann,true);
      }
    }catch{}
    try{await svc.deleteCascadeTrajectory?.(sqId);}catch{}
    if(ownerId&&st?.dispatch){
      const rmReq=`agy-detach-sq-${Date.now().toString(36)}`;
      st.dispatch({type:'trajectorySummaries/applyOptimisticAnnotationBatch',payload:{cascadeIds:[ownerId],annotations:{removeSideQuestionCascadeId:sqId},requestId:rmReq}});
      st.dispatch({type:'trajectorySummaries/settleOptimisticAnnotationBatch',payload:{cascadeIds:[ownerId],requestId:rmReq}});
      try{
        const svc=kit.service();
        const curIds=summaries[ownerId]?.annotations?.sideQuestionCascadeIds;
        if(Array.isArray(curIds)&&typeof svc?.updateConversationAnnotations==='function'){
          const remaining=curIds.filter(x=>x!==sqId);
          const ann=typeof YF==='object'&&YF?.ConversationAnnotationsSchema&&typeof Wb==='function'
            ?Wb(YF.ConversationAnnotationsSchema,{sideQuestionCascadeIds:remaining})
            :{sideQuestionCascadeIds:remaining};
          await svc.updateConversationAnnotations([ownerId],ann,true).catch(()=>{});
        }
      }catch{}
    }
    btwDetachedSet.add(sqId);
    refreshSidebarList();
    return {ok:true,newConversationId};
  }
  // Queued messages live in Antigravity's agent state (server side). The native card exposes no reorder action,
  // so a reorder is "remove the affected tail, then re-enqueue it in the new order" through the same native paths
  // the card itself uses (applyOptimisticRemoveQueuedMessage + deleteAgentMessage, then sendMessage).
  const queueReorderBusy=new Set();
  const queueRecoveries=new Map();
  let queueRecoverySequence=0;
  function cloneQueueValue(value,seen=new WeakMap()){
    if(value===null||typeof value!=='object')return value;
    if(seen.has(value))return seen.get(value);
    if(value instanceof Date)return new Date(value.getTime());
    if(value instanceof RegExp)return new RegExp(value.source,value.flags);
    if(typeof ArrayBuffer!=='undefined'){
      if(value instanceof ArrayBuffer)return value.slice(0);
      if(ArrayBuffer.isView(value)){
        const bytes=value.buffer.slice(value.byteOffset,value.byteOffset+value.byteLength);
        return value instanceof DataView?new DataView(bytes):new value.constructor(bytes);
      }
    }
    if(value instanceof Map){const copy=new Map();seen.set(value,copy);for(const [key,item]of value)copy.set(cloneQueueValue(key,seen),cloneQueueValue(item,seen));return copy;}
    if(value instanceof Set){const copy=new Set();seen.set(value,copy);for(const item of value)copy.add(cloneQueueValue(item,seen));return copy;}
    if(typeof File==='function'&&value instanceof File)return value;
    if(typeof Blob==='function'&&value instanceof Blob)return value;
    if(value instanceof Error)return value;
    const copy=Array.isArray(value)?[]:Object.create(Object.getPrototypeOf(value));
    seen.set(value,copy);
    for(const key of Reflect.ownKeys(value))copy[key]=cloneQueueValue(value[key],seen);
    return copy;
  }
  function queuedCardState(card){
    const rows=[...(card?.querySelectorAll?.('[data-queued-msg-id]')||[])];
    const domIds=rows.map(row=>row.dataset?.queuedMsgId??row.getAttribute?.('data-queued-msg-id')??'');
    for(let node=kit.fiber(card);node;node=node.return){
      for(const candidate of [node,node.alternate]){
        const props=candidate?.memoizedProps;
        if(props&&Array.isArray(props.pendingUserInputs)&&typeof props.cascadeId==='string'){
          const ids=props.pendingUserInputs.map(entry=>entry?.msgId);
          if(ids.length===domIds.length&&ids.every((id,index)=>id===domIds[index]))return {cascadeId:props.cascadeId,entries:props.pendingUserInputs,ids};
        }
      }
    }
    return null;
  }
  function queueReorderContexts(card,cascadeId){
    const list=kit.providers(card);
    const opt=list.find(p=>typeof p.value?.applyOptimisticRemoveQueuedMessage==='function'&&typeof p.value?.resolveAgentMsgId==='function'&&typeof p.value?.cancelUnsentQueuedMessage==='function')?.value;
    const svc=list.find(p=>typeof p.value?.deleteAgentMessage==='function')?.value;
    const isChat=value=>typeof value?.sendMessage==='function'&&Boolean(value.stepHandler||value.inputBoxRef);
    let chat=list.find(p=>isChat(p.value))?.value;
    if(!chat&&typeof document!=='undefined'){
      for(const el of document.querySelectorAll?.('.surface-composer-card,[data-testid="agent-input-box"]')||[]){
        const value=kit.providers(el).find(p=>isChat(p.value))?.value;
        const ctxCid=value?.cascadeContext?.state?.conversationId||'';
        if(value&&ctxCid===cascadeId){chat=value;break;}
      }
    }
    return {opt,svc,chat};
  }
  async function removeQueuedEntry(ctx,cascadeId,entry){
    const hide=ctx.opt.applyOptimisticRemoveQueuedMessage(cascadeId,entry.msgId);
    if(!hide)return {ok:false,reason:'busy'};
    try{
      if(ctx.opt.cancelUnsentQueuedMessage(entry.msgId))return {ok:true};
      let timer;
      const real=await Promise.race([
        Promise.resolve(ctx.opt.resolveAgentMsgId(entry.msgId)).catch(()=>null),
        new Promise(resolve=>{timer=setTimeout(()=>resolve(null),5000);})
      ]);
      clearTimeout(timer);
      if(!real)throw new Error('queued message is not synced yet');
      await ctx.svc.deleteAgentMessage({messageId:real,recipient:cascadeId});
      return {ok:true};
    }catch(error){
      try{hide.dispose?.();}catch{}
      return {ok:false,reason:'delete_failed',error:String(error?.message||error)};
    }
  }
  async function enqueueQueuedEntry(chat,cascadeId,entry){
    const step=entry?.step||{};
    const payload={type:1,cascadeId,items:step.items||[],media:step.media||[],source:'inlineCard',
      commentOverrides:{artifactComments:step.artifactComments||[],fileDiffComments:step.fileDiffComments||[],fileComments:step.fileComments||[]}};
    if(entry?.deliveryStrategy!=null)payload.deliveryStrategy=entry.deliveryStrategy;
    if(Array.isArray(step.tags)&&step.tags.length)payload.tags=[...step.tags];
    // Stored items already went through the request hooks once: bypass them so nothing is injected twice.
    const already=kit.hasInternalRequests();
    const release=already?null:kit.beginInternalRequest(cascadeId);
    try{
      const res=await chat.sendMessage(payload);
      if(res?.ok===false||(res?.status&&res.status!=='sent'))return {ok:false,error:String(res.error?.message||res.error||res.status||'send_failed')};
      return {ok:true};
    }catch(error){
      return {ok:false,error:String(error?.message||error)};
    }finally{
      release?.();
    }
  }
  async function enqueueQueuedEntries(chat,cascadeId,entries){
    const lost=[];
    for(const entry of entries){
      // Retry in place so a transient error cannot put this message behind the following ones.
      if(!(await enqueueQueuedEntry(chat,cascadeId,entry)).ok &&
         !(await enqueueQueuedEntry(chat,cascadeId,entry)).ok)lost.push(entry);
    }
    return lost;
  }
  const queuedEntryText=entry=>{try{return String(kit.extractItemsPlainText(entry?.step?.items)||'');}catch{return '';}};
  function queueRecoveryResult(cascadeId,lost,recoveryId){
    return {lost:lost.length,lostText:lost.map(queuedEntryText),lostEntries:lost.map(entry=>cloneQueueValue(entry)),recoveryId,
      ...(lost.length?{recovery:{id:recoveryId,cascadeId,entries:queueRecoveries.get(recoveryId)?.entries||[]}}:{})};
  }
  function saveQueueRecovery(cascadeId,lost){
    if(!lost.length)return null;
    const id=`queue-recovery-${++queueRecoverySequence}`;
    queueRecoveries.set(id,{cascadeId,entries:lost.map(entry=>cloneQueueValue(entry))});
    return id;
  }
  function queueRecoveryCount(recoveryId){return queueRecoveries.get(recoveryId)?.entries?.length||0;}
  function composerHasDraft(editor,box){
    if((box?.getMediaAttachments?.()||[]).length)return true;
    const items=globalThis.__agyLongPaste?.editorItems?.(editor);
    if(items?.some(item=>item?.chunk?.case!=='text'||String(item?.chunk?.value||'').trim()))return true;
    try{
      let text='';
      const walk=node=>{
        if(!node||typeof node!=='object')return;
        if(typeof node.text==='string')text+=node.text;
        else if(node.type==='contextScopeItemMention'||node.type==='beautifulMention'||node.type==='image')text+='[attachment]';
        for(const child of node.children||[])walk(child);
      };
      const root=editor?.getEditorState?.()?.toJSON?.()?.root;
      if(!root||root.items?.length)return true;
      walk(root);
      return Boolean(text.trim());
    }catch{return true;}
  }
  function recoverQueuedMessage(recoveryId,entryIndex=0){
    const recovery=queueRecoveries.get(recoveryId);
    const entry=recovery?.entries?.[entryIndex];
    if(!entry||pendingEdit)return {ok:false,reason:pendingEdit?'editing':'stale',recoveryId};
    if(typeof document==='undefined')return {ok:false,reason:'unsupported'};
    const candidates=[...document.querySelectorAll?.('[data-testid="conversation-view"],[data-testid="agent-input-box"],.surface-composer-card')||[]];
    let box,editor,chat;
    for(const candidate of candidates){
      if(candidate.isConnected===false)continue;
      if(candidate.closest?.('[data-testid="conversation-view"]')?.getAttribute?.('aria-hidden')==='true')continue;
      const list=kit.providers(candidate);
      const candidateChat=list.find(p=>typeof p.value?.sendMessage==='function'&&p.value?.stepHandler)?.value;
      const ibCtx=list.find(p=>p.value?.inputBoxRef&&typeof p.value?.getLexicalEditor==='function')?.value;
      const candidateBox=ibCtx?.inputBoxRef?.current||candidateChat?.inputBoxRef?.current||list.find(p=>p.value?.inputBoxRef?.current)?.value?.inputBoxRef?.current;
      const candidateEditor=candidateBox?.lexicalRef?.current||ibCtx?.getLexicalEditor?.();
      const candidateCid=candidateChat?.cascadeContext?.state?.conversationId||kit.composerCascadeId?.(candidate)||'';
      if(candidateCid!==recovery.cascadeId)continue;
      if(candidateBox&&candidateEditor){box=candidateBox;editor=candidateEditor;chat=candidateChat;break;}
    }
    if(!box||!editor||typeof IJ!=='function'||typeof LN!=='function')return {ok:false,reason:'unsupported',recoveryId};
    const hasComments=['fileComments','artifactComments','fileDiffComments'].some(key=>entry.step?.[key]?.length);
    if((entry.step?.media?.length&&typeof box.setMediaAttachments!=='function')||
       (hasComments&&typeof chat?.restoreReviewComments!=='function'))return {ok:false,reason:'unsupported',recoveryId};
    if(composerHasDraft(editor,box))return {ok:false,reason:'draft',recoveryId};
    try{
      editor.setEditorState(IJ(editor,LN(cloneQueueValue(entry.step?.items||[]))));
      box.setMediaAttachments?.(cloneQueueValue(entry.step?.media||[]));
      chat?.restoreReviewComments?.({cascadeId:recovery.cascadeId,comments:cloneQueueValue(entry.step||{})});
      recovery.entries.splice(entryIndex,1);
      if(!recovery.entries.length)queueRecoveries.delete(recoveryId);
      editor.focus?.();
      (box.getInputCardElement?.()||editor.getRootElement?.())?.scrollIntoView?.({behavior:'smooth',block:'nearest'});
      return {ok:true,remaining:recovery.entries.length,recoveryId};
    }catch(error){return {ok:false,reason:'error',error:String(error?.message||error),recoveryId};}
  }
  async function reorderQueuedMessages(card,{from,to,ids}={}){
    if(disposed)return {ok:false,reason:'unsupported'};
    const state=queuedCardState(card);
    if(!state)return {ok:false,reason:'stale'};
    const count=state.entries.length;
    if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||to<0||from>=count||to>=count)return {ok:false,reason:'invalid'};
    if(Array.isArray(ids)&&(ids.length!==count||ids.some((id,index)=>id!==state.ids[index])))return {ok:false,reason:'stale'};
    if(from===to)return {ok:true,noop:true};
    const {cascadeId}=state;
    const ctx=queueReorderContexts(card,cascadeId);
    if(!ctx.opt||!ctx.svc||!ctx.chat)return {ok:false,reason:'unsupported'};
    if(queueReorderBusy.has(cascadeId))return {ok:false,reason:'busy'};
    queueReorderBusy.add(cascadeId);
    kit.setConversationBusy(cascadeId,true);
    try{
      const low=Math.min(from,to);
      const order=state.entries.slice();
      order.splice(to,0,order.splice(from,1)[0]);
      const tail=state.entries.slice(low);
      const next=order.slice(low);
      const removed=[];
      // Remove from the end so that a failure leaves the untouched head in place and the tail restorable in order.
      for(let index=tail.length-1;index>=0;index--){
        const res=await removeQueuedEntry(ctx,cascadeId,tail[index]);
        if(!res.ok){
          const lost=await enqueueQueuedEntries(ctx.chat,cascadeId,removed.slice().reverse());
          const recoveryId=saveQueueRecovery(cascadeId,lost);
          return {ok:false,reason:res.reason,error:res.error||'',restored:lost.length===0,...queueRecoveryResult(cascadeId,lost,recoveryId)};
        }
        removed.push(tail[index]);
      }
      const lost=await enqueueQueuedEntries(ctx.chat,cascadeId,next);
      const recoveryId=saveQueueRecovery(cascadeId,lost);
      return lost.length?{ok:false,reason:'send_failed',restored:false,...queueRecoveryResult(cascadeId,lost,recoveryId)}:{ok:true,from,to};
    }finally{
      queueReorderBusy.delete(cascadeId);
      kit.setConversationBusy(cascadeId,false);
    }
  }
  let originalSegmentRender=null,stageSegmentRender=null;
  function syncSegmentHook(){
    const name=kit.hookNames?.segment;
    if(!name||typeof globalThis[name]!=='function')return;
    originalSegmentRender ||= globalThis[name];
    stageSegmentRender ||= function(...args){
      const result=originalSegmentRender(...args);
      if(!kit.isEnabled()||!stageUpdatesEnabled||result?.body?.type!=='collapsible')return result;
      const groups=result.body.content?.groups||[];
      const isUpdate=g=>g.type==='step'&&g.step?.step?.case==='plannerResponse'&&g.step.step.value?.response?.trim();
      const leading=result.leadingSteps||[],updates=leading.filter(isUpdate);
      if(!updates.length&&!groups.some(isUpdate))return result;
      // While running, retain native text/tool order without the outer fold.
      // On completion, move the leading updates into that fold as well.
      // The native tail contains the final answer and stays outside it.
      const active=result.body.isActive||args[0]?.isRunning&&args[0]?.isLastTurn&&args[0]?.segment?.isLatest;
      if(active)return{...result,body:{type:'inline',content:result.body.content}};
      return{...result,leadingSteps:leading.filter(g=>!isUpdate(g)),body:{...result.body,
        defaultExpanded:false,isActive:false,triggerVisible:true,
        content:{...result.body.content,groups:[...updates,...groups]}}};
    };
    const want=kit.isEnabled()&&stageUpdatesEnabled;
    if(want){if(globalThis[name]===originalSegmentRender)globalThis[name]=stageSegmentRender;}
    else if(globalThis[name]===stageSegmentRender)globalThis[name]=originalSegmentRender;
  }
  function setStageUpdates(enabled){
    stageUpdatesEnabled=enabled===true;
    syncSegmentHook();
  }
  function onEnabledChange(enabled){
    if(!enabled){
      if(pendingEdit)cancelEdit();
      suspendedEdits.clear();
      syncEditBusy();
      globalThis.__agyInlineImages?.setEnabled?.(false);
      syncSegmentHook();syncScopePill();
    }else{
      globalThis.__agyInlineImages?.setEnabled?.(inlineImagesEnabled);
      syncSegmentHook();syncScopePill();
    }
  }
  const offDocCompactor = kit.addMediaCompactor({
    role:'sequence',order:10,id:'chat-flow.doc-compact',
    enabled:()=>docCompactEnabled&&kit.isEnabled()&&typeof globalThis.__agyLongPaste?.compactDocumentFile==='function',
    isEligible:file=>Boolean(docCompactEnabled&&kit.isEnabled()&&globalThis.__agyLongPaste?.isCompactableDocument?.(file)),
    compact:(file,ctx)=>globalThis.__agyLongPaste.compactDocumentFile(file,{nativeAttach:ctx.nativeAttach,supportedMimeTypes:ctx.supportedMimeTypes})
  });
  const offBeforeSend = kit.onBeforeBackgroundSend((cascadeId,allowComposerFallback)=>{
    if(pendingEdit?.cascadeId===cascadeId){
      if(!allowComposerFallback)return false;
      cancelEdit({restoreDraft:true});
    }
    return true;
  });
  const offDirectory = kit.beforeDirectory(()=>{if(btwSubtreeEnabled)hydrateBtwSummaries();});
  const offRequestPrepare = kit.onRequest(onPrepare,{order:30,id:'chat-flow.prepare'});
  const offRequestConfig = kit.onRequest(onConfigure,{order:60,id:'chat-flow.config'});
  const offRequestEdit = kit.onRequest(onSendEdit,{order:80,id:'chat-flow.edit'});
  const offSidebarItems = kit.onSidebarItems((items,args,ctx)=>{
    if(!kit.isEnabled()||!btwSubtreeEnabled||args?.groupBy==='none')return items;
    return injectBtwChildRows(items,args);
  },{order:50,id:'chat-flow.btw-rows',enabled:()=>btwSubtreeEnabled});
  const offEnabled = kit.onEnabledChange(onEnabledChange);
  const offEnsureHook = kit.onEnsureRequestHook?.(()=>syncScopePill());
  const offRequestActive = kit.onRequestActive?.(()=>Boolean(globalThis.__agyLongPaste?.hasDrafts));
  const offSideChatOps = kit.setSideChatOps({
    snapshot:btwTreeSnapshot,
    isSubtreeEnabled:()=>btwSubtreeEnabled,
    isArchived:id=>btwArchivedSet.has(id),
    isDetached:id=>btwDetachedSet.has(id),
    async archive(id,archived){
      await btwPersistenceHooks?.onArchiveAside?.(id,Boolean(archived));
      await archiveBtwConversation(id,archived);
      return true;
    },
    async delete(id,parentId){
      await btwPersistenceHooks?.onDeleteAside?.(id,parentId);
      await deleteBtwConversation(id,parentId);
      return true;
    }
  });
  // Long-paste is injected after this script: observe its global so the scope pill wraps as soon as it exists.
  let longPasteValue=globalThis.__agyLongPaste;
  let longPasteDescriptor=Object.getOwnPropertyDescriptor(globalThis,'__agyLongPaste');
  let longPasteAccessorInstalled=false;
  try{
    Object.defineProperty(globalThis,'__agyLongPaste',{configurable:true,enumerable:true,
      get(){return longPasteValue;},
      set(value){longPasteValue=value;syncScopePill();}});
    longPasteAccessorInstalled=true;
  }catch{}
  kit.syncSidebarHooks();
  syncScopePill();
  const dispose = () => {
    if(disposed)return;
    disposed=true;
    offDocCompactor?.();offBeforeSend?.();offDirectory?.();
    offRequestPrepare?.();offRequestConfig?.();offRequestEdit?.();
    offSidebarItems?.();offEnabled?.();offSideChatOps?.();offEnsureHook?.();offRequestActive?.();
    if(busyEditCid)kit.setConversationBusy(busyEditCid,false);
    busyEditCid='';
    globalThis.__agyInlineImages?.dispose?.();
    pendingEdit=null;suspendedEdits.clear();submittingEdits.clear();editListeners.clear();
    conversationGoals.clear();goalDetectListeners.clear();editRevertListeners.clear();
    frozenPlannerSnapshots.clear();
    if(originalSegmentRender&&kit.hookNames?.segment&&globalThis[kit.hookNames.segment]===stageSegmentRender)globalThis[kit.hookNames.segment]=originalSegmentRender;
    if(originalScopePill&&kit.hookNames?.contextScopePill&&globalThis[kit.hookNames.contextScopePill]===wrappedScopePill)globalThis[kit.hookNames.contextScopePill]=originalScopePill;
    if(longPasteAccessorInstalled){
      try{
        const cur=Object.getOwnPropertyDescriptor(globalThis,'__agyLongPaste');
        if(cur&&cur.get&&!cur.value)Object.defineProperty(globalThis,'__agyLongPaste',longPasteDescriptor||{configurable:true,enumerable:true,writable:true,value:undefined});
      }catch{}
      longPasteAccessorInstalled=false;
    }
    btwArchivedSet.clear();btwDeletedSet.clear();btwDetachedSet.clear();btwFoldedSet.clear();btwPersistenceHooks=null;btwDiskMeta={};syncedBtwSummarySig.clear();
    queueReorderBusy.clear();
    queueRecoveries.clear();
  };
  adapter.extend('chat-flow',{
    get pendingEdit(){return pendingEdit;},
    get stageUpdates(){return kit.isEnabled()&&stageUpdatesEnabled;},
    onEditChange,onGoalDetected,onEditReverted,isEditSubmitting:cid=>Boolean(cid&&submittingEdits.has(cid)),beginEdit,suspendEdit,resumeEdit,getSuspendedEdit,clearSuspendedEdits,editDraftSnapshots,cancelEdit,
    resumeGoalInvocation:(cascadeId,text='继续推进当前目标')=>kit.sendPlainUserMessage(cascadeId,String(text||'').trim()||'继续推进当前目标',{allowComposerFallback:true}),
    setConversationGoal,setStageUpdates,setGoalBar,setPrefixLock,getFrozenPlannerSnapshot,
    setInlineImages,setInlineImagesLanguage,setDocCompact,
    setBtwSubtree,setBtwPersistenceHooks,setBtwTreeState,btwTreeSnapshot,hydrateBtwSummaries,archiveBtwConversation,deleteBtwConversation,detachBtwConversation,
    userMessage,userMessageText,finalResponseText,navigateTurn,replaceText,editAndResend,
    nextBranchTitle,renameForkedConversation,reorderQueuedMessages,recoverQueuedMessage,queueRecoveryCount
  },dispose);
})();
