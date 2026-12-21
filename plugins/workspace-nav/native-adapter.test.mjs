import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { CORE_DIR } from '../../scripts/core-path.mjs';

const nativeClientSource = readFileSync(join(CORE_DIR, 'lib', 'native-client.js'), 'utf8');
const pluginSource = readFileSync(join(import.meta.dirname, 'native-sidebar-core.js'), 'utf8');
const boot = context => { vm.runInContext(nativeClientSource, context); vm.runInContext(pluginSource, context); return context.__agyNativeAdapter; };

test('setSidebarProjectLimit controls per-project visible rows, supports show-all, and restores cleanly',()=>{
  const nativeFlat=args=>{
    const out=[];
    for(const g of args.groups){
      out.push({type:'header',id:`header-${g.id}`,label:g.label});
      const collapsed=args.onlyShowFirstFewConvos?.[g.id]??true;
      const slice=collapsed?g.items.slice(0,6):g.items;
      for(const it of slice)out.push({type:'row',id:it.cascadeId,cascadeId:it.cascadeId,isIndented:true,groupId:g.id});
      if(g.items.length>6)out.push({type:'show-more',id:`show-more-${g.id}`,label:collapsed?`See all (${g.items.length})`:'See less',groupId:g.id,isIndented:true});
    }
    return out;
  };
  const context=vm.createContext({
    document:{querySelector:()=>null},
    __agyNativeBindings:{names:{resolve:'sjc',segment:'Yyc',menu:'lHc',sidebarItems:'VWc'}},
    VWc:nativeFlat
  });
  boot(context);
  const adapter=context.__agyNativeAdapter;
  const groups=[{id:'p1',label:'Proj1',items:Array.from({length:8},(_,i)=>({cascadeId:`c${i}`}))}];
  const call=flags=>context.VWc({groups,groupBy:'project',onlyShowFirstFewConvos:flags});

  adapter.setSidebarProjectLimit(2);
  let items=call({});
  assert.equal(items.filter(x=>x.type==='row').length,2);
  assert.equal(items.at(-1).type,'show-more');assert.equal(items.at(-1).label,'See all (8)');

  items=call({p1:false});
  assert.equal(items.filter(x=>x.type==='row').length,8);
  assert.equal(items.at(-1).label,'See less');

  adapter.setSidebarProjectLimit(-1);
  items=call({});
  assert.equal(items.filter(x=>x.type==='row').length,8);
  assert.equal(items.some(x=>x.type==='show-more'),false);

  adapter.setSidebarProjectLimit(0);
  assert.equal(context.VWc,nativeFlat);
  adapter.setSidebarProjectLimit(3);
  adapter.dispose();
  assert.equal(context.VWc,nativeFlat);
});


