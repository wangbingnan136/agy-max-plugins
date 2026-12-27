(() => {
  const adapter = globalThis.__agyNativeAdapter;
  if (!adapter || typeof adapter.extend !== 'function' || !adapter.kit) return;
  const kit = adapter.kit;
  let disposed = false;

  let cacheKeepAliveEnabled=false,imageCompactEnabled=false;
  let keepAliveInFlightCid='';
  const CACHE_KEEP_ALIVE_HINT='Cache Keep-Alive Hint: When delegating a subagent task expected to run longer than 3.5 minutes, call schedule(DurationSeconds: 210, TimerCondition: "any") alongside it so the prompt cache stays warm (cancels at zero cost if the subagent replies earlier).';

  function hasPendingUserSteerForCascade(cascadeId=''){
    if(!cascadeId)return false;
    if(kit.isConversationBusy(cascadeId))return true;
    try{
      const st=kit.resolveAgentProvider(cascadeId)?.getState?.();
      if(st?.conversationId===cascadeId&&Array.isArray(st?.pendingUserInputs)&&st.pendingUserInputs.length>0)return true;
      if(typeof document?.querySelectorAll==='function'){
        for(const card of document.querySelectorAll('.surface-composer-card,[data-testid="agent-input-box"]')){
          if(kit.isNestedComposer(card))continue;
          const cid=kit.composerCascadeId(card);
          if(cid&&cid!==cascadeId)continue;
          if(card.querySelector?.('[data-queued-msg-id]'))return true;
        }
      }
    }catch{}
    return false;
  }
  function isConversationIdleForKeepAlive(cascadeId=''){
    if(!cascadeId||!/^[a-zA-Z0-9][a-zA-Z0-9_~-]{0,127}$/.test(cascadeId))return false;
    if(keepAliveInFlightCid||hasPendingUserSteerForCascade(cascadeId))return false;
    if(kit.hasComposerDraftOrMedia(cascadeId)||kit.hasVisibleStopButtonForCascade(cascadeId))return false;
    const summary=kit.store()?.getState?.()?.trajectorySummaries?.summaries?.[cascadeId];
    if(summary){
      if(summary.notFullyIdle||summary.hasRunningSubagents||kit.isRunningCascadeStatus(summary.status))return false;
      if((Number(summary.backgroundTaskCount)||0)>0)return false;
      if(Array.isArray(summary.waitingSteps)&&summary.waitingSteps.length>0)return false;
    }
    const exec=kit.executionState(cascadeId);
    if(!exec)return true;
    if(exec.notFullyIdle||exec.hasRunningSubagents||(exec.backgroundTaskCount||0)>0||(exec.waitingStepsCount||0)>0)return false;
    if(Array.isArray(exec.activeSubagents)&&exec.activeSubagents.length>0)return false;
    if(kit.isRunningCascadeStatus(exec.status))return false;
    if(exec.live){
      if(exec.live.waiting||exec.live.inFlightStep)return false;
      if(!kit.isTurnTailTrulySettled({
        tailCase:exec.live.lastCase,
        tailStatus:exec.live.lastStatus,
        toolCallCount:exec.live.toolCallCount||0,
        terminationReason:exec.terminationReason
      }))return false;
    }else if(exec.terminationReason===7||exec.terminationReason===12){
      return false;
    }
    return true;
  }
  async function resolvePrePingState(cascadeId,svc){
    let lastStepIndex=-1,isCompactedTail=false,tailInFlight=false,genCount=0,lastUserConfig=null,lastUserAgentSpec=null;
    const execNow=kit.executionState(cascadeId);
    if(typeof svc?.getCascadeTrajectory==='function'){
      try{
        const data=await svc.getCascadeTrajectory({cascadeId});
        const steps=Array.isArray(data?.trajectory?.steps)?data.trajectory.steps:[];
        const gens=Array.isArray(data?.trajectory?.generatorMetadata)?data.trajectory.generatorMetadata:[];
        genCount=gens.length;
        if(steps.length){
          const indices=steps.map((s,idx)=>typeof HU==='function'?Number(HU(s?.metadata)):(Number.isInteger(s?.metadata?.index)?s.metadata.index:idx)).filter(Number.isInteger);
          if(indices.length)lastStepIndex=Math.max(...indices);
          for(let i=steps.length-1;i>=0;i--){
            const step=steps[i]?.step;
            if(step?.case!=='userInput')continue;
            const val=step.value||{};
            lastUserConfig=val.userConfig||val.lastUserConfig||null;
            lastUserAgentSpec=val.userAgentSpec||null;
            break;
          }
          const tail=steps.at(-1);
          const tailCase=String(tail?.step?.case||'');
          if(/checkpoint|compaction/i.test(tailCase))isCompactedTail=true;
          const tailVal=tail?.step?.value||{};
          const tailToolCalls=Array.isArray(tailVal.toolCalls)?tailVal.toolCalls.length:0;
          if(steps.some(s=>kit.isStepStatusInFlight(s?.status))||!kit.isTurnTailTrulySettled({
            tailCase,
            tailStatus:tail?.status,
            toolCallCount:tailToolCalls,
            terminationReason:execNow?.terminationReason
          })){
            tailInFlight=true;
          }
        }
      }catch{}
    }
    if(lastStepIndex<0){
      if(Number.isInteger(execNow?.lastStepIndex))lastStepIndex=execNow.lastStepIndex;
    }
    return {lastStepIndex,isCompactedTail,tailInFlight,genCount,lastUserConfig,lastUserAgentSpec};
  }
  async function sendKeepAlivePing(cascadeId,{pollMs=200,timeoutMs=25000}={}){
    if(!isConversationIdleForKeepAlive(cascadeId))return {ok:false,reason:'busy'};
    let svc=null;
    try{svc=adapter.service();}catch{}
    const chatCtx=kit.findChatContextForCascade(cascadeId);
    const stepHandler=chatCtx?.stepHandler;
    const canRevert=typeof stepHandler?.revertToIndex==='function'||typeof svc?.revertToCascadeStep==='function';
    if(!canRevert)return {ok:false,reason:'no_revert_handler'};
    if(typeof svc?.sendUserCascadeMessage!=='function')return {ok:false,reason:'no_send'};
    const pre=await resolvePrePingState(cascadeId,svc);
    if(!Number.isInteger(pre.lastStepIndex)||pre.lastStepIndex<0)return {ok:false,reason:'no_steps'};
    if(pre.isCompactedTail)return {ok:false,reason:'already_compacted'};
    if(pre.tailInFlight||!isConversationIdleForKeepAlive(cascadeId))return {ok:false,reason:'busy'};
    keepAliveInFlightCid=cascadeId;
    kit.setLongOperation(cascadeId,true);
    const item=(typeof I==='object'&&I?.TextOrScopeItemSchema&&typeof Wb==='function')
      ?Wb(I.TextOrScopeItemSchema,{chunk:{case:'text',value:'Reply OK only. Do not call any tools.'}})
      :{chunk:{case:'text',value:'Reply OK only. Do not call any tools.'}};
    let inputTokens=null,cacheReadTokens=null,pingError='',revertError='',pingDispatched=false;
    const releaseInternal=kit.beginInternalRequest(cascadeId);
    try{
      try{
        // Always send via direct RPC so keep-alive never inserts an optimistic UI effect that can wedge after revert.
        const tmpl=kit.lastRequestTemplate(cascadeId);
        const fallbackMeta=!tmpl?.metadata?kit.latestRequestTemplate?.()?.metadata:null;
        const payload={
          ...(tmpl||{}),
          ...(fallbackMeta?{metadata:fallbackMeta}:{}),
          ...(!tmpl?.cascadeConfig&&pre.lastUserConfig?{cascadeConfig:pre.lastUserConfig}:{}),
          ...(!tmpl?.customAgentSpec&&pre.lastUserAgentSpec?{customAgentSpec:pre.lastUserAgentSpec}:{}),
          cascadeId,
          items:[item]
        };
        pingDispatched=true;
        await svc.sendUserCascadeMessage(payload);
      }finally{
        releaseInternal();
      }
      const deadline=Date.now()+Math.max(500,Number(timeoutMs)||25000);
      let advanced=false,settled=false;
      while(Date.now()<deadline){
        if(typeof setTimeout==='function')await new Promise(r=>setTimeout(r,Math.max(10,Number(pollMs)||200)));
        else await Promise.resolve();
        const cur=await resolvePrePingState(cascadeId,svc);
        const exec=kit.executionState(cascadeId);
        if(cur.lastStepIndex>pre.lastStepIndex||cur.genCount>pre.genCount)advanced=true;
        const done=!cur.tailInFlight&&(!exec||(!exec.notFullyIdle&&!exec.hasRunningSubagents&&(exec.backgroundTaskCount||0)===0&&!exec.live?.inFlightStep&&!kit.isRunningCascadeStatus(exec.status)));
        if(advanced&&done){settled=true;break;}
      }
      if(!settled){
        await svc?.cancelCascadeInvocation?.({cascadeId}).catch(()=>{});
        pingError='timeout';
      }else if(typeof svc?.getCascadeTrajectory==='function'){
        try{
          const after=await svc.getCascadeTrajectory({cascadeId});
          const gens=Array.isArray(after?.trajectory?.generatorMetadata)?after.trajectory.generatorMetadata:[];
          const lastGen=gens.at(-1);
          if(lastGen){
            const usage=lastGen.metadata?.value?.usage||{};
            inputTokens=Number(usage.inputTokens??usage.promptTokens??lastGen.inputTokens)||0;
            cacheReadTokens=Number(usage.cacheReadTokens??usage.cachedContentTokenCount??lastGen.cacheReadTokens)||0;
            if(lastGen.error)pingError=String(lastGen.error);
          }
        }catch{}
      }
    }catch(err){
      pingError=String(err?.message||err||'ping_failed');
    }finally{
      releaseInternal();
      if(pingDispatched){
        try{
          const revertRes=typeof stepHandler?.revertToIndex==='function'
            ?await stepHandler.revertToIndex(cascadeId,pre.lastStepIndex,{conversationOnly:true})
            :await svc.revertToCascadeStep(cascadeId,pre.lastStepIndex,undefined,true);
          if(revertRes?.sentAsPrompt)revertError='revert_sent_as_prompt';
        }catch(err){
          revertError=String(err?.message||err||'revert_failed');
        }
      }
      keepAliveInFlightCid='';
      kit.setLongOperation(cascadeId,false);
    }
    const finalError=pingError||revertError;
    if(finalError)return {ok:false,reason:'error',error:finalError,revertedTo:pre.lastStepIndex,timestampMs:Date.now()};
    return {ok:true,revertedTo:pre.lastStepIndex,timestampMs:Date.now(),inputTokens,cacheReadTokens,error:''};
  }
  function resolveNestedMessageSchema(parentSchema,fieldNames){
    if(!parentSchema)return null;
    if(parentSchema.field&&typeof parentSchema.field==='object'){
      for(const name of fieldNames){
        if(parentSchema.field[name]?.message)return parentSchema.field[name].message;
      }
    }
    if(Array.isArray(parentSchema.fields)){
      const hit=parentSchema.fields.find(f=>fieldNames.includes(f?.localName)||fieldNames.includes(f?.name));
      if(hit?.message)return hit.message;
    }
    return null;
  }
  async function sendBackgroundCompact(cascadeId,stillIdle){
    const ready=()=>!disposed&&isConversationIdleForKeepAlive(cascadeId)&&(!stillIdle||stillIdle());
    if(!ready())return {ok:false,reason:'busy'};
    let svc=null;
    try{svc=adapter.service();}catch{}
    const chatCtx=kit.findChatContextForCascade(cascadeId);
    const pre=await resolvePrePingState(cascadeId,svc);
    if(pre.tailInFlight||!ready())return {ok:false,reason:'busy'};
    if(pre.isCompactedTail)return {ok:false,reason:'already_compacted'};
    if(typeof svc?.compactConversation==='function'){
      try{await svc.compactConversation({cascadeId});return {ok:true,method:'rpc'};}
      catch(err){
        if(!ready())return {ok:false,reason:'busy'};
        if(err?.code!==12&&!/\b(?:unimplemented|method not found|unknown method)\b/i.test(String(err?.code||'')+' '+err?.message)){
          return {ok:false,reason:'error',error:String(err?.message||err||'rpc_failed')};
        }
      }
    }
    if(typeof chatCtx?.sendMessage!=='function'&&typeof svc?.sendUserCascadeMessage!=='function')return {ok:false,reason:'no_send'};
    const schemas=globalThis.__agyNativeBindings?.commonSchemas||(typeof I==='object'?I:null);
    const itemSchema=(typeof I==='object'&&I?.TextOrScopeItemSchema)||schemas?.TextOrScopeItemSchema||null;
    const csiSchema=schemas?.ContextScopeItemSchema||(typeof I==='object'&&I?.ContextScopeItemSchema)||null;
    const slashScopeSchema=schemas?.SlashCommandScopeItemSchema
      ||(typeof I==='object'&&I?.SlashCommandScopeItemSchema)
      ||resolveNestedMessageSchema(csiSchema,['slashCommand','slash_command']);
    const slashInfoSchema=schemas?.SlashCommandInfoSchema
      ||(typeof I==='object'&&I?.SlashCommandInfoSchema)
      ||resolveNestedMessageSchema(slashScopeSchema,['info']);
    // Never fall back to plain text "/compact": that sends a normal prompt to the LLM instead of running compaction.
    if(!itemSchema||!csiSchema||!slashScopeSchema||typeof Wb!=='function')return {ok:false,reason:'no_compact_schema'};
    let compactInfo=null;
    if(typeof svc?.getSlashCommands==='function'){
      try{
        const res=await svc.getSlashCommands({cascadeId});
        const cmds=Array.isArray(res)?res:(Array.isArray(res?.commands)?res.commands:[]);
        const match=cmds.find(c=>String(c?.info?.name||'').trim().toLowerCase()==='compact');
        if(match?.info)compactInfo=match.info;
      }catch{}
      if(!ready())return {ok:false,reason:'busy'};
    }
    const infoInit={name:'compact',type:1,icon:'collapse_all'};
    const infoVal=compactInfo||(slashInfoSchema?Wb(slashInfoSchema,infoInit):infoInit);
    const slashScope=Wb(slashScopeSchema,{info:infoVal});
    const csi=Wb(csiSchema,{scopeItem:{case:'slashCommand',value:slashScope}});
    const item=Wb(itemSchema,{chunk:{case:'item',value:csi}});
    const releaseInternal=kit.beginInternalRequest(cascadeId);
    try{
      if(typeof chatCtx?.sendMessage==='function'){
        await chatCtx.sendMessage({type:1,cascadeId,items:[item],media:[],commentOverrides:{artifactComments:[],fileDiffComments:[],fileComments:[]}});
      }else{
        const tmpl=kit.lastRequestTemplate(cascadeId)||{};
        await svc.sendUserCascadeMessage({...tmpl,cascadeId,items:[item]});
      }
      return {ok:true,method:'slashCommand'};
    }catch(err){
      return {ok:false,reason:'error',error:String(err?.message||err||'compact_failed')};
    }finally{
      releaseInternal();
    }
  }
  function canKeepAliveBackground(cascadeId=''){
    if(!cascadeId)return false;
    let svc=null;
    try{svc=adapter.service();}catch{}
    if(typeof svc?.sendUserCascadeMessage!=='function')return false;
    if(typeof svc?.revertToCascadeStep==='function')return true;
    const ctx=kit.findChatContextForCascade(cascadeId);
    return typeof ctx?.stepHandler?.revertToIndex==='function';
  }
  function setCacheKeepAlive(enabled){cacheKeepAliveEnabled=enabled===true;}
  function setImageCompact(enabled){imageCompactEnabled=enabled===true;}
  const offTailNote=kit.addTailNoteProvider(()=>cacheKeepAliveEnabled?CACHE_KEEP_ALIVE_HINT:'');
  const IMAGE_COMPACT_MIMES=['image/png','image/jpeg','image/webp'];
  const offImageCompactor=kit.addMediaCompactor({
    role:'slotted',order:20,id:'telemetry.image-compact',
    enabled:()=>imageCompactEnabled&&kit.isEnabled()&&typeof globalThis.__agyInlineImages?.compactAttachment==='function',
    isEligible:(file,ctx)=>IMAGE_COMPACT_MIMES.includes(file?.type)
      && (ctx?.supportedMimeTypes==null || (ctx.supportedMimeTypes.get?.(file.type)===true&&ctx.supportedMimeTypes.get?.('image/webp')===true)),
    compact:(file,ctx)=>globalThis.__agyInlineImages.compactAttachment(file,undefined,ctx.supportedMimeTypes)
  });
  const dispose = () => {
    if(disposed)return;
    disposed=true;
    offTailNote?.();offImageCompactor?.();
    if(keepAliveInFlightCid)kit.setLongOperation(keepAliveInFlightCid,false);
    keepAliveInFlightCid='';cacheKeepAliveEnabled=false;imageCompactEnabled=false;
  };
  adapter.extend('telemetry',{
    get keepAliveInFlight(){return keepAliveInFlightCid;},
    setCacheKeepAlive,setImageCompact,isConversationIdleForKeepAlive,canKeepAliveBackground,sendKeepAlivePing,sendBackgroundCompact
  },dispose);
})();
