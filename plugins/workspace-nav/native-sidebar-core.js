(() => {
  const adapter = globalThis.__agyNativeAdapter;
  if (!adapter || typeof adapter.extend !== 'function' || !adapter.kit) return;
  const kit = adapter.kit;
  let disposed = false;

  let sidebarProjectLimit=0,sidebarProjectPinEnabled=false,sidebarEmptyProjectsEnabled=false,sidebarDrawersEnabled=false,sidebarForceExpandAll=false;
  const sidebarCollapsedProjects=new Set(),sidebarExpandedProjects=new Set(),sidebarProjectCounts=new Map();
  let sidebarLoosePinnedCount=0;
  let pinStorage=null,stopPinStorageWatch=null;
  let syncingProjectMoves=false;
  const activeProjectMoveRequests=new Map();
  const validCascadeId=kit.validCascadeId;
  const refreshSidebarList=kit.refreshSidebarList;

  // Reads the client's usePersistentState backing store synchronously; storage changes re-render the sidebar instead of a hook subscription.
  function resolveSidebarStorage(){
    if(disposed)return null;
    if(!pinStorage){
      try{
        pinStorage=kit.storageService?.()||kit.providers(kit.pageSource()).map(p=>p.value?.core?.storageService).find(s=>typeof s?.get==='function')||null;
      }catch{return null;}
      try{
        stopPinStorageWatch=pinStorage?.onDidChange?.(changes=>{
          if(changes&&typeof changes==='object'&&('pinnedProjectIds' in changes||'pinned_workspace_row_order' in changes))refreshSidebarList();
        });
      }catch{}
    }
    return pinStorage;
  }
  function persistedSidebarValue(key){
    try{const raw=resolveSidebarStorage()?.get(key);return typeof raw==='string'?JSON.parse(raw):raw;}catch{return undefined;}
  }
  function hasNativeSidebarCollapse(){
    const st=resolveSidebarStorage();
    return Boolean(st&&typeof st.get==='function'&&typeof st.store==='function');
  }
  function getNativeCollapsedProjects(){
    if(!hasNativeSidebarCollapse())return null;
    // An absent key means no collapsed projects. A failed read must not overwrite other groups.
    try{
      const raw=resolveSidebarStorage().get('sidebar_collapsed_sections');
      if(raw==null)return [];
      const ids=typeof raw==='string'?JSON.parse(raw):raw;
      return Array.isArray(ids)&&ids.every(id=>typeof id==='string'&&id.trim())?ids:null;
    }catch{return null;}
  }
  function setNativeCollapsedProjects(ids,{preserveUnknown=false,knownProjectIds=null}={}){
    const current=getNativeCollapsedProjects();
    if(!current||!Array.isArray(ids))return false;
    const cleanNext=[...new Set(ids.map(x=>typeof x==='string'?x.trim():'').filter(Boolean))];
    let finalList=cleanNext;
    if(preserveUnknown&&Array.isArray(knownProjectIds)){
      const knownSet=new Set(knownProjectIds.map(x=>typeof x==='string'?x.trim():'').filter(Boolean));
      const kept=current.filter(id=>!knownSet.has(id));
      finalList=[...new Set([...kept,...cleanNext])];
    }
    if(finalList.length===current.length&&finalList.every((id,i)=>id===current[i]))return true;
    try{resolveSidebarStorage().store('sidebar_collapsed_sections',JSON.stringify(finalList));return true;}catch{return false;}
  }
  function toggleNativeProjectCollapsed(projectId,collapsed){
    const pid=typeof projectId==='string'?projectId.trim():'';
    const current=getNativeCollapsedProjects();
    if(!pid||!current)return false;
    const wantCollapsed=typeof collapsed==='boolean'?collapsed:!current.includes(pid);
    const next=wantCollapsed
      ?(current.includes(pid)?current:[...current,pid])
      :current.filter(id=>id!==pid);
    return setNativeCollapsedProjects(next);
  }
  function reorderPinnedSectionItems(items){
    if(!Array.isArray(items)||!items.length)return items;
    const startIdx=items.findIndex(it=>it?.type==='section-header'&&it.id==='section-pinned');
    if(startIdx<0)return items;
    let endIdx=items.length;
    for(let i=startIdx+1;i<items.length;i++){
      const cur=items[i];
      if((cur?.type==='spacer'&&cur.id==='spacer-section-pinned')||cur?.type==='section-header'){endIdx=i;break;}
    }
    if(endIdx<=startIdx+2)return items;
    const looseRows=[],folderBlocks=[];
    for(let i=startIdx+1;i<endIdx;i++){
      const cur=items[i];
      if(cur?.type==='row'&&cur.groupId==='pinned'&&!cur.folderId&&!cur.isIndented)looseRows.push(cur);
      else folderBlocks.push(cur);
    }
    if(!looseRows.length||!folderBlocks.length)return items;
    return [...items.slice(0,startIdx+1),...looseRows,...folderBlocks,...items.slice(endIdx)];
  }
  function dropEmptyPinnedSpacer(items){
    if(!Array.isArray(items)||items.length<2)return items;
    const dropIdx=items.findIndex((it,i)=>it?.type==='spacer'&&it.id==='spacer-section-pinned'&&items[i-1]?.type==='section-header'&&items[i-1].id==='section-pinned');
    return dropIdx<0?items:[...items.slice(0,dropIdx),...items.slice(dropIdx+1)];
  }
  // Antigravity's redesigned sidebar drops projects with no conversations, so a new project stays hidden until its first chat.
  const keptEmptyGroups=new WeakMap();
  function keepEmptyProjectGroups(args){
    const groups=args.groups;
    if(args.archivedOnly||args.groupBy!=='project'||!Array.isArray(groups)||!Array.isArray(args.projects))return groups;
    const hit=keptEmptyGroups.get(groups);
    // Same output for the same input, or the native useMemo recomputes on every render.
    if(hit&&hit.projects===args.projects)return hit.out;
    const live=new Set(args.projects.filter(p=>p?.project?.id&&!p.project.archived&&!p.project.coordinator).map(p=>p.project.id));
    const marked=groups.map(g=>g&&!g.keepWhenEmpty&&live.has(g.id)&&Array.isArray(g.items)&&g.items.length===0?{...g,keepWhenEmpty:true}:g);
    const out=marked.some((g,i)=>g!==groups[i])?marked:groups;
    keptEmptyGroups.set(groups,{projects:args.projects,out});
    return out;
  }
  function syncSidebarHooks(){kit.syncSidebarHooks();}
  function setSidebarProjectLimit(limit){
    const next=[0,1,2,3,4,5,10,-1].includes(limit)?limit:0;
    const changed=sidebarProjectLimit!==next;
    sidebarProjectLimit=next;
    syncSidebarHooks();
    if(changed)refreshSidebarList();
  }
  function setSidebarProjectPin(enabled){
    const next=enabled===true;
    const changed=sidebarProjectPinEnabled!==next;
    sidebarProjectPinEnabled=next;
    syncSidebarHooks();
    if(changed)refreshSidebarList();
  }
  function setSidebarEmptyProjects(enabled){
    const next=enabled===true;
    const changed=sidebarEmptyProjectsEnabled!==next;
    sidebarEmptyProjectsEnabled=next;
    syncSidebarHooks();
    if(changed)refreshSidebarList();
  }
  function setSidebarDrawers(enabled){
    const next=enabled===true;
    const changed=sidebarDrawersEnabled!==next;
    sidebarDrawersEnabled=next;
    if(!next){
      sidebarCollapsedProjects.clear();
      sidebarExpandedProjects.clear();
      sidebarForceExpandAll=false;
    }
    syncSidebarHooks();
    if(changed)refreshSidebarList();
  }
  function setSidebarFoldState({collapsedProjectIds,expandedProjectIds,expandAll}={}){
    let changed=false;
    if(Array.isArray(collapsedProjectIds)){
      const cleaned=new Set(collapsedProjectIds.map(x=>typeof x==='string'?x.trim():'').filter(Boolean));
      if(cleaned.size!==sidebarCollapsedProjects.size||[...cleaned].some(id=>!sidebarCollapsedProjects.has(id))){
        sidebarCollapsedProjects.clear();
        for(const id of cleaned)sidebarCollapsedProjects.add(id);
        changed=true;
      }
    }
    if(Array.isArray(expandedProjectIds)){
      const cleanedExp=new Set(expandedProjectIds.map(x=>typeof x==='string'?x.trim():'').filter(Boolean));
      if(cleanedExp.size!==sidebarExpandedProjects.size||[...cleanedExp].some(id=>!sidebarExpandedProjects.has(id))){
        sidebarExpandedProjects.clear();
        for(const id of cleanedExp)sidebarExpandedProjects.add(id);
        changed=true;
      }
    }
    if(typeof expandAll==='boolean'&&sidebarForceExpandAll!==expandAll){
      sidebarForceExpandAll=expandAll;
      changed=true;
    }
    syncSidebarHooks();
    if(changed)refreshSidebarList();
    return sidebarDrawerSnapshot();
  }
  function sidebarDrawerSnapshot(){
    return {
      projectIds:[...sidebarProjectCounts.keys()],
      countsByProject:Object.fromEntries(sidebarProjectCounts),
      loosePinnedCount:sidebarLoosePinnedCount,
      collapsedProjectIds:[...sidebarCollapsedProjects],
      expandedProjectIds:[...sidebarExpandedProjects],
      forceExpandAll:sidebarForceExpandAll
    };
  }
  function useConversationProjectPin(cascadeId){
    const usePinnedIds=kit.hookNames?.pinnedProjectsHook?globalThis[kit.hookNames.pinnedProjectsHook]:null;
    const useTogglePin=kit.hookNames?.togglePinProjectHook?globalThis[kit.hookNames.togglePinProjectHook]:null;
    if(typeof usePinnedIds!=='function'||typeof useTogglePin!=='function')return null;
    const pinnedPair=usePinnedIds();
    const togglePin=useTogglePin();
    if(!kit.isEnabled()||!sidebarProjectPinEnabled||!cascadeId||!Array.isArray(pinnedPair?.[0])||typeof togglePin!=='function')return null;
    const summary=kit.store()?.getState?.()?.trajectorySummaries?.summaries?.[cascadeId];
    const projectId=String(summary?.trajectoryMetadata?.projectId||summary?.projectId||'').trim();
    if(!projectId||projectId==='outside-of-project')return null;
    return {projectId,pinned:pinnedPair[0].includes(projectId),toggle:()=>togglePin(projectId)};
  }
  function conversationProjectId(cascadeId='') {
    if(!cascadeId)return 'outside-of-project';
    const summary=kit.store()?.getState?.()?.trajectorySummaries?.summaries?.[cascadeId];
    return kit.normalizeProjectTarget(summary?.trajectoryMetadata?.projectId||summary?.projectId||'');
  }
  function isMovableConversation(cascadeId='') {
    if(!validCascadeId(cascadeId))return false;
    const summary=kit.store()?.getState?.()?.trajectorySummaries?.summaries?.[cascadeId];
    if(!summary||summary.annotations?.archived||summary.annotations?.coordinator)return false;
    const meta=summary.trajectoryMetadata||{};
    if(meta.parentConversationId||summary.parentConversationId||Number(meta.nestingDepth||summary.nestingDepth||0)>0||meta.isBattleModeFork)return false;
    const ops=kit.getSideChatOps?.();
    if(summary.trajectoryType===22&&!ops?.isDetached?.(cascadeId))return false;
    if(ops?.isSubtreeEnabled?.()&&ops?.snapshot?.().parentByChild?.[cascadeId])return false;
    return true;
  }
  function applySingleProjectMove(cascadeId,targetProjectId,{silentRefresh=false}={}) {
    if(syncingProjectMoves||!validCascadeId(cascadeId))return false;
    const st=kit.store();
    const summary=st?.getState?.()?.trajectorySummaries?.summaries?.[cascadeId];
    if(!st?.dispatch||!summary)return false;
    const normalized=kit.normalizeProjectTarget(targetProjectId);
    const cur=kit.normalizeProjectTarget(summary.trajectoryMetadata?.projectId||summary.projectId||'');
    const prevReq=activeProjectMoveRequests.get(cascadeId);
    if(cur===normalized&&prevReq?.projectId===normalized)return false;
    const requestId=`agy-proj-move-${cascadeId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,6)}`;
    // Record BEFORE st.dispatch because Redux notifies subscribers synchronously inside dispatch()!
    activeProjectMoveRequests.set(cascadeId,{requestId,projectId:normalized});
    kit.setProjectOverride(cascadeId,normalized);
    syncingProjectMoves=true;
    try{
      if(prevReq?.requestId){
        try{st.dispatch({type:'trajectorySummaries/dropOptimisticAnnotationBatch',payload:{cascadeIds:[cascadeId],requestId:prevReq.requestId}});}catch{}
      }
      st.dispatch({type:'trajectorySummaries/applyOptimisticAnnotationBatch',payload:{cascadeIds:[cascadeId],annotations:{projectId:normalized},requestId}});
      st.dispatch({type:'trajectorySummaries/settleOptimisticAnnotationBatch',payload:{cascadeIds:[cascadeId],requestId}});
    }catch{
      if(prevReq){activeProjectMoveRequests.set(cascadeId,prevReq);kit.setProjectOverride(cascadeId,prevReq.projectId);}
      else{activeProjectMoveRequests.delete(cascadeId);kit.setProjectOverride(cascadeId,null);}
      return false;
    }finally{
      syncingProjectMoves=false;
    }
    const childIds=kit.getSideChatOps?.()?.snapshot?.().childrenByParent?.[cascadeId];
    if(Array.isArray(childIds)&&childIds.length){
      adapter.hydrateBtwSummaries?.();
    }
    if(!silentRefresh)refreshSidebarList();
    return true;
  }
  function applyProjectOverrides(overrides) {
    if(!overrides||typeof overrides!=='object')return 0;
    let changed=0;
    for(const [cid,pid] of Object.entries(overrides)){
      if(applySingleProjectMove(cid,pid,{silentRefresh:true}))changed++;
    }
    if(changed>0)refreshSidebarList();
    return changed;
  }
  async function unarchiveConversations(ids) {
    const list = [...new Set((Array.isArray(ids) ? ids : [ids]).map(v => String(v || '').trim()).filter(validCascadeId))];
    if (!list.length) return { ok: true, count: 0, ids: [] };
    const ops = kit.getSideChatOps?.();
    const snap = ops?.snapshot?.() || { parentByChild: {} };
    const btwIds = list.filter(id => ops?.isArchived?.(id) || Boolean(snap.parentByChild?.[id]));
    const mainIds = list.filter(id => !btwIds.includes(id));
    for (const sqId of btwIds) {
      if (ops?.archive) await ops.archive(sqId, false);
      else await adapter.archiveBtwConversation?.(sqId, false);
    }
    if (!mainIds.length) return { ok: true, count: list.length, ids: list };
    await adapter.updateConversationAnnotations(mainIds, { archived: false });
    return { ok: true, count: list.length, ids: list };
  }
  async function deleteConversations(ids, { onProgress } = {}) {
    const list = [...new Set((Array.isArray(ids) ? ids : [ids]).map(v => String(v || '').trim()).filter(validCascadeId))];
    if (!list.length) return { ok: true, deletedCount: 0, deletedIds: [], failed: [] };
    const st = kit.store();
    const deletedIds = [];
    const failed = [];
    const isNotFound = err => err?.code === 5 || /not[\s_-]*found/i.test(String(err?.message || err || ''));
    const ops = kit.getSideChatOps?.();
    const snap = ops?.snapshot?.() || { parentByChild: {} };
    for (let i = 0; i < list.length; i++) {
      const id = list[i];
      const parentId = snap.parentByChild?.[id] || '';
      if (parentId || ops?.isArchived?.(id)) {
        try {
          if (ops?.delete) await ops.delete(id, parentId);
          else await adapter.deleteBtwConversation?.(id, parentId);
          deletedIds.push(id);
        } catch (error) {
          failed.push({ id, message: String(error?.message || error || '') });
        }
        try { onProgress?.({ completed: i + 1, total: list.length, id }); } catch {}
        continue;
      }
      const svc = kit.service();
      if (typeof svc.deleteCascadeTrajectory !== 'function' && typeof svc.deleteSummary !== 'function') {
        throw new Error('当前客户端不支持删除会话');
      }
      const prevSummary = st?.getState?.()?.trajectorySummaries?.summaries?.[id];
      st?.dispatch?.({ type: 'trajectorySummaries/applyOptimisticDelete', payload: { cascadeId: id } });
      try {
        if (typeof svc.deleteCascadeTrajectory === 'function') {
          try {
            await svc.deleteCascadeTrajectory(id);
          } catch (err) {
            if (isNotFound(err) && typeof svc.deleteSummary === 'function') {
              await svc.deleteSummary({ cascadeId: id }).catch(() => {});
            } else if (!isNotFound(err)) {
              throw err;
            }
          }
        } else {
          await svc.deleteSummary({ cascadeId: id });
        }
        deletedIds.push(id);
      } catch (error) {
        if (prevSummary) st?.dispatch?.({ type: 'trajectorySummaries/rollbackDelete', payload: { cascadeId: id, summary: prevSummary } });
        failed.push({ id, message: String(error?.message || error || '') });
      }
      try { onProgress?.({ completed: i + 1, total: list.length, id }); } catch {}
    }
    if (!deletedIds.length && failed.length) throw new Error(failed[0].message || '删除会话失败');
    return { ok: failed.length === 0, deletedCount: deletedIds.length, deletedIds, failed };
  }
  const offSidebarItems = kit.onSidebarItems((items,args,ctx)=>{
    if(!kit.isEnabled()||!args||args.groupBy==='none')return items;
    const snap=kit.getSideChatOps?.()?.snapshot?.()||null;
    const summaries=snap?kit.store()?.getState?.()?.trajectorySummaries?.summaries||{}:{};
    if(!args.archivedOnly){
      sidebarProjectCounts.clear();
      const countGroupItems=list=>{
        if(!Array.isArray(list))return 0;
        let n=0;
        for(const it of list){
          n+=1;
          const kids=it?.cascadeId&&snap?.childrenByParent?.[it.cascadeId];
          if(Array.isArray(kids)){
            for(const sqId of kids){
              if(!summaries[sqId]?.annotations?.archived)n+=1;
            }
          }
        }
        return n;
      };
      for(const g of [...(args.groups||[]),...(args.pinnedWorkspaces||[])]){
        if(g?.id&&g.id!=='standalone')sidebarProjectCounts.set(g.id,countGroupItems(g.items));
      }
      sidebarLoosePinnedCount=Array.isArray(args.sortedPinnedIds)?args.sortedPinnedIds.length:0;
    }
    const effectiveLimit=sidebarForceExpandAll&&!args?.archivedOnly?-1:sidebarProjectLimit;
    let res=items;
    if(effectiveLimit!==0&&Array.isArray(args.groups)){
      const origFlags=args.onlyShowFirstFewConvos||{};
      const allExpanded={...origFlags};
      for(const g of [...args.groups,...(args.pinnedWorkspaces||[])])if(g?.id&&g.id!=='standalone')allExpanded[g.id]=false;
      const full=ctx.callNative({...args,onlyShowFirstFewConvos:allExpanded});
      const totals=new Map();
      for(const g of args.groups)if(g?.id&&g.id!=='standalone')totals.set(g.id,Array.isArray(g.items)?g.items.length:0);
      if(!Array.isArray(full))res=full;
      else if(effectiveLimit===-1){
        const pinnedById=new Map((args.pinnedWorkspaces||[]).filter(w=>w?.id).map(w=>[w.id,w]));
        const expandedOut=[],seenPinnedRows=new Set();
        for(const item of full){
          if(item?.type==='row'&&item.cascadeId&&item.folderId)seenPinnedRows.add(`${item.folderId}:${item.cascadeId}`);
        }
        for(const item of full){
          if(item?.type==='show-more'&&totals.has(item.groupId))continue;
          if(sidebarForceExpandAll&&item?.type==='show-more'&&pinnedById.has(item.groupId)){
            const pw=pinnedById.get(item.groupId);
            for(const it of pw.items||[]){
              if(!it?.cascadeId||seenPinnedRows.has(`${pw.id}:${it.cascadeId}`))continue;
              seenPinnedRows.add(`${pw.id}:${it.cascadeId}`);
              expandedOut.push({type:'row',id:it.cascadeId,cascadeId:it.cascadeId,isIndented:true,groupId:pw.id,folderId:pw.id});
            }
            continue;
          }
          expandedOut.push(item);
        }
        res=expandedOut;
      }else{
        const out=[],seen=new Map();
        for(let i=0;i<full.length;i++){
          const item=full[i];
          if(item?.type==='show-more'&&totals.has(item.groupId))continue;
          if(item?.type==='row'&&item.isIndented&&totals.has(item.groupId)){
            const gid=item.groupId,total=totals.get(gid),collapsed=origFlags[gid]??true;
            const idx=seen.get(gid)||0;seen.set(gid,idx+1);
            if(!collapsed||idx<effectiveLimit)out.push(item);
            const nextItem=full[i+1];
            const isLastOfGroup=!nextItem||nextItem.type!=='row'||!nextItem.isIndented||nextItem.groupId!==gid;
            if(isLastOfGroup&&total>effectiveLimit){
              out.push({type:'show-more',id:`show-more-${gid}`,label:collapsed?`See all (${total})`:'See less',groupId:gid,isIndented:true});
            }
            continue;
          }
          out.push(item);
        }
        res=out;
      }
    }
    const pinnedOrdered=sidebarProjectPinEnabled?reorderPinnedSectionItems(res):res;
    let forceOpened=pinnedOrdered;
    const nativeCollapse=hasNativeSidebarCollapse();
    if(!args?.archivedOnly&&!nativeCollapse&&(sidebarForceExpandAll||sidebarExpandedProjects.size>0)&&Array.isArray(pinnedOrdered)){
      const groupMeta=new Map();
      for(const g of args?.groups||[]){
        if(g?.id&&g.id!=='standalone')groupMeta.set(g.id,{items:Array.isArray(g.items)?g.items:[],pinned:false});
      }
      for(const w of args?.pinnedWorkspaces||[]){
        if(w?.id)groupMeta.set(w.id,{items:Array.isArray(w.items)?w.items:[],pinned:true});
      }
      const outOpen=[];
      for(let i=0;i<pinnedOrdered.length;i++){
        const item=pinnedOrdered[i];
        if(item?.type==='header'||item?.type==='project-header'){
          const rawId=typeof item.projectId==='string'&&item.projectId?item.projectId:(typeof item.id==='string'?item.id:'');
          const pid=rawId.startsWith('header-')?rawId.slice(7):rawId;
          const meta=pid?groupMeta.get(pid):null;
          const shouldExpand=Boolean(meta&&(sidebarForceExpandAll||sidebarExpandedProjects.has(pid))&&!sidebarCollapsedProjects.has(pid));
          if(shouldExpand){
            outOpen.push({...item,isCollapsed:false});
            const existingIds=new Set();
            for(let j=i+1;j<pinnedOrdered.length;j++){
              const nxt=pinnedOrdered[j];
              if(!nxt||nxt.type==='header'||nxt.type==='project-header'||nxt.type==='section-header'||nxt.type==='spacer')break;
              if(nxt.type==='row'&&nxt.cascadeId)existingIds.add(nxt.cascadeId);
            }
            if(existingIds.size===0&&meta.items.length>0){
              for(const it of meta.items){
                if(!it?.cascadeId)continue;
                outOpen.push({
                  type:'row',
                  id:it.cascadeId,
                  cascadeId:it.cascadeId,
                  isIndented:true,
                  groupId:pid,
                  ...(meta.pinned?{folderId:pid}:{})
                });
              }
            }
            continue;
          }
        }
        outOpen.push(item);
      }
      forceOpened=outOpen;
    }
    return dropEmptyPinnedSpacer(forceOpened);
  },{order:10,id:'workspace-nav.sidebar-items',enabled:()=>sidebarProjectLimit!==0||sidebarProjectPinEnabled||sidebarDrawersEnabled||sidebarCollapsedProjects.size>0||sidebarExpandedProjects.size>0||sidebarForceExpandAll});
  const offSidebarCollapse = kit.onSidebarItems((items,args)=>{
    if(!kit.isEnabled()||hasNativeSidebarCollapse()||!args?.archivedOnly&&sidebarCollapsedProjects.size===0||!Array.isArray(items))return items;
    if(args?.archivedOnly)return items;
    const collapsedOut=[];
    let curHeaderPid='';
    for(const item of items){
      if(item?.type==='section-header'||item?.type==='spacer'){
        curHeaderPid='';
        collapsedOut.push(item);
        continue;
      }
      if(item?.type==='header'||item?.type==='project-header'){
        const rawId=typeof item.projectId==='string'&&item.projectId?item.projectId:(typeof item.id==='string'?item.id:'');
        const pid=rawId.startsWith('header-')?rawId.slice(7):rawId;
        curHeaderPid=pid;
        collapsedOut.push(pid&&sidebarCollapsedProjects.has(pid)?{...item,isCollapsed:true}:item);
        continue;
      }
      if(item?.type==='row'||item?.type==='show-more'){
        const rowPid=item.folderId||(item.isIndented&&item.groupId&&item.groupId!=='pinned'&&item.groupId!=='standalone'?item.groupId:'')||(item.isIndented?curHeaderPid:'');
        if(rowPid&&sidebarCollapsedProjects.has(rowPid))continue;
      }
      collapsedOut.push(item);
    }
    return collapsedOut;
  },{order:90,id:'workspace-nav.sidebar-collapse',enabled:()=>sidebarCollapsedProjects.size>0});
  const offSidebarData = kit.onSidebarData((args)=>{
    let next=args;
    const pinned=sidebarProjectPinEnabled&&args&&args.includePinnedSection&&!args.archivedOnly&&(!Array.isArray(args.pinnedProjectIds)||args.pinnedProjectIds.length===0)?persistedSidebarValue('pinnedProjectIds'):null;
    if(Array.isArray(pinned)){
      const order=persistedSidebarValue('pinned_workspace_row_order');
      next={
        ...args,
        pinnedProjectIds:[...new Set(pinned.filter(id=>typeof id==='string'))],
        pinnedConversationProjectIds:args.pinnedConversationProjectIds??{},
        pinnedWorkspaceRowOrder:args.pinnedWorkspaceRowOrder??(order&&typeof order==='object'&&!Array.isArray(order)?order:{})
      };
    }
    if(sidebarEmptyProjectsEnabled&&next){
      const groups=keepEmptyProjectGroups(next);
      if(groups!==next.groups)next={...next,groups};
    }
    return next;
  },{order:10,id:'workspace-nav.sidebar-data',enabled:()=>sidebarProjectPinEnabled||sidebarEmptyProjectsEnabled});
  const offProjectHeader = kit.onProjectHeader((props)=>{
    if(!kit.isEnabled()||!sidebarProjectPinEnabled||!props?.projectId||props.onTogglePin)return props;
    const usePinnedIds=kit.hookNames?.pinnedProjectsHook?globalThis[kit.hookNames.pinnedProjectsHook]:null;
    const useTogglePin=kit.hookNames?.togglePinProjectHook?globalThis[kit.hookNames.togglePinProjectHook]:null;
    const pinnedPair=typeof usePinnedIds==='function'?usePinnedIds():null;
    const togglePin=typeof useTogglePin==='function'?useTogglePin():null;
    if(!Array.isArray(pinnedPair?.[0])||typeof togglePin!=='function')return props;
    const isPinned=pinnedPair[0].includes(props.projectId);
    return {
      ...props,
      isPinned,
      onTogglePin:togglePin,
      ...(isPinned&&!props.isPinned?{onPointerDown:undefined}:{})
    };
  },{order:10,id:'workspace-nav.project-header',enabled:()=>sidebarProjectPinEnabled});
  kit.syncSidebarHooks();
  const dispose = () => {
    if(disposed)return;
    disposed=true;
    offSidebarItems?.();offSidebarCollapse?.();offSidebarData?.();offProjectHeader?.();
    try{if(typeof stopPinStorageWatch==='function')stopPinStorageWatch();else stopPinStorageWatch?.dispose?.();}catch{}
    stopPinStorageWatch=null;pinStorage=null;
    for(const cid of activeProjectMoveRequests.keys())kit.setProjectOverride(cid,null);
    activeProjectMoveRequests.clear();
    sidebarCollapsedProjects.clear();sidebarExpandedProjects.clear();sidebarProjectCounts.clear();
    sidebarLoosePinnedCount=0;sidebarForceExpandAll=false;sidebarDrawersEnabled=false;
  };
  adapter.extend('workspace-nav',{
    conversationProjectId,isMovableConversation,applySingleProjectMove,applyProjectOverrides,
    setSidebarProjectLimit,setSidebarProjectPin,setSidebarEmptyProjects,setSidebarDrawers,setSidebarFoldState,sidebarDrawerSnapshot,useConversationProjectPin,
    hasNativeSidebarCollapse,getNativeCollapsedProjects,setNativeCollapsedProjects,toggleNativeProjectCollapsed,
    unarchiveConversations,deleteConversations
  },dispose);
})();