test('setSidebarProjectPin enables Codex-style project pinning, orders loose pinned chats above pinned folders, and restores cleanly',()=>{
  let pinnedIds=['proj-b'];
  const togglePin=id=>{pinnedIds=pinnedIds.includes(id)?pinnedIds.filter(x=>x!==id):[...pinnedIds,id];};
  const nativeSidebarItems=args=>{
    const out=[];
    const hasPinnedSection=(args.pinnedWorkspaces?.length||0)>0||(args.sortedPinnedIds?.length||0)>0;
    if(hasPinnedSection){
      out.push({type:'section-header',id:'section-pinned',title:'Pinned'});
      if(!args.pinnedCollapsed){
        for(const w of args.pinnedWorkspaces||[]){
          out.push({type:'header',id:`header-${w.id}`,label:w.label,isCollapsed:false});
          for(const it of w.items.slice(0,5))out.push({type:'row',id:it.cascadeId,cascadeId:it.cascadeId,isIndented:true,groupId:w.id,folderId:w.id});
          if(w.items.length>5)out.push({type:'show-more',id:`show-more-${w.id}`,label:`Show ${w.items.length-5} More`,groupId:w.id,isIndented:true});
        }
        for(const cid of args.sortedPinnedIds||[]){
          out.push({type:'row',id:cid,cascadeId:cid,isIndented:false,groupId:'pinned'});
        }
      }
      out.push({type:'spacer',id:'spacer-section-pinned',height:16});
    }
    for(const g of args.groups||[]){
      out.push({type:'header',id:`header-${g.id}`,label:g.label});
      for(const it of g.items)out.push({type:'row',id:it.cascadeId,cascadeId:it.cascadeId,isIndented:true,groupId:g.id});
    }
    return out;
  };
  const nativeSidebarData=args=>{
    const pSet=new Set(args.pinnedProjectIds||[]);
    const pinnedWorkspaces=(args.groups||[]).filter(g=>pSet.has(g.id));
    const groups=(args.groups||[]).filter(g=>!pSet.has(g.id));
    const flatItems=context.VWc({groups,groupBy:'project',pinnedWorkspaces,sortedPinnedIds:['pin-chat-1','pin-chat-2'],onlyShowFirstFewConvos:{}});
    return {groups,pinnedWorkspaces,flatItems,togglePagination:()=>{},onlyShowFirstFewConvos:{},visibleConversationGroupSectionIds:[]};
  };
  let renderedHeaderProps=null;
  const nativeProjectHeader=props=>{renderedHeaderProps=props;return props;};
  let hookCalls=0,storageListeners=0;
  const storageService={
    get:key=>key==='pinnedProjectIds'?JSON.stringify(pinnedIds):key==='pinned_workspace_row_order'?'{}':undefined,
    onDidChange:()=>{storageListeners++;return()=>{storageListeners--;};}
  };
  const pageEl={'__reactFiber$p':{tag:10,memoizedProps:{value:{core:{storageService}}},return:null}};
  const context=vm.createContext({
    document:{querySelector:sel=>sel==='#root'?{firstElementChild:pageEl}:null},
    __agyNativeBindings:{
      names:{
        resolve:'sjc',
        segment:'Yyc',
        menu:'lHc',
        sidebarItems:'VWc',
        sidebarData:'Bkd',
        projectHeader:'Tld',
        pinnedProjectsHook:'Uic',
        togglePinProjectHook:'Wic'
      }
    },
    VWc:nativeSidebarItems,
    Bkd:nativeSidebarData,
    Tld:nativeProjectHeader,
    Uic:()=>{hookCalls++;return [pinnedIds,()=>{}];},
    Wic:()=>togglePin
  });
  boot(context);
  const adapter=context.__agyNativeAdapter;
  adapter.setSidebarProjectPin(true);

  const allGroups=[
    {id:'proj-a',label:'magpie',items:[{cascadeId:'a1'}]},
    {id:'proj-b',label:'instabox管理工具',items:Array.from({length:7},(_,i)=>({cascadeId:`b${i}`}))}
  ];
  const res=context.Bkd({groups:allGroups,includePinnedSection:true,archivedOnly:false,pinnedProjectIds:[]});
  // sidebarData is swapped in after the sidebar mounted, so it must read storage instead of calling hooks (React #311).
  assert.equal(hookCalls,0);
  assert.equal(storageListeners,1);
  // Pinned project moves out of unpinned groups into pinnedWorkspaces
  assert.deepEqual(Array.from(res.groups,g=>g.id),['proj-a']);
  assert.deepEqual(Array.from(res.pinnedWorkspaces,g=>g.id),['proj-b']);
  // Codex order inside section-pinned: loose pinned chats FIRST, then pinned project folder + 5 rows + Show 2 More!
  const pinnedSliceIds=Array.from(res.flatItems.slice(0,res.flatItems.findIndex(i=>i.id==='spacer-section-pinned')),i=>i.id);
  assert.deepEqual(pinnedSliceIds,[
    'section-pinned',
    'pin-chat-1',
    'pin-chat-2',
    'header-proj-b',
    'b0','b1','b2','b3','b4',
    'show-more-proj-b'
  ]);
  // When Pinned is collapsed (section-pinned immediately followed by spacer-section-pinned), drop the idle 16px spacer
  const collapsedItems=context.VWc({groups:[{id:'proj-a',label:'magpie',items:[]}],groupBy:'project',pinnedWorkspaces:[],sortedPinnedIds:['pin-chat-1'],pinnedCollapsed:true,onlyShowFirstFewConvos:{}});
  assert.deepEqual(Array.from(collapsedItems,i=>i.id),['section-pinned','header-proj-a']);
  const expandedItems=context.VWc({groups:[{id:'proj-a',label:'magpie',items:[]}],groupBy:'project',pinnedWorkspaces:[],sortedPinnedIds:['pin-chat-1'],pinnedCollapsed:false,onlyShowFirstFewConvos:{}});
  assert.equal(expandedItems.some(i=>i.id==='spacer-section-pinned'),true);

  // Project header receives isPinned and onTogglePin automatically, and clears unpinned drag onPointerDown
  context.Tld({projectId:'proj-b',isPinned:false,onPointerDown:()=>{}});
  assert.equal(renderedHeaderProps.isPinned,true);
  assert.equal(renderedHeaderProps.onPointerDown,undefined);
  assert.equal(typeof renderedHeaderProps.onTogglePin,'function');
  renderedHeaderProps.onTogglePin('proj-b');
  assert.deepEqual(pinnedIds,[]);

  adapter.dispose();
  assert.equal(storageListeners,0);
  assert.equal(context.VWc,nativeSidebarItems);
  assert.equal(context.Bkd,nativeSidebarData);
  assert.equal(context.Tld,nativeProjectHeader);
});


test('setSidebarEmptyProjects keeps empty real projects in the redesigned sidebar with a stable groups array',()=>{
  let seen=null;
  const nativeSidebarData=args=>{seen=args;return {};};
  const context=vm.createContext({
    document:{querySelector:()=>null},
    __agyNativeBindings:{names:{sidebarData:'Bkd'}},
    Bkd:nativeSidebarData
  });
  boot(context);
  const adapter=context.__agyNativeAdapter;
  const projects=[{project:{id:'new'}},{project:{id:'full'}},{project:{id:'old',archived:true}}];
  const groups=[
    {id:'new',label:'CodexPlusPlus',items:[]},
    {id:'full',label:'agy-max',items:[{cascadeId:'c1'}]},
    {id:'old',label:'archived',items:[]},
    {id:'custom-section',label:'My group',items:[]}
  ];
  const args={groupBy:'project',groups,projects};
  assert.equal(context.Bkd,nativeSidebarData);

  adapter.setSidebarEmptyProjects(true);
  context.Bkd(args);
  assert.deepEqual(Array.from(seen.groups,g=>Boolean(g.keepWhenEmpty)),[true,false,false,false]);
  assert.equal(seen.groups[1],groups[1]);
  const first=seen.groups;
  context.Bkd({...args});
  assert.equal(seen.groups,first);

  context.Bkd({...args,groupBy:'repo'});
  assert.equal(seen.groups,groups);
  context.Bkd({...args,archivedOnly:true});
  assert.equal(seen.groups,groups);

  adapter.setSidebarEmptyProjects(false);
  assert.equal(context.Bkd,nativeSidebarData);
});


test('unarchiveConversations and deleteConversations sync Redux summaries optimistically and handle batch progress & errors', async () => {
  const dispatched = [];
  const updatedCalls = [];
  const deletedTrajectories = [];
  const deletedSummaries = [];
  const summaries = {
    'arch-1': { summary: 'Chat 1', annotations: { archived: true } },
    'arch-ghost': { summary: 'Ghost chat', annotations: { archived: true } },
    'arch-fail': { summary: 'Fail chat', annotations: { archived: true } }
  };
  const reduxStore = {
    getState: () => ({ trajectorySummaries: { summaries } }),
    dispatch: action => dispatched.push(action)
  };
  const svc = {
    forkConversation: async () => ({}),
    updateConversationAnnotations: async (ids, annotations, merge) => {
      updatedCalls.push({ ids, annotations, merge });
    },
    deleteCascadeTrajectory: async id => {
      if (id === 'arch-ghost') {
        const err = new Error('Trajectory not found on disk');
        err.code = 5;
        throw err;
      }
      if (id === 'arch-fail') throw new Error('disk locked');
      deletedTrajectories.push(id);
    },
    deleteSummary: async ({ cascadeId }) => {
      deletedSummaries.push(cascadeId);
    }
  };
  const element = {
    '__reactFiber$root': {
      tag: 10,
      type: {},
      memoizedProps: { value: svc },
      return: {
        tag: 10,
        type: {},
        memoizedProps: { value: { store: reduxStore } },
        return: null
      }
    }
  };
  const context = vm.createContext({
    document: { querySelector: () => element },
    YF: { ConversationAnnotationsSchema: { name: 'ConversationAnnotations' } },
    Wb: (schema, data) => ({ $schema: schema.name, ...data })
  });
  boot(context);
  const adapter = context.__agyNativeAdapter;

  const restoreRes = await adapter.unarchiveConversations(['arch-1', 'arch-1', 'bad id!']);
  assert.deepEqual(Array.from(restoreRes.ids), ['arch-1']);
  assert.equal(updatedCalls.length, 1);
  assert.deepEqual(Array.from(updatedCalls[0].ids), ['arch-1']);
  assert.equal(updatedCalls[0].annotations.archived, false);
  assert.equal(updatedCalls[0].annotations.$schema, 'ConversationAnnotations');
  assert.equal(updatedCalls[0].merge, true);
  assert.ok(dispatched.some(a => a.type === 'trajectorySummaries/applyOptimisticAnnotationBatch'));
  assert.ok(dispatched.some(a => a.type === 'trajectorySummaries/settleOptimisticAnnotationBatch'));

  dispatched.length = 0;
  const progressLog = [];
  const delRes = await adapter.deleteConversations(['arch-1', 'arch-ghost', 'arch-fail'], {
    onProgress: p => progressLog.push(`${p.completed}/${p.total}:${p.id}`)
  });
  assert.equal(delRes.ok, false);
  assert.equal(delRes.deletedCount, 2);
  assert.deepEqual(Array.from(delRes.deletedIds), ['arch-1', 'arch-ghost']);
  assert.equal(delRes.failed.length, 1);
  assert.equal(delRes.failed[0].id, 'arch-fail');
  assert.deepEqual(deletedTrajectories, ['arch-1']);
  assert.deepEqual(deletedSummaries, ['arch-ghost']);
  assert.deepEqual(progressLog, ['1/3:arch-1', '2/3:arch-ghost', '3/3:arch-fail']);
  assert.ok(dispatched.some(a => a.type === 'trajectorySummaries/rollbackDelete' && a.payload.cascadeId === 'arch-fail'));
});



test('project move records an optimistic override consumed by conversationDirectory and workspaceUri', async () => {
  const dispatched=[];
  const summaries={conv:{summary:'Chat',lastModifiedTime:{seconds:10},annotations:{lastUserViewTime:{seconds:10}},trajectoryMetadata:{projectId:'old-project',workspaces:[{workspaceFolderAbsoluteUri:'file:///workspace/demo'}]}}};
  const store={getState:()=>({trajectorySummaries:{summaries}}),dispatch:a=>dispatched.push(a)};
  const service={forkConversation(){}};
  const element={'__reactFiber$x':{tag:10,type:{},memoizedProps:{value:{store}},return:{tag:10,type:{},memoizedProps:{value:service},return:null}}};
  const context=vm.createContext({document:{querySelector:()=>element}});
  const adapter=boot(context);
  assert.equal(adapter.workspaceUri('conv'),'file:///workspace/demo');
  assert.equal(adapter.applySingleProjectMove('conv','outside-of-project'),true);
  assert.equal(adapter.kit.projectOverride('conv'),'outside-of-project');
  assert.equal(adapter.workspaceUri('conv'),'');
  const dir=adapter.conversationDirectory('conv',true);
  assert.equal(dir.byId.conv.projectId,'outside-of-project');
  assert.ok(dispatched.some(a=>a.type==='trajectorySummaries/applyOptimisticAnnotationBatch'));
  adapter.dispose();
  assert.equal(adapter.kit.projectOverride('conv'),'');
});
