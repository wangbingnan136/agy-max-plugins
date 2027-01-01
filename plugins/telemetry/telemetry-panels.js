(() => {
  const bus = globalThis.__agyModuleBus;

  // Everything the management page needs is passed in by the core as a kit; components stay
  // here so uninstalling the telemetry plugin removes the overview tab and settings too.
  function makeApi(kit) {
    const {
      R, h, t, D, hasMod, helpers, n, money, time, toTw, text, icon, useData, useDataWhen,
      resolveHealthyDashboard, resolveHealthyState, button, item, section, settingsSection, card,
      Tabs, Select, CalendarDropdown, DateRangePicker, Tip, Refresh, Spark, ModalFrame,
      readSavedUiKey, writeSavedUiKey, env
    } = kit;
    const pricing = D?.cacheObservation?.pricing;
    const findTelemetryRate = D?.findTelemetryRate ?? pricing?.findTelemetryRate ?? (() => null);
    const activeTelemetryRate = D?.activeTelemetryRate ?? pricing?.activeTelemetryRate ?? (() => null);

    // Follows Antigravity's Hide name and email switch through the core's kit.privacy; older cores never hide.
    const hide = value => env.adapter?.kit?.privacy?.mask?.(value) ?? value;
    const identityHidden = () => Boolean(env.adapter?.kit?.privacy?.hidden?.());

function formatStepDur(ms){if(!Number.isFinite(ms)||ms<0)return '';if(ms<1000)return `${(Math.max(100,Math.round(ms/100)*100)/1000).toFixed(1)}s`;if(ms<60000)return `${(ms/1000).toFixed(1)}s`;return `${Math.floor(ms/60000)}m ${Math.floor(ms%60000/1000)}s`;}
function formatClock(ms){if(!Number.isFinite(ms)||ms<0)return '';return `${Math.floor(ms/60000)}:${String(Math.floor(ms%60000/1000)).padStart(2,'0')}`;}
function ProgressRing({percent,status,warning=false}){const value=percent??0,stroke=status==='error'?'var(--error)':warning?'var(--warning)':status==='complete'?'var(--success)':'var(--primary)';return h('div',{style:{width:44,height:44,position:'relative',flexShrink:0},role:percent==null?'img':'progressbar','aria-label':t('任务进度'),'aria-valuenow':percent??undefined,'aria-valuemin':percent==null?undefined:0,'aria-valuemax':percent==null?undefined:100},h('svg',{width:44,height:44,viewBox:'0 0 44 44','aria-hidden':true},h('circle',{cx:22,cy:22,r:18,fill:'none',stroke:'var(--secondary)',strokeWidth:3}),h('circle',{cx:22,cy:22,r:18,fill:'none',stroke,strokeWidth:3,strokeLinecap:'round',strokeDasharray:113.1,strokeDashoffset:113.1*(1-value/100),transform:'rotate(-90 22 22)'})),h('div',{style:{position:'absolute',inset:0,display:'flex',alignItems:'center',justifyContent:'center',fontSize:11,fontVariantNumeric:'tabular-nums',color:warning?'var(--warning)':undefined}},percent==null?icon(status==='running'?'progress_activity':status==='error'?'error':status==='complete'?'check':'auto_awesome',19,{className:status==='running'?'animate-spin':''}):`${percent}%`));}
const readOvOpen=(id,fallback=true)=>{try{const v=globalThis.localStorage?.getItem?.(`agy-powertools:ov-open:${id}`);return v==null?fallback:v!=='0';}catch{return fallback;}};
const writeOvOpen=(id,open)=>{try{globalThis.localStorage?.setItem?.(`agy-powertools:ov-open:${id}`,open?'1':'0');}catch{}};
const renderOverviewSection=({testId,toggleTestId,title,badge,badgeTone,open,onToggle,extraProps={},bodyClass='pt-ov-body',children})=>h('section',{'data-testid':testId,className:'pt-ov-sec',...extraProps},
  h('button',{type:'button',className:'pt-ov-toggle','aria-expanded':open,'data-testid':toggleTestId,onClick:onToggle},
    h('span',{className:'pt-ov-title'},title),
    badge!=null&&badge!==''&&h('span',{className:'pt-ov-badge','data-tone':badgeTone||undefined},badge),
    icon('chevron_right',16,{className:'pt-ov-chev','aria-hidden':true})),
  open&&h('div',{className:bodyClass},...children));
function Progress(){
  useData();
  const rawData=env.currentState?env.currentState():env.state();
  const {state:data,degraded:stateDegraded}=resolveHealthyState(rawData);
  const opts=env.options?.()||{};
  const [nowMs,setNowMs]=R.useState?R.useState(()=>Date.now()):[Date.now(),()=>{}];
  const [open,setOpen]=R.useState?R.useState(()=>readOvOpen('progress',true)):[true,()=>{}];
  const p=data?.progress||{};
  const tasks=p.stale?[]:p.tasks||[];
  const done=tasks.filter(task=>task.status==='complete').length;
  const status=p.status||(tasks.length&&done===tasks.length?'complete':'idle');
  const isLive=status==='running'||status==='canceling';
  if(R.useEffect){
    R.useEffect(()=>{if(!isLive)return;const timer=setInterval(()=>setNowMs(Date.now()),1000);return()=>clearInterval(timer);},[isLive]);
  }
  if(!data||!opts.progress)return null;
  const en=opts.language==='en';
  const percent=tasks.length?Math.round(done/tasks.length*100):null;
  const liveElapsedMs=isLive&&Number.isFinite(p.startedAtMs)?Math.max(p.elapsedMs||0,nowMs-p.startedAtMs):p.elapsedMs;
  const elapsedText=formatClock(liveElapsedMs);
  const livePhaseMs=isLive&&Number.isFinite(p.phaseStartedAtMs)?Math.max(0,nowMs-p.phaseStartedAtMs):(isLive&&Number.isFinite(p.phaseElapsedMs)&&Number.isFinite(p._atMs)?Math.max(p.phaseElapsedMs,p.phaseElapsedMs+(nowMs-p._atMs)):p.phaseElapsedMs);
  const waitSec=Number.isFinite(livePhaseMs)?Math.floor(livePhaseMs/1000):0;
  const retryReason=p.retrySummary?(en?p.retrySummary.en:p.retrySummary.zh):'';
  const hasCachedProgress=Boolean(tasks.length||p.toolCount||status!=='idle');
  const stateLabel=status==='stopped'?text('已停止','Stopped'):status==='canceling'?text('正在停止','Stopping'):t(status==='running'?'进行中':status==='error'?'错误':status==='complete'?'已完成':'等待任务');
  const phaseText=status==='running'&&p.phase?(
    p.phase==='subagent'?(p.activeSubagentCount>1?text(`子智能体运行中（${p.activeSubagentCount} 个）`,`Subagents running (${p.activeSubagentCount})`):text(`子智能体运行中${p.phaseDetail?`：${p.phaseDetail}`:''}`,`Subagent running${p.phaseDetail?`: ${p.phaseDetail}`:''}`))
      :p.phase==='background'?text('等待后台任务完成','Waiting for background tasks')
      :p.phase==='waiting'?text(`等待操作确认${p.phaseDetail?`：${p.phaseDetail}`:''}`,`Waiting for approval${p.phaseDetail?`: ${p.phaseDetail}`:''}`)
      :p.phase==='retrying'?text(`正在重试${p.retryCount>0?`（第 ${p.retryCount} 次）`:''}`,`Retrying${p.retryCount>0?` (#${p.retryCount})`:''}`)
      :p.phase==='tool'?text(`正在执行：${p.phaseDetail||'工具'}`,`Running: ${p.phaseDetail||'tool'}`)
      :p.phase==='streaming'?text('正在生成回复','Generating response')
      :p.phaseDetail==='thinking'?text(`正在思考${waitSec>=3?` (${waitSec}s)`:''}`,`Thinking${waitSec>=3?` (${waitSec}s)`:''}`)
      :p.phaseDetail==='waiting-model'?text(`等待模型响应${waitSec>=3?` (${waitSec}s)`:''}`,`Waiting for model${waitSec>=3?` (${waitSec}s)`:''}`)
      :text(`思考与响应中${waitSec>=3?` (${waitSec}s)`:''}`,`Thinking${waitSec>=3?` (${waitSec}s)`:''}`)
  ):'';
  const isWarning=status==='running'&&(p.phase==='waiting'||p.phase==='retrying');
  const current=(!p.stale&&(p.current||p.title))||tasks.find(task=>task.status==='running')?.title||tasks.find(task=>task.status!=='complete')?.title;
  const headline=phaseText||current||(stateDegraded&&!hasCachedProgress?text('暂无法读取会话进度','Progress unavailable'):stateLabel);
  const subText=status==='running'&&p.phase==='retrying'&&retryReason?retryReason:'';
  const shortLive=p.phase==='waiting'?text('等待确认','Approval'):p.phase==='retrying'?text('重试中','Retrying'):p.phase==='subagent'?text('子智能体','Subagent'):p.phase==='background'?text('后台任务','Background'):stateLabel;
  const badgeTone=isWarning?'warning':isLive?'active':status==='error'?'critical':stateDegraded?'warning':undefined;
  const badge=open
    ?(tasks.length>0?`${done}/${tasks.length}`:p.toolCount>0?String(p.toolCount):(stateDegraded?text('读取受限','Degraded'):''))
    :(tasks.length>0?`${done}/${tasks.length}`:(stateDegraded&&!hasCachedProgress?text('读取受限','Degraded'):(elapsedText?`${shortLive} ${elapsedText}`:shortLive)));
  return renderOverviewSection({
    testId:'agy-progress-panel',
    toggleTestId:'agy-progress-toggle',
    title:t('任务进度'),
    badge,
    badgeTone,
    open,
    onToggle:()=>{setOpen(prev=>{const next=!prev;writeOvOpen('progress',next);return next;});},
    extraProps:{'data-conversation-id':data.conversationId,'data-degraded':stateDegraded?'true':undefined},
    children:[
      stateDegraded&&h('div',{className:'pt-muted',role:'status','data-testid':'agy-progress-degraded',style:{fontSize:11,color:'var(--warning)'}},hasCachedProgress?text('会话文件读取暂时受限，当前展示上次缓存进度','Session read degraded; showing cached progress'):text('会话文件暂时不可读，暂不将进度显示为 0','Session read degraded; stats temporarily unavailable')),
      h('div',{className:'pt-progress-header'},
        h(ProgressRing,{percent,status,warning:isWarning}),
        h('div',{className:'pt-progress-heading'},
          h('div',{className:'pt-progress-title','data-phase':phaseText?p.phase:undefined,'data-testid':phaseText?'agy-progress-phase':undefined,title:p.retryError||headline},headline),
          subText&&h('div',{className:'pt-progress-sub',title:p.retryError||subText},subText))),
      tasks.length>0&&h('div',{className:'pt-task-list'},...tasks.map((task,index)=>h('div',{key:index,className:'pt-task','data-status':task.status},icon({complete:'check_circle',running:'progress_activity',failed:'error',skipped:'remove_circle'}[task.status]||'schedule',14,{className:task.status==='running'?'animate-spin':''}),h('span',{className:'pt-task-label',title:task.title},task.title)))),
      p.recentActivity?.length>0&&h('div',{'data-testid':'agy-progress-activity',className:'pt-trail'},...p.recentActivity.map(call=>{
        const dur=call.status==='running'?text('执行中','Running'):(formatStepDur(call.durationMs)||'');
        return h('div',{key:call.id,className:'pt-trail-node','data-status':call.status,title:call.detail||call.label},
          h('span',{className:'pt-trail-dot-wrap','aria-hidden':true},h('span',{className:'pt-trail-dot'})),
          h('span',{className:'pt-trail-label'},call.label),
          dur&&h('span',{className:'pt-trail-dur'},dur));
      })),
      (p.toolCount>0||elapsedText)&&h('div',{className:'pt-row pt-muted'},
        p.toolCount>0&&h('span',null,`${t('工具调用')} ${p.toolCount}`),
        elapsedText&&h('span',{'data-testid':'agy-progress-elapsed',className:'tabular-nums',style:{marginLeft:'auto'}},text('用时 ','Elapsed ')+elapsedText))
    ]
  });
}
function OverviewQuota(){
  useData();
  const opts=env.options?.()||{};
  const groups=env.account?.()?.groups||[];
  const [open,setOpen]=R.useState?R.useState(()=>readOvOpen('quota',true)):[true,()=>{}];
  if(!opts.overviewQuota||!groups.length)return null;
  const lang=opts.language||'zh-CN',now=Date.now(),H=helpers();
  const readFrac=b=>{const raw=b?.remaining?.case==='remainingFraction'?b.remaining.value:b?.remainingFraction;return typeof raw==='number'&&Number.isFinite(raw)?Math.max(0,Math.min(1,raw)):null;};
  const readReset=b=>D?.timestampToMs?D.timestampToMs(b?.resetTime??b?.resetTimeMs):(b?.resetTime?.seconds!=null?Number(b.resetTime.seconds)*1000:null);
  const shortLabel=g=>{const m=H?.quotaGroupMeta?.(g);if(m?.compactName)return m.compactName;const name=g?.displayName||'';return /argon/i.test(name)?'Argon':/claude|gpt/i.test(name)?'Claude/GPT':/gemini/i.test(name)?'Gemini':name||'-';};
  const fmtReset=ms=>ms?(H?.formatResetCountdown?H.formatResetCountdown(ms,now,lang):new Date(ms).toLocaleString(lang,{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})):'';
  let minBucket=null;
  const rows=groups.map((group,idx)=>{
    const buckets=(group.buckets||[]).map(b=>{
      const frac=readFrac(b),resetMs=readReset(b),win=b?.window==='weekly'||/weekly/i.test(b?.bucketId||'')?'weekly':'5h';
      const pct=frac==null?null:Math.round(frac*100);
      const tone=pct==null?'ok':pct<10?'critical':pct<25?'warning':'ok';
      const item={win,pct,tone,resetMs,id:b?.bucketId||`${idx}-${win}`};
      if(pct!=null&&(!minBucket||pct<minBucket.pct))minBucket=item;
      return item;
    }).filter(b=>b.pct!=null);
    const ordered=[...buckets.filter(b=>b.win==='5h'),...buckets.filter(b=>b.win==='weekly')];
    return ordered.length?{group,idx,ordered}:null;
  }).filter(Boolean);
  if(!rows.length)return null;
  const badge=open?String(rows.length):(minBucket?`${minBucket.pct}%`:String(rows.length));
  const badgeTone=!open&&minBucket&&minBucket.tone!=='ok'?minBucket.tone:undefined;
  return renderOverviewSection({
    testId:'agy-overview-quota',
    toggleTestId:'agy-overview-quota-toggle',
    title:text('当前额度','Quota'),
    badge,
    badgeTone,
    open,
    onToggle:()=>{setOpen(prev=>{const next=!prev;writeOvOpen('quota',next);return next;});},
    bodyClass:'pt-ov-quota-body',
    children:rows.map(({group,idx,ordered})=>h('button',{
      key:group.displayName||idx,type:'button',className:'pt-ov-quota-row',
      'data-testid':`agy-overview-quota-row-${idx}`,
      onClick:()=>{env.openManagementTab?.('quota');}
    },
      h('span',{className:'pt-label',style:{fontWeight:500}},shortLabel(group)),
      h('span',{className:'pt-ov-quota-pills'},...ordered.map(b=>{
        const winLbl=b.win==='weekly'?text('周','7d'):'5h';
        const resetTip=fmtReset(b.resetMs);
        return h('span',{key:b.id,className:'pt-ov-qpill','data-tone':b.tone,title:resetTip?`${winLbl} ${b.pct}% (${resetTip})`:`${winLbl} ${b.pct}%`},
          h('span',{className:'pt-muted',style:{fontSize:10.5}},winLbl),
          h('span',null,`${b.pct}%`),
          h('span',{className:'pt-ov-qpill-bar',style:{width:`${b.pct}%`}}));
      }))))
  });
}
function Metric({label,value,detail,values,iconName}){return h('div',{className:'pt-card pt-metric'},h('div',{className:'pt-row pt-muted'},h('span',null,t(label)),icon(iconName,18)),h('div',{className:'pt-value'},value),detail&&h('div',{className:'pt-muted'},detail),h(Spark,{values}));}
function Heatmap({requests,range}){
  const [metric,setMetric]=R.useState('tokens');
  const [hoverIdx,setHoverIdx]=R.useState(-1);
  const totalCells=371;
  const fmtVal=v=>metric==='cost'?money(v):n(v);
  const cellStyle=(v,max)=>v?{background:'var(--primary)',opacity:.2+.8*Math.ceil(v/max*4)/4}:undefined;
  const pick=b=>metric==='tokens'?b.tokens:metric==='cost'?b.cost:b.requests;
  const rangeEnd=Number.isFinite(range?.end)?range.end:Date.now();
  const rangeStart=Number.isFinite(range?.start)&&range.start<rangeEnd?range.start:rangeEnd-864e5;
  const spanMs=Math.max(60000,rangeEnd-rangeStart);
  const spanDays=spanMs/864e5;
  const pad2=v=>String(v).padStart(2,'0');
  const fmtDate=d=>`${pad2(d.getMonth()+1)}/${pad2(d.getDate())}`;
  const fmtTime=d=>`${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const dayKey=d=>`${d.getFullYear()}-${pad2(d.getMonth()+1)}-${pad2(d.getDate())}`;

  const opts=env.options?.()||{};
  const useMemoSafe=R.useMemo||(fn=>fn());
  const {cells,ticks,buckets}=useMemoSafe(()=>{
    // One pass fills all three metrics per cell so the hover readout can show them together.
    const bucket=label=>({label,tokens:0,requests:0,cost:0});
    const add=(b,r)=>{b.tokens+=(r.inputTokens||0)+(r.cacheReadTokens||0)+(r.outputTokens||0);b.requests+=1;b.cost+=r.costUsd||0;};
    const buckets=[];let ticks=[];
    if(spanDays>=365){
      const days=new Map();
      for(const r of requests){
        if(!Number.isFinite(r.timestampMs))continue;
        const k=dayKey(new Date(r.timestampMs));
        if(!days.has(k))days.set(k,bucket(k));
        add(days.get(k),r);
      }
      const start=new Date(rangeEnd);start.setHours(12,0,0,0);start.setDate(start.getDate()-364-start.getDay());
      for(let i=0;i<totalCells;i++){
        const d=new Date(start);d.setDate(start.getDate()+i);
        const key=dayKey(d);
        buckets.push(days.get(key)||bucket(key));
      }
      ticks=[0,91,182,273,370].map(i=>{const d=new Date(start);d.setDate(start.getDate()+i);return fmtDate(d);});
    }else{
      const stepMs=spanMs/totalCells;
      const showTime=spanDays<=2;
      for(let i=0;i<totalCells;i++){
        const s=new Date(rangeStart+i*stepMs),e=new Date(rangeStart+(i+1)*stepMs);
        buckets.push(bucket(stepMs>=864e5?dayKey(s):showTime?`${fmtDate(s)} ${fmtTime(s)} - ${fmtTime(e)}`:`${fmtDate(s)} ${fmtTime(s)} - ${fmtDate(e)} ${fmtTime(e)}`));
      }
      for(const r of requests){
        if(!Number.isFinite(r.timestampMs))continue;
        add(buckets[Math.min(totalCells-1,Math.max(0,Math.floor((r.timestampMs-rangeStart)/stepMs)))],r);
      }
      ticks=[0,92,185,278,370].map(i=>{
        const d=new Date(rangeStart+i*stepMs);
        return showTime?fmtTime(d):fmtDate(d);
      });
    }
    const max=Math.max(1e-9,...buckets.map(pick));
    // No native title: it waits ~1s per 7px cell and resets on every move; the readout below is instant.
    const cells=buckets.map((b,i)=>{
      const tip=`${b.label}: ${fmtVal(pick(b))}`;
      return h('span',{key:i,className:'pt-heat-cell','data-i':i,'aria-label':tip,role:'img',style:cellStyle(pick(b),max)});
    });
    return {cells,ticks,buckets};
  },[requests,rangeStart,rangeEnd,metric,opts.currency,opts.tokenUnit,opts.language]);
  const hb=buckets[hoverIdx];
  return card('用量热力图',h('div',{className:'pt-heat'},
    h('div',{className:'pt-heat-grid','data-testid':'agy-usage-heatmap',
      onMouseOver:ev=>{const i=Number(ev.target?.dataset?.i);if(Number.isInteger(i))setHoverIdx(i);},
      onMouseLeave:()=>setHoverIdx(-1)},...cells),
    h('div',{className:'pt-heat-axis'},...ticks.map((lbl,i)=>h('span',{key:i},lbl))),
    h('div',{className:'pt-heat-readout','data-testid':'agy-heatmap-readout',style:hb?{color:'var(--foreground)'}:undefined},
      hb?`${hb.label} · ${n(hb.tokens)} Token · ${n(hb.requests)} ${text('次请求','requests')} · ${money(hb.cost)}`
        :text('鼠标移到格子上，查看该时段的 Token、请求数与费用','Hover a cell to see its tokens, requests and cost'))),
    h(Tabs,{value:metric,onChange:setMetric,items:[['tokens','Token'],['requests',text('请求','Requests')],['cost','费用']]}));
}
function Health({summary,range,isPendingEmpty=false,isUnavailableEmpty=false}){
  const entries=summary.models.filter(m=>m.requests).slice(0,8);
  const useMemoSafe=R.useMemo||(fn=>fn());
  const bucketMap=useMemoSafe(()=>{
    const map=new Map();
    for(const model of entries)map.set(model.id,Array.from({length:32},()=>({good:0,errors:0,total:0})));
    const span=Math.max(1,range.end-range.start);
    for(const r of summary.requests){
      const mid=D.modelIdentity(r.model).id;
      const buckets=map.get(mid);
      if(!buckets)continue;
      const index=Math.min(31,Math.max(0,Math.floor((r.timestampMs-range.start)/span*32)));
      buckets[index].total++;
      if(r.status==='success')buckets[index].good++;
      if(r.status==='error')buckets[index].errors++;
    }
    return map;
  },[summary,range.start,range.end]);
  return card(text('模型健康时间线','Model health timeline'),h('div',{className:'pt-health'},...entries.map(model=>{
    const buckets=bucketMap.get(model.id)||[];
    return h('div',{key:model.id,className:'pt-health-row'},h('span',{className:'pt-label',title:model.id},model.id),h('div',{className:'pt-health-rail'},...buckets.map((bucket,index)=>h('span',{key:index,className:'pt-health-cell',title:bucket.total?`${bucket.good}/${bucket.total} ${t('成功')}`:text('无请求','No requests'),style:bucket.total?{background:bucket.errors?'var(--error)':bucket.good?'var(--success)':'var(--secondary)',opacity:bucket.errors?1:.75}:undefined}))),h('span',null,model.success+model.errors?`${Math.round(model.success/(model.success+model.errors)*100)}%`:'-'));
  }),!entries.length&&h('div',{className:'pt-distribution-empty pt-muted'},isPendingEmpty?text('正在加载用量数据…','Loading usage telemetry…'):isUnavailableEmpty?text('统计数据暂不可用','Telemetry unavailable'):text('此时间范围内暂无请求','No requests in this time range'))),h('span',{className:'pt-muted'},summary.success+summary.errors?`${Math.round(summary.success/(summary.success+summary.errors)*100)}% ${t('成功')}`:'-'));
}
function DistributionRing({metric,total,entries,placeholder=''}){
  const cost=metric==='cost',label=cost?text('费用 (USD)','Cost (USD)'):'Token',circumference=2*Math.PI*76;let offset=0;
  return h('figure',{className:'pt-distribution-chart'},h('div',{className:'pt-donut'},
    h('svg',{viewBox:'0 0 200 200',role:'img','aria-label':cost?text('各模型已记录费用占比','Recorded cost share by model'):text('各模型 Token 占比','Token share by model'),'data-testid':cost?'agy-cost-donut':'agy-usage-donut'},
      h('circle',{cx:100,cy:100,r:76,fill:'none',stroke:'var(--secondary)',strokeWidth:22}),
      ...entries.map((model,index)=>{const value=cost?model.cost:model.tokens;if(!(value>0&&total>0))return null;const share=value/total,length=share*circumference,name=model.id==='__other__'?text('其他','Other'):model.id;
        const part=h('circle',{key:model.id,className:`pt-donut-segment pt-chart-${index}`,cx:100,cy:100,r:76,fill:'none',stroke:'var(--pt-chart)',strokeWidth:22,strokeDasharray:`${length} ${Math.max(0,circumference-length)}`,strokeDashoffset:-offset,transform:'rotate(-90 100 100)','data-model':model.id,'data-share':share},h('title',null,`${name}: ${cost?money(value):n(value)} (${(share*100).toFixed(1)}%)`));offset+=length;return part;})),
    h('div',{className:'pt-donut-total'},h('strong',{'data-testid':`agy-distribution-${metric}-total`,title:placeholder||total==null?undefined:String(total)},placeholder||(cost?money(total):n(total))),h('span',{className:'pt-muted'},label))));
}
function Distribution({summary,isPendingEmpty=false,isUnavailableEmpty=false}) {
  const entries=D.distributionModels(summary.models),empty=!summary.requests.length,unpriced=!empty&&summary.cost==null;
  const ringPlaceholder=isPendingEmpty?'…':isUnavailableEmpty?'-':'';
  return card(text('用量分布','Usage distribution'),h('div',{className:'pt-distribution','data-testid':'agy-usage-distribution'},
    h('div',{className:'pt-distribution-charts'},h(DistributionRing,{metric:'tokens',total:summary.tokens,entries,placeholder:ringPlaceholder}),h(DistributionRing,{metric:'cost',total:summary.cost,entries,placeholder:ringPlaceholder})),
    empty?h('div',{className:'pt-distribution-empty pt-muted','data-testid':'agy-distribution-empty'},isPendingEmpty?text('正在加载用量数据…','Loading usage telemetry…'):isUnavailableEmpty?text('统计数据暂不可用','Telemetry unavailable'):text('此时间范围内暂无请求','No requests in this time range')):
      h(R.Fragment,null,unpriced&&h('div',{className:'pt-distribution-empty pt-muted'},text('暂无价格数据','No pricing data')),
        h('div',{className:'pt-distribution-legend','data-testid':'agy-distribution-legend'},
          h('div',{className:'pt-distribution-legend-row pt-muted'},h('span',null,t('模型')),h('span',null,'Token'),h('span',null,t('费用'))),
          ...entries.map((model,index)=>h('div',{key:model.id,className:`pt-distribution-legend-row pt-chart-${index}`},
            h('span',{className:'pt-distribution-model'},h('span',{className:'pt-donut-dot','aria-hidden':true}),h('span',{className:'pt-label',title:model.id==='__other__'?text('其他','Other'):model.id},model.id==='__other__'?text('其他','Other'):model.id)),
            h('span',{className:'tabular-nums',title:String(model.tokens)},n(model.tokens)),h('span',{className:'tabular-nums'},money(model.cost))))))));
}
function ProjectSpend({summary,isPendingEmpty=false,isUnavailableEmpty=false}){
  const dir=env.adapter?.conversationDirectory?.()||{byId:{},parentById:{}};
  const rootOf=id=>{let cur=id;for(let i=0;i<8&&dir.parentById?.[cur];i++)cur=dir.parentById[cur];return cur;};
  const other=text('其他（侧栏里没有的会话）','Other (not in sidebar)'),rows=new Map();
  for(const r of summary.requests){
    const rec=dir.byId?.[rootOf(r.conversationId)];
    const name=rec?(rec.projectName||text('未关联项目','No project')):other;
    const tokens=(r.inputTokens||0)+(r.cacheReadTokens||0)+(r.outputTokens||0);
    const row=rows.get(name)||{name,requests:0,tokens:0,cost:0};
    row.requests++;row.tokens+=tokens;
    if(tokens>0&&typeof r.costUsd==='number'&&Number.isFinite(r.costUsd))row.cost+=r.costUsd;
    rows.set(name,row);
  }
  const list=[...rows.values()].sort((a,b)=>b.cost-a.cost||b.tokens-a.tokens),total=list.reduce((sum,r)=>sum+r.cost,0),max=Math.max(0,...list.map(r=>r.cost));
  // Four columns so the table fits the narrow side panel; the share bar sits under the project name.
  return card(text('按项目花费','Spend by project'),list.length?h('div',{className:'pt-table-wrap'},h('table',{className:'pt-table','data-testid':'agy-project-spend'},
    h('thead',null,h('tr',null,...[text('项目','Project'),'请求次数','Token','费用'].map((label,idx)=>h('th',{key:idx,className:idx===0?'':'numeric'},t(label))))),
    h('tbody',null,...list.map(row=>h('tr',{key:row.name},
      h('td',null,h('span',{className:'pt-label',title:row.name},row.name),
        h('div',{'aria-hidden':true,style:{marginTop:4,height:4,borderRadius:2,background:'var(--secondary)',overflow:'hidden',maxWidth:140}},h('div',{style:{width:`${max>0?row.cost/max*100:0}%`,height:'100%',background:'var(--primary)'}}))),
      h('td',{className:'numeric'},n(row.requests)),
      h('td',{className:'numeric'},n(row.tokens)),
      h('td',{className:'numeric'},money(row.cost),h('div',{className:'pt-muted',style:{fontSize:11}},total>0?`${Math.round(row.cost/total*100)}%`:'-')))))))
    :h('div',{className:'p-6 text-center pt-muted'},isPendingEmpty?text('正在加载用量数据…','Loading usage telemetry…'):isUnavailableEmpty?text('统计数据暂不可用','Telemetry unavailable'):text('此时间范围内暂无请求','No requests in this time range')));
}
function Status({value}){return h('span',{className:'pt-status','data-state':value},h('span',{className:'pt-status-dot','aria-hidden':true}),h('span',{className:'pt-status-label'},t(value==='success'?'成功':value==='error'?'错误':'已记录')));}
const cacheTone=(pct,anomaly)=>anomaly?'drop':pct==null?'neutral':pct>=75?'high':pct>0&&pct<40?'low':'neutral';
const overviewRangeItems=(includeCustom=true)=>[['weeklyQuota',text('本轮周限额内用量','Current weekly quota')],['today',text('今天','Today')],['24h',text('最近 24 小时','Last 24 hours')],['yesterday',text('昨天','Yesterday')],['week',text('本周','This week')],['month',text('本月','This month')],['30d',text('最近 30 天','Last 30 days')],['all',text('全部时间','All time')],...(includeCustom?[['custom',text('自定义','Custom')]]:[])];
const accountMetaMap=()=>{const map=new Map();for(const acct of env.accounts?.()?.accounts||[]){const key=String(acct?.email||'').trim().toLowerCase();if(key)map.set(key,acct);}return map;};
const formatAccountLabel=(email,metaMap,compact=false)=>{const key=String(email||'').trim().toLowerCase();if(!key)return text('未归属','Unattributed');const acct=metaMap?.get(key);if(acct?.alias)return compact?acct.alias:`${acct.alias} (${acct.email||key})`;if(compact)return key.split('@')[0]||key;return acct?.email||key;};
const collectAccountEmails=(dashboard,rows,activeEmail,rowsAreEmails=false)=>{const seen=new Set(),list=[];const add=value=>{const key=String(value||'').trim().toLowerCase();if(key&&!seen.has(key)){seen.add(key);list.push(key);}};add(activeEmail);for(const e of dashboard?.accountEmails||[])add(e);for(const r of rows||[])add(rowsAreEmails?r:r?.accountEmail);for(const acct of env.accounts?.()?.accounts||[])add(acct?.email);return list;};
const collectMergedErrors=(effectiveDash,data)=>{
  const normErrMsg=s=>String(s||'').trim().replace(/\s+/g,' ').toLowerCase();
  const dashErrs=(effectiveDash?.errors||[]).filter(e=>e?.error&&String(e.error).trim());
  const fallbackEmail=effectiveDash?.activeAccountEmail||env.capabilities?.()?.email||'';
  const stateErrs=(data?.errors||[]).filter(e=>e?.message&&String(e.message).trim()).map(e=>({...e,error:e.message,status:'error',model:data.modelName,conversationId:data.conversationId,accountEmail:fallbackEmail}));
  const matchedDash=new Set(),merged=[...dashErrs];
  for(const se of stateErrs){
    const seMsg=normErrMsg(se.error),seTs=Number(se.timestampMs)||0;
    const dupIdx=dashErrs.findIndex((de,idx)=>{
      if(matchedDash.has(idx))return false;
      if(!se.conversationId||se.conversationId!==de.conversationId)return false;
      if(se.id&&se.id===de.id)return true;
      const deTs=Number(de.timestampMs)||0;
      return seTs&&deTs&&Math.abs(seTs-deTs)<=15000&&normErrMsg(de.error)===seMsg;
    });
    if(dupIdx>=0)matchedDash.add(dupIdx);
    else merged.push(se);
  }
  return merged.sort((a,b)=>(b.timestampMs||0)-(a.timestampMs||0));
};
const makeActiveAccountMatcher=(allItems,activeEmail,knownEmails)=>{
  const hasAnyAttributed=Array.isArray(allItems)&&allItems.some(r=>Boolean(String(r?.accountEmail||'').trim()));
  return item=>{
    if(!activeEmail||!hasAnyAttributed)return true;
    const itemEmail=String(item?.accountEmail||'').trim().toLowerCase();
    if(!itemEmail)return knownEmails.length<=1;
    return itemEmail===activeEmail;
  };
};
const formatGapDuration=ms=>{
  const sec=Math.max(0,Math.round((Number(ms)||0)/1000));
  if(sec<60)return text(`${sec} 秒`,`${sec}s`);
  if(sec<3600){
    const m=Math.floor(sec/60),s=sec%60;
    return s?text(`${m} 分 ${s} 秒`,`${m}m ${s}s`):text(`${m} 分钟`,`${m}m`);
  }
  const hVal=(sec/3600).toFixed(1);
  return text(`${hVal} 小时`,`${hVal}h`);
};
const isBucketWeekly=b=>Boolean(b&&(b.window==='weekly'||/weekly/i.test(b.bucketId||'')));
const formatEstimateMix=est=>{
  const list=Array.isArray(est?.modelMix)&&est.modelMix.length?est.modelMix:(Array.isArray(est?.priorModelMix)?est.priorModelMix:[]);
  return list.filter(m=>m&&m.model&&Number.isFinite(m.pct)).map(m=>`${m.model} ${m.pct}%`).join(' / ');
};
const formatModelCaps=est=>{
  const list=Array.isArray(est?.modelCaps)?est.modelCaps:[];
  return list.filter(m=>m&&m.model&&Number.isFinite(m.estimateUsd)&&m.estimateUsd>0).map(m=>`${m.model} ≈ ${money(m.estimateUsd)}`).join(' / ');
};
const resolvePoolShortName=(group,bucketId='')=>{
  const gName=String(group?.displayName||'').trim(),bId=String(bucketId||'').trim(),combined=`${gName} ${bId}`;
  if(/carbon/i.test(bId)||(/carbon/i.test(gName)&&!/^gemini models$/i.test(gName)))return 'Carbon';
  if(/argon/i.test(bId)||(/argon/i.test(gName)&&!/^gemini models$/i.test(gName)))return 'Argon';
  if(/claude|anthropic|opus|sonnet|haiku|fable|gpt|openai|\bo[134]\b|\b3p\b/i.test(combined))return 'Claude/GPT';
  if(/gemini/i.test(combined))return 'Gemini';
  return gName||'-';
};
function summarizeWeeklyUsdEstimates(groups,estimatesList){
  const estArr=Array.isArray(estimatesList)?estimatesList:[];
  const byGroupIdx=new Map();
  let calibratedCount=0,priorCount=0,totalWeeklyPools=0;
  const calibratedPools=[],tipLines=[];
  (Array.isArray(groups)?groups:[]).forEach((group,idx)=>{
    const buckets=Array.isArray(group?.buckets)?group.buckets:[];
    const wb=buckets.find(isBucketWeekly);
    if(!wb)return;
    totalWeeklyPools++;
    const rawFrac=wb.remaining?.case==='remainingFraction'?wb.remaining.value:wb.remainingFraction;
    const fraction=typeof rawFrac==='number'&&Number.isFinite(rawFrac)?Math.max(0,Math.min(1,rawFrac)):null;
    const est=estArr.find(e=>e&&e.bucketId===wb.bucketId)||null;
    const liveFull=typeof est?.estimateUsd==='number'&&Number.isFinite(est.estimateUsd)?est.estimateUsd:null;
    const priorFull=liveFull==null&&typeof est?.priorEstimateUsd==='number'&&Number.isFinite(est.priorEstimateUsd)?est.priorEstimateUsd:null;
    const fullUsd=liveFull??priorFull;
    const isPrior=liveFull==null&&priorFull!=null;
    const remUsd=fullUsd!=null
      ?(liveFull!=null&&typeof est?.remainingUsd==='number'&&Number.isFinite(est.remainingUsd)
          ?est.remainingUsd
          :(isPrior&&typeof est?.priorRemainingUsd==='number'&&Number.isFinite(est.priorRemainingUsd)?est.priorRemainingUsd:(fraction!=null?fullUsd*fraction:null)))
      :null;
    const sampleCostUsd=typeof est?.observedCostUsd==='number'&&Number.isFinite(est.observedCostUsd)?est.observedCostUsd:null;
    const totalSpentUsd=typeof est?.totalObservedCostUsd==='number'&&Number.isFinite(est.totalObservedCostUsd)?est.totalObservedCostUsd:sampleCostUsd;
    const effDelta=typeof est?.effectiveDelta==='number'&&Number.isFinite(est.effectiveDelta)?est.effectiveDelta:(fraction!=null?1-fraction:null);
    const reservedFrac=typeof est?.reservedFraction==='number'&&est.reservedFraction>=0.001?est.reservedFraction:0;
    const safetyUsd=typeof est?.safetyCostUsd==='number'&&est.safetyCostUsd>=0.01?est.safetyCostUsd:0;
    const hadGap=Boolean(est?.hadGap);
    const reqs=Number(est?.observedRequests)||0;
    const shortName=resolvePoolShortName(group,wb.bucketId);
    const mixText=formatEstimateMix(est);
    const capsText=formatModelCaps(est);
    const info={bucket:wb,fraction,fullUsd,remUsd,sampleCostUsd,spentUsd:totalSpentUsd,effDelta,reservedFrac,safetyUsd,hadGap,isPrior,reqs,shortName,mixText,capsText};
    byGroupIdx.set(idx,info);
    if(fullUsd!=null&&remUsd!=null){
      calibratedCount++;
      if(isPrior)priorCount++;
      calibratedPools.push(info);
      const extraNotes=[
        reservedFrac>0?text(`已剔除约 ${(reservedFrac*100).toFixed(1)}% 临时预占`,`excl. ~${(reservedFrac*100).toFixed(1)}% lease`):'',
        safetyUsd>0?text(`含后台安检 ${money(safetyUsd)}`,`incl. ${money(safetyUsd)} safety scan`):''
      ].filter(Boolean).join('，');
      const srcNote=isPrior
        ?text(`（上轮参考${mixText?`：${mixText}`:''}）`,` (prior cycle ref${mixText?`: ${mixText}`:''})`)
        :sampleCostUsd>0
          ?text(`（${hadGap?'干净增量':'本轮已结算'} ${money(sampleCostUsd)}${mixText?`，${mixText}`:''}${extraNotes?`；${extraNotes}`:''}）`,` (${hadGap?'clean delta':'settled'} ${money(sampleCostUsd)}${mixText?`, ${mixText}`:''}${extraNotes?`; ${extraNotes}`:''})`)
          :'';
      tipLines.push(`${group?.displayName||shortName}: ${text(`剩余约 ${money(remUsd)} / 满额 ${money(fullUsd)}`,`~${money(remUsd)} left / ${money(fullUsd)} cap`)}${srcNote}`);
      if(capsText)tipLines.push(`  ${text(`单模型满额参考：${capsText}`,`Single-model cap ref: ${capsText}`)}`);
    }else{
      tipLines.push(`${group?.displayName||shortName}: ${fraction===1?text('本轮未消耗，满 1% 后自动推算','Untouched this week; estimates after 1% use'):text('消耗满 1%（至少 3 笔）后自动推算','Estimates after 1% use (min 3 requests)')}`);
    }
  });
  if(calibratedCount>0){
    tipLines.push(text('说明：各模型池额度彼此独立不混加；官方对 Carbon 扣额权重高于 Neon/Hydrogen，切换主力模型时满额美金会动态浮动。','Note: Quota pools are independent and never summed across families; Carbon carries a higher quota weight than Neon/Hydrogen, so full USD cap shifts with model mix.'));
  }
  return{
    byGroupIdx,
    calibratedPools,
    calibratedCount,
    priorCount,
    allPrior:calibratedCount>0&&priorCount===calibratedCount,
    totalWeeklyPools,
    allCalibrated:totalWeeklyPools>0&&calibratedCount===totalWeeklyPools,
    tipText:tipLines.join('\n')
  };
}
function OverviewQuotaBanner({jumpSeq=0}){
  const opts=env.options?.()||{},lang=opts.language||'zh-CN';
  const groups=env.account?.()?.groups||[];
  const estimatesList=env.estimates?.()||[];
  const cap=env.capabilities?.()||{};
  const [refreshing,setRefreshing]=R.useState(()=>false);
  const [refreshError,setRefreshError]=R.useState(()=>'');
  const rootRef=R.useRef?R.useRef(null):{current:null};
  const inFlightRef=R.useRef?R.useRef(false):{current:false};
  const reqSeqRef=R.useRef?R.useRef(0):{current:0};
  R.useEffect(()=>{
    if(!jumpSeq)return;
    rootRef.current?.scrollIntoView?.({behavior:'smooth',block:'start'});
  },[jumpSeq]);
  if(!groups.length&&!cap.plan&&!cap.subscription&&!cap.email)return null;
  const emailText=hide(cap.email||'');
  const nameText=hide(cap.name||'');
  const weeklyUsd=summarizeWeeklyUsdEstimates(groups,estimatesList);
  const formatQuotaRefreshError=err=>{
    const candidate=typeof err==='string'?err:(typeof err?.message==='string'?err.message:(typeof err?.error==='string'?err.error:(typeof err?.code==='string'?err.code:'')));
    const raw=candidate.replace(/\s+/g,' ').trim();
    if(/timeout|timed out|\babort(?:ed)?\b/i.test(raw))return text('刷新失败：请求超时，请检查网络或代理','Refresh failed: request timed out');
    if(/\b401\b|unauthenticated|not signed in|sign[\s-]?in|logged out|token.*expired/i.test(raw))return text('刷新失败：账号未登录或登录态已失效','Refresh failed: not signed in or session expired');
    if(/\b403\b|forbidden|blocked|cloudflare|captcha|\bwaf\b/i.test(raw))return text('刷新失败：请求被服务端拦截（403）','Refresh failed: request blocked (403)');
    if(raw)return text(`刷新失败：${raw.slice(0,120)}`,`Refresh failed: ${raw.slice(0,120)}`);
    return text('刷新额度失败，请重试','Quota refresh failed, please retry');
  };
  const doRefresh=async()=>{
    if(inFlightRef.current||refreshing||typeof env.refreshAccountQuotas!=='function')return;
    inFlightRef.current=true;
    const seq=++reqSeqRef.current;
    setRefreshing(true);
    setRefreshError('');
    try{
      await env.refreshAccountQuotas('');
    }catch(err){
      if(reqSeqRef.current===seq)setRefreshError(formatQuotaRefreshError(err));
    }finally{
      if(reqSeqRef.current===seq){
        inFlightRef.current=false;
        setRefreshing(false);
      }
    }
  };
  return h('section',{ref:rootRef,className:'pt-card','data-testid':'agy-overview-quota-hub',style:{scrollMarginTop:16}},
    h('div',{className:'pt-card-head',style:groups.length||refreshError?{borderBottom:'1px solid var(--border)'}:undefined},
      h('div',{style:{display:'flex',alignItems:'center',gap:10,flexWrap:'wrap',minWidth:0}},
        h(PlanBadge),
        nameText&&h('strong',{style:{fontSize:13.5,fontWeight:600}},nameText),
        emailText&&h('span',{className:'pt-muted',style:{fontSize:12}},emailText)),
      h('div',{className:'pt-toolbar'},
        weeklyUsd.calibratedCount>0&&h(Tip,{label:weeklyUsd.tipText},
          h('span',{'data-testid':'agy-overview-weekly-usd-total',style:{display:'inline-flex',alignItems:'center',gap:6,flexWrap:'wrap',cursor:'help'}},
            ...weeklyUsd.calibratedPools.map(p=>h('span',{key:p.shortName,className:'pt-acct-pill tabular-nums',style:{height:28,padding:'0 10px',fontSize:12}},
              text(`${p.shortName} 周剩 ${money(p.remUsd)} / 满 ${money(p.fullUsd)}${p.isPrior?'（上轮参考）':''}`,`${p.shortName} wk ${money(p.remUsd)} left / ${money(p.fullUsd)}${p.isPrior?' (prior ref)':''}`))))),
        typeof env.refreshAccountQuotas==='function'&&h(Uy,{variant:'ghost',size:'icon',type:'button',className:'h-7 w-7 rounded-full',disabled:refreshing,tooltip:text('刷新当前账号额度','Refresh current account quota'),'aria-label':text('刷新当前账号额度','Refresh current account quota'),'data-testid':'agy-overview-refresh-quota',onClick:()=>{void doRefresh();}},icon('refresh',15,{className:refreshing?'animate-spin':''})))),
    refreshError&&h('div',{role:'alert','data-testid':'agy-overview-quota-error',style:{display:'flex',alignItems:'center',justifyContent:'space-between',gap:10,padding:'10px 20px',fontSize:12.5,color:'var(--muted-foreground)',borderBottom:groups.length?'1px solid var(--border)':undefined}},
      h('span',{style:{minWidth:0,overflowWrap:'anywhere'}},refreshError),
      typeof env.refreshAccountQuotas==='function'&&h(Uy,{variant:'secondary',size:'sm',type:'button',disabled:refreshing,'data-testid':'agy-overview-quota-retry',onClick:()=>{void doRefresh();}},text(refreshing?'正在重试…':'重试',refreshing?'Retrying…':'Retry'))),
    groups.length>0&&h('div',{className:'pt-quota-hub-grid'},
      ...groups.map((group,gIdx)=>{
        const buckets=group.buckets||[];
        const pw=weeklyUsd.byGroupIdx.get(gIdx)||null;
        const effPct=pw&&pw.effDelta!=null&&pw.effDelta>0?(pw.effDelta*100).toFixed(2).replace(/\.?0+$/,''):null;
        return h('div',{key:group.displayName||gIdx,className:'pt-quota-pool'},
          h('div',{className:'pt-row'},
            h('strong',{style:{fontSize:13,fontWeight:600}},group.displayName),
            pw&&(pw.spentUsd>0
              ?h('span',{className:'pt-muted tabular-nums',style:{fontSize:11.5}},text(`本轮已用 ${money(pw.spentUsd)}`,`Used ${money(pw.spentUsd)}`))
              :pw.fraction===1&&h('span',{className:'pt-muted',style:{fontSize:11.5}},text('本轮未消耗','Untouched')))),
          h('div',{className:'pt-quota-pool-cols'},
            ...buckets.map(bucket=>{
              const isWk=isBucketWeekly(bucket);
              const rawFrac=bucket.remaining?.case==='remainingFraction'?bucket.remaining.value:bucket.remainingFraction;
              const fraction=typeof rawFrac==='number'&&Number.isFinite(rawFrac)?rawFrac:null;
              const reset=D?.timestampToMs?D.timestampToMs(bucket.resetTime??bucket.resetTimeMs):(bucket.resetTime?Number(bucket.resetTime.seconds)*1000:null);
              const estimate=estimatesList.find(e=>e&&e.bucketId===bucket.bucketId);
              const full5h=!isWk&&typeof estimate?.estimateUsd==='number'&&Number.isFinite(estimate.estimateUsd)?estimate.estimateUsd:null;
              const rem5h=full5h!=null?(typeof estimate?.remainingUsd==='number'&&Number.isFinite(estimate.remainingUsd)?estimate.remainingUsd:(fraction!=null?full5h*fraction:null)):null;
              return h('div',{key:bucket.bucketId,style:{display:'flex',flexDirection:'column',gap:5,minWidth:0}},
                h('div',{className:'pt-row'},
                  h('span',{className:'pt-muted'},t(isWk?'周限额':'5 小时限额')),
                  h('span',{className:'font-medium tabular-nums'},fraction==null?'-':`${(fraction*100).toFixed(1)}%`)),
                h('div',{className:'pt-bar'},h('div',{className:'pt-fill',style:{width:`${Math.max(0,Math.min(1,fraction||0))*100}%`,background:fraction!=null&&fraction<.1?'var(--error)':fraction!=null&&fraction<.25?'var(--warning)':undefined}})),
                h('div',{className:'pt-row pt-muted',style:{fontSize:11.5,gap:6}},
                  reset?h('span',{className:'tabular-nums'},new Date(reset).toLocaleString(lang,{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})):h('span',null,''),
                  full5h!=null&&rem5h!=null&&h(Tip,{label:(()=>{const m5=formatEstimateMix(estimate);return text(`按当前 5 小时窗口消耗推算${m5?`（样本占比：${m5}）`:''}：剩余约 ${money(rem5h)} / 满额 ${money(full5h)}`,`Est. 5h window${m5?` (${m5})`:''}: ~${money(rem5h)} left / ${money(full5h)} cap`);})()},
                    h('span',{className:'tabular-nums',style:{cursor:'help'}},text(`剩 ${money(rem5h)} / ${money(full5h)}`,`${money(rem5h)} / ${money(full5h)}`)))));
            })),
          pw&&h('div',{className:'pt-quota-pool-est','data-testid':'agy-quota-pool-weekly-usd'},
            h('span',null,text('周限额预估美金','Est. weekly USD')),
            pw.fullUsd!=null&&pw.remUsd!=null
              ?h(Tip,{label:pw.isPrior
                  ?text(`本周有效消耗尚不足 1%，当前沿用同账号同套餐上轮校准满额 ${money(pw.fullUsd)}${pw.mixText?`（上轮样本占比：${pw.mixText}）`:''}${pw.capsText?`；单模型参考：${pw.capsText}`:''}。注：官方对 Carbon 扣额权重高于 Neon/Hydrogen，切换主力模型时满额美金会动态浮动。`,`Under 1% clean usage this week; showing prior-cycle calibrated cap ${money(pw.fullUsd)}${pw.mixText?` (prior mix: ${pw.mixText})`:''}${pw.capsText?`; model ref: ${pw.capsText}`:''}. Note: Carbon carries higher quota weight than Neon/Hydrogen.`)
                  :text(`按本轮${pw.hadGap?'干净增量（已自动剔除跨端或漏记缺口）':'已结算'} ${money(pw.sampleCostUsd||0)}${effPct?` ÷ ${effPct}%`:''}（${pw.reqs} 笔本地有效请求${pw.mixText?`，样本占比：${pw.mixText}`:''}${pw.reservedFrac>0?`，已剔除约 ${(pw.reservedFrac*100).toFixed(1)}% 临时预占`:''}${pw.safetyUsd>0?`，含后台安检 ${money(pw.safetyUsd)}`:''}）推算每周 100% 满额约 ${money(pw.fullUsd)}${pw.capsText?`；单模型满额参考：${pw.capsText}`:''}。注：官方对 Carbon 扣额权重高于 Neon/Hydrogen，切换主力模型时满额美金会动态浮动。`,`Calibrated from ${pw.hadGap?'clean local delta':'settled usage'} ${money(pw.sampleCostUsd||0)} across ${pw.reqs} local requests${pw.mixText?` (${pw.mixText})`:''}${pw.reservedFrac>0?`, excl. ~${(pw.reservedFrac*100).toFixed(1)}% lease`:''}${pw.safetyUsd>0?`, incl. ${money(pw.safetyUsd)} safety scan`:''}: 100% weekly cap ~${money(pw.fullUsd)}${pw.capsText?`; model ref: ${pw.capsText}`:''}. Note: Carbon carries higher quota weight than Neon/Hydrogen.`)},
                  h('span',{style:{cursor:'help'}},
                    h('strong',{style:{color:'var(--primary)',fontWeight:600}},text(`剩余约 ${money(pw.remUsd)}`,`~${money(pw.remUsd)} left`)),
                    ` / ${text(`满额 ${money(pw.fullUsd)}${pw.isPrior?'（上轮参考）':''}`,`${money(pw.fullUsd)} cap${pw.isPrior?' (prior ref)':''}`)}`))
              :h('span',null,pw.fraction===1?text('本轮未消耗（满 1% 后推算）','Untouched (estimates after 1% use)'):text('消耗满 1% 后自动推算','Estimates after 1% use'))));
      })));
}
function ModelsAndPricingSection({activeModels,distEntries,dashboard,isDegradedEmpty,isPendingEmpty=false,isUnavailableEmpty=false,mode,onModeChange}){
  const rates=dashboard?.pricing?.rates||[];
  const findRate = modelId => activeTelemetryRate({ model: modelId }, rates);
  const modeItems=[
    ['merged',text('同屏总览','Combined')],
    ['usage',text('消耗与速度明细','Usage & speed')],
    ['pricing',text('每百万单价','Model pricing')]
  ];
  return h('div',{className:'pt-stack','data-testid':'agy-overview-models-section'},
    h('div',{className:'pt-row'},
      h(Tabs,{value:mode,onChange:onModeChange,testId:'agy-overview-models-mode',items:modeItems}),
      mode!=='pricing'&&h('span',{className:'pt-muted'},text('对照实际消耗与每百万 Token 美元单价','Compare usage and prices per million tokens in USD'))),
    mode==='pricing'
      ?h(Pricing,{dashboard})
      :card(text('模型数据','Model statistics'),activeModels.length?h('div',{className:'pt-table-wrap'},h('table',{className:'pt-table','data-testid':'agy-model-statistics'},
          h('thead',null,h('tr',null,...(mode==='merged'
            ?['模型','请求次数','Token','缓存命中','平均首字','费用',text('单价 (输入 / 缓存 / 输出)','Price (In / Cache / Out)')]
            :['模型','请求次数','Token','缓存命中','费用','平均首字','平均速度','峰值速度']
          ).map((label,idx)=>h('th',{key:label,className:idx===0?'':'numeric'},label==='平均首字'?text('平均首字','Avg TTFT'):t(label))))),
          h('tbody',null,...activeModels.map(model=>{
            const colorIdx=distEntries.findIndex(e=>e.id===model.id),chartClass=`pt-chart-${colorIdx>=0?colorIdx:5}`,mTotalIn=(model.inputTokens||0)+(model.cacheReadTokens||0),fmtTtft=model.avgTtftMs==null?'-':model.avgTtftMs<1000?`${Math.round(model.avgTtftMs)}ms`:`${(model.avgTtftMs/1000).toFixed(2)}s`;
            const activeRate=mode==='merged'?findRate(model.id):null;
            return h('tr',{key:model.id},
              h('td',null,h('span',{className:`pt-distribution-model ${chartClass}`},h('span',{className:'pt-donut-dot','aria-hidden':true}),h('span',{className:'pt-label',title:model.id},model.id))),
              h('td',{className:'numeric'},n(model.requests)),
              h('td',{className:'numeric'},n(model.tokens)),
              h('td',{className:'numeric','data-testid':'agy-model-cache-hit',title:mTotalIn>0?text(`缓存读取 ${n(model.cacheReadTokens)} / 总输入 ${n(mTotalIn)}`,`Cache read ${n(model.cacheReadTokens)} / Total input ${n(mTotalIn)}`):undefined},h('span',{className:'pt-cache-hit','data-tone':cacheTone(model.cacheHitPercent,false)},model.cacheHitPercent==null?'-':`${model.cacheHitPercent.toFixed(1)}%`)),
              ...(mode==='merged'
                ?[
                    h('td',{className:'numeric','data-testid':'agy-model-avg-ttft'},fmtTtft,model.avgTps!=null&&h('span',{className:'pt-muted'},` (${model.avgTps.toFixed(0)} tok/s)`)),
                    h('td',{className:'numeric'},money(model.cost)),
                    h('td',{className:'numeric pt-muted',style:{fontSize:12}},activeRate?.estimated && text('估算 ','Est. '),activeRate?`$${activeRate.input??'-'} / $${activeRate.cache??'-'} / $${activeRate.output??'-'}`:'-')
                  ]
                :[
                    h('td',{className:'numeric'},money(model.cost)),
                    h('td',{className:'numeric','data-testid':'agy-model-avg-ttft'},fmtTtft),
                    h('td',{className:'numeric'},model.avgTps==null?'-':`${model.avgTps.toFixed(1)} tok/s`),
                    h('td',{className:'numeric'},model.peakTps==null?'-':`${model.peakTps.toFixed(1)} tok/s`)
                  ]));
          })))):h('div',{className:'p-6 text-center pt-muted'},isPendingEmpty?text('正在加载用量数据…','Loading usage telemetry…'):isDegradedEmpty?text('统计文件暂时读取受限，暂无模型统计','Telemetry storage read degraded; model statistics unavailable'):isUnavailableEmpty?text('统计数据暂不可用','Telemetry unavailable'):text('此时间范围内暂无请求','No requests in this time range'))));
}
function Overview({dashboard,active=true,loading=false,loadError='',jumpTarget=null}){
  const {dash:effectiveDash,degraded:dashDegraded}=resolveHealthyDashboard(dashboard);
  const {state:convState}=resolveHealthyState(env.state?.());
  const opts=env.options?.()||{},lang=opts.language||'zh-CN',defaultPreset=opts.overviewRange||'weeklyQuota';
  const activeEmail=String(effectiveDash?.activeAccountEmail||env.capabilities?.()?.email||'').trim().toLowerCase();
  const allRequests=effectiveDash?.requests||[];
  const useMemoSafe=R.useMemo||(fn=>fn());
  const reqIndex=useMemoSafe(()=>{
    const rowEmailSet=new Set(),rowEmails=[];
    let hasAnyAttr=false;
    for(let i=0;i<allRequests.length;i++){
      const email=String(allRequests[i]?.accountEmail||'').trim().toLowerCase();
      if(email){
        hasAnyAttr=true;
        if(!rowEmailSet.has(email)){rowEmailSet.add(email);rowEmails.push(email);}
      }
    }
    return {rowEmails,hasAnyAttr};
  },[allRequests]);
  const accountEmails=collectAccountEmails(effectiveDash,reqIndex.rowEmails,activeEmail,true);
  const [preset,setPreset]=R.useState(()=>defaultPreset),[start,setStart]=R.useState(()=>{const d=new Date(Date.now()-864e5);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}),[end,setEnd]=R.useState(()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;});
  const [subTab,setSubTabState]=R.useState(()=>readSavedUiKey('agy-max:overview-sec',['charts','events','models'],'charts'));
  const [modelMode,setModelMode]=R.useState('merged');
  const [evStatus,setEvStatus]=R.useState('all');
  const [quotaJumpSeq,setQuotaJumpSeq]=R.useState(0);
  const detailRef=R.useRef?R.useRef(null):{current:null};
  const setSubTab=next=>{setSubTabState(next);writeSavedUiKey('agy-max:overview-sec',next);};
  R.useEffect(()=>{setPreset(defaultPreset);},[defaultPreset]);
  R.useEffect(()=>{
    if(!jumpTarget?.seq)return;
    const tgt=jumpTarget.target;
    if(tgt==='quota'){setQuotaJumpSeq(s=>s+1);return;}
    if(tgt==='requests'){setSubTab('events');setEvStatus('all');}
    else if(tgt==='errors'){setSubTab('events');setEvStatus('error');}
    else if(tgt==='pricing'){setSubTab('models');setModelMode('pricing');}
  },[jumpTarget?.seq]);
  const accountObj=env.account?.(),estimatesVal=env.estimates?.(),accountsVal=env.accounts?.(),accountFetchedAtVal=env.accountFetchedAt?.(),catalogModels=env.capabilities?.()?.models||[];
  const timeBucket=preset==='custom'?0:Math.floor(Date.now()/60000);
  const {range,summary,activeModels,distEntries,inRangeDrops,scopedErrors,failedTurnCount,retryErrCount}=useMemoSafe(()=>{
    const hasAnyAttr=reqIndex.hasAnyAttr;
    const matchAccount=item=>{
      if(!activeEmail||!hasAnyAttr)return true;
      const itemEmail=String(item?.accountEmail||'').trim().toLowerCase();
      if(!itemEmail)return accountEmails.length<=1;
      return itemEmail===activeEmail;
    };
    const scopedRequests=allRequests.filter(matchAccount);
    const now=Date.now();
    let oldestTimestamp=now;
    for(const r of scopedRequests){if(Number.isFinite(r?.timestampMs)&&r.timestampMs<oldestTimestamp)oldestTimestamp=r.timestampMs;}
    const nextRange=D.dateRange(preset,now,{start,end,oldestTimestamp,account:accountObj,estimates:estimatesVal,accounts:accountsVal,accountEmails,isolateByAccount:Boolean(activeEmail&&hasAnyAttr&&accountEmails.length>1),quotaSamples:effectiveDash?.quotaSamples,email:activeEmail,fetchedAtMs:accountFetchedAtVal});
    const nextSummary=D.summarizeRequests(scopedRequests,nextRange,catalogModels);
    const inRange=item=>Number.isFinite(item?.timestampMs)&&(typeof nextRange?.match==='function'?nextRange.match(item):item.timestampMs>=nextRange.start&&item.timestampMs<nextRange.end);
    const fullDrops=typeof D.annotateCacheDrops==='function'
      ?D.annotateCacheDrops(scopedRequests,allRequests,effectiveDash?.pricing?.rates)
      :(typeof D.annotateCacheAnomalies==='function'?D.annotateCacheAnomalies(scopedRequests):new Map());
    const rangeDrops=new Map();
    for(const r of nextSummary.requests){
      if(r?.id&&fullDrops.has(r.id))rangeDrops.set(r.id,fullDrops.get(r.id));
    }
    const rawErrs=collectMergedErrors(effectiveDash,convState).filter(e=>matchAccount(e)&&inRange(e));
    const reqIds=new Set(nextSummary.requests.map(r=>r.id).filter(Boolean));
    const extraTurnErrs=rawErrs.filter(e=>!String(e.id||'').includes(':retry:')&&(!e.id||!reqIds.has(e.id)));
    const retries=rawErrs.filter(e=>String(e.id||'').includes(':retry:')).length;
    return {
      range:nextRange,
      summary:nextSummary,
      activeModels:nextSummary.models.filter(m=>m.requests>0),
      distEntries:D.distributionModels(nextSummary.models),
      inRangeDrops:rangeDrops,
      scopedErrors:rawErrs,
      failedTurnCount:(nextSummary.errors||0)+extraTurnErrs.length,
      retryErrCount:retries
    };
  },[effectiveDash,convState,preset,start,end,activeEmail,accountObj,estimatesVal,accountsVal,accountFetchedAtVal,catalogModels,timeBucket]);
  const totalIn=(summary.inputTokens||0)+(summary.cacheReadTokens||0),avgCost=summary.priced>0&&summary.cost!=null?summary.cost/summary.priced:null;
  const weeklyUsd=summarizeWeeklyUsdEstimates(accountObj?.groups||[],estimatesVal||[]);
  const isDegradedEmpty=Boolean(dashDegraded)&&allRequests.length===0;
  const isPendingEmpty=!effectiveDash&&!dashDegraded&&(loading||!loadError);
  const isUnavailableEmpty=isDegradedEmpty||isPendingEmpty||(!effectiveDash&&Boolean(loadError));
  const loadingHint=isPendingEmpty?h('span',{'data-testid':'agy-overview-loading-hint'},text('正在加载用量数据…','Loading usage telemetry…')):undefined;
  const fmtCycleFull=ms=>new Date(ms).toLocaleString(lang,{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
  const fmtCycleShort=ms=>new Date(ms).toLocaleString(lang,{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
  const activePools=range.activePools||[];
  const singleReset=activePools.length<=1||activePools.every(p=>Math.abs(p.resetTimeMs-activePools[0].resetTimeMs)<60000);
  const weeklyLabel=range.status==='active'
    ?(singleReset
      ?text(`${fmtCycleFull(range.start)} - 现在（${fmtCycleShort(range.resetTimeMs)} 重置）`,`${fmtCycleFull(range.start)} - Now (resets ${fmtCycleShort(range.resetTimeMs)})`)
      :text(`${fmtCycleFull(range.start)} - 现在（${activePools.map(p=>`${p.label} ${fmtCycleShort(p.resetTimeMs)}`).join(' / ')} 重置）`,`${fmtCycleFull(range.start)} - Now (resets ${activePools.map(p=>`${p.label} ${fmtCycleShort(p.resetTimeMs)}`).join(' / ')})`))
    :range.status==='unstarted'
      ?text('本轮周限额尚未开始消耗（剩余 100%）','Current weekly quota untouched (100% remaining)')
      :!env.account?.()
        ?text('最近 7 天（正在同步周限额重置时间…）','Last 7 days (syncing weekly reset time…)')
        :text('最近 7 天（暂未读取到周限额周期）','Last 7 days (weekly quota window unavailable)');
  const weeklyTitle=range.status==='active'&&activePools.length>0?activePools.map(p=>`${p.label}: ${fmtCycleFull(p.startMs)} - ${fmtCycleFull(p.resetTimeMs)}`).join('\n'):undefined;
  const scrollDetail=()=>setTimeout?.(()=>detailRef.current?.scrollIntoView?.({behavior:'smooth',block:'start'}),20);
  const triggerDrill=(targetSec,statusFilter)=>{
    setSubTab(targetSec);
    if(targetSec==='events'&&statusFilter)setEvStatus(statusFilter);
    else if(targetSec==='models'&&statusFilter)setModelMode(statusFilter);
    scrollDetail();
  };
  const anomalyCount=inRangeDrops.size;
  let dropExtraCostUsd=0;
  for(const drop of inRangeDrops.values()){if(Number.isFinite(drop?.extraCostUsd)&&drop.extraCostUsd>0)dropExtraCostUsd+=drop.extraCostUsd;}
  const totalEventErrBadge=Math.max(failedTurnCount,scopedErrors.length);
  const subTabItems=[
    ['charts',text('趋势与分布','Trends & distribution')],
    ['events',h('span',{style:{display:'inline-flex',alignItems:'center'}},
      text('请求与错误流水','Requests & errors'),
      totalEventErrBadge>0&&h('span',{className:'pt-err-inline-pill'},`${totalEventErrBadge} ${text('错','err')}`))],
    ['models',text('模型统计与单价','Models & pricing')]
  ];
  // live-burn publishes its Overview metric renderer on the window bus; the core no longer knows it.
  const liveOverview = globalThis.__agyModuleBus?.getService?.('live-overview');
  const liveMetricsNode = hasMod('live-burn') && opts.liveBurnEnabled !== false && typeof liveOverview?.render === 'function'
    ? liveOverview.render({
        R, h, t, text, icon, n, money, Tip, Spark, Metric, cacheTone,
        baseSummary: summary, range, preset, activeEmail, accountEmails,
        hasAnyAttr: reqIndex.hasAnyAttr, accountFetchedAt: accountFetchedAtVal, accounts: accountsVal,
        isPendingEmpty, isUnavailableEmpty, loadingHint, weeklyUsd,
        anomalyCount, failedTurnCount, retryErrCount, totalEventErrBadge, triggerDrill, active
      })
    : null;
  return h('div',{className:'pt-stack'},
    dashDegraded&&h('div',{className:'pt-acct-warn-box',role:'status','data-testid':'agy-dashboard-degraded'},
      icon('warning',15,{style:{flexShrink:0,marginTop:2,color:'var(--warning)'}}),
      h('span',null,isDegradedEmpty
        ?text('统计文件暂时读取受限，暂不将统计结果显示为 0','Telemetry storage read degraded; stats are temporarily unavailable instead of showing zero')
        :text('统计文件暂时读取受限，当前展示上次缓存的统计数据','Telemetry storage read degraded; showing last cached statistics'))),
    h(OverviewQuotaBanner,{jumpSeq:quotaJumpSeq}),
    h('div',{className:'pt-toolbar'},
      h(Select,{value:preset,onChange:setPreset,label:text('时间范围','Time range'),testId:'agy-range',items:overviewRangeItems(true)}),
      activeEmail&&h('span',{className:'pt-acct-pill','data-testid':'agy-overview-current-account',style:{height:30,padding:'0 11px',fontSize:12.5}},hide(activeEmail)),
      preset==='custom'&&h(DateRangePicker,{start,end,onChange:(a,b)=>{setStart(a);setEnd(b);}}),
      preset!=='custom'&&h('span',{className:'pt-muted','data-testid':'agy-range-summary',title:preset==='weeklyQuota'?weeklyTitle:undefined},preset==='weeklyQuota'?weeklyLabel:preset==='all'?text('全部时间','All time'):preset==='today'?`${new Date(range.start).toLocaleDateString(lang)} 00:00 - ${text('现在','Now')}`:`${new Date(range.start).toLocaleDateString(lang)} - ${new Date(range.end).toLocaleDateString(lang)}`)),
    liveMetricsNode||h('div',{className:'pt-metrics'},
      h(Metric,{label:'请求次数',value:isPendingEmpty?'…':isUnavailableEmpty?'-':n(summary.requests.length),detail:isUnavailableEmpty?loadingHint:h('span',{className:'inline-flex items-center gap-3 flex-wrap'},
        h('span',{className:'pt-status','data-state':'success'},h('span',{className:'pt-status-dot','aria-hidden':true}),`${summary.success} ${t('成功')}`),
        totalEventErrBadge>0
          ?h('button',{type:'button',className:'pt-drill-btn pt-status','data-state':'error','data-testid':'agy-overview-drill-errors',onClick:()=>triggerDrill('events','error'),title:text('点击查看当前时间范围内的错误与重试详情','Click to inspect errors in this time range')},
              h('span',{className:'pt-status-dot','aria-hidden':true}),
              failedTurnCount>0
                ?`${failedTurnCount} ${t('错误')}${retryErrCount>0?` (+${retryErrCount} ${text('重试','retry')})`:''} ▾`
                :`0 ${t('错误')} (${retryErrCount} ${text('次重试','retries')}) ▾`)
          :h('span',{className:'pt-status','data-state':'error'},h('span',{className:'pt-status-dot','aria-hidden':true}),`0 ${t('错误')}`)),values:summary.points.map(p=>p.requests),iconName:'swap_horiz'}),
      h(Metric,{label:'累计 Token',value:isPendingEmpty?'…':isUnavailableEmpty?'-':n(summary.tokens),detail:isUnavailableEmpty?loadingHint:h('div',{style:{display:'flex',flexDirection:'column',gap:2}},
        h('span',null,`${n(totalIn)} ${t('输入')} / ${n(summary.outputTokens)} ${t('输出')}`),
        summary.cacheHitPercent!=null&&h('span',{style:{display:'inline-flex',alignItems:'center',gap:6,flexWrap:'wrap'},title:text(`缓存读取 ${n(summary.cacheReadTokens)} / 总输入 ${n(totalIn)}`,`Cache read ${n(summary.cacheReadTokens)} / Total input ${n(totalIn)}`)},
          h('span',null,text('缓存命中 ','Cache hit '),h('span',{className:'pt-cache-hit','data-tone':cacheTone(summary.cacheHitPercent,false),'data-testid':'agy-overview-cache-hit'},`${summary.cacheHitPercent.toFixed(1)}%`),` (${n(summary.cacheReadTokens)})`),
          anomalyCount>0&&h('button',{type:'button',className:'pt-drill-btn','data-testid':'agy-overview-drill-cache-drop',style:{color:'var(--warning)',fontWeight:500},title:dropExtraCostUsd>0?text(`点击查看掉缓存明细（预计多花约 ${money(dropExtraCostUsd)}）`,`Click to inspect cache drops (est. +${money(dropExtraCostUsd)} extra)`):undefined,onClick:()=>triggerDrill('events','cache-drop')},text(`${anomalyCount} 笔掉缓存${dropExtraCostUsd>0?` (+${money(dropExtraCostUsd)})`:''} ▾`,`${anomalyCount} drops${dropExtraCostUsd>0?` (+${money(dropExtraCostUsd)})`:''} ▾`)))),values:summary.points.map(p=>p.tokens),iconName:'token'}),
      h(Metric,{label:'费用',value:isPendingEmpty?'…':isUnavailableEmpty?'-':money(summary.cost),detail:isUnavailableEmpty?loadingHint:h('div',{style:{display:'flex',flexDirection:'column',gap:2}},
        h('span',{style:{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,flexWrap:'wrap'}},
          h('span',null,avgCost!=null?text(`单次均价 ${money(avgCost)}`,`Avg ${money(avgCost)} / req`):''),
          h('button',{type:'button',className:'pt-drill-btn','data-testid':'agy-overview-drill-pricing',style:{color:'var(--primary)',fontWeight:500},onClick:()=>triggerDrill('models','pricing')},text('单价标准 ▾','Pricing ▾'))),
        weeklyUsd.calibratedCount>0&&h(Tip,{label:weeklyUsd.tipText},
          h('span',{className:'tabular-nums','data-testid':'agy-overview-kpi-weekly-usd',style:{display:'flex',flexDirection:'column',gap:2,cursor:'help'}},
            ...weeklyUsd.calibratedPools.map(p=>h('span',{key:p.shortName},
              text(`${p.shortName} 周剩 ${money(p.remUsd)} / 满 ${money(p.fullUsd)}${p.isPrior?'（上轮参考）':''}`,`${p.shortName} wk ${money(p.remUsd)} / ${money(p.fullUsd)}${p.isPrior?' (prior ref)':''}`)))))),values:summary.points.map(p=>p.cost),iconName:'payments'})),
    h('div',{ref:detailRef,className:'pt-subbar'},
      h(Tabs,{value:subTab,onChange:setSubTab,testId:'agy-overview-subtabs',items:subTabItems})),
    subTab==='events'
      ?h(EventTable,{key:'unified-events',dashboard,loading:isPendingEmpty,unified:true,controlledStatus:evStatus,onStatusChange:setEvStatus,scopedRequests:summary.requests,scopedErrors,scopedAnomalies:inRangeDrops})
      :subTab==='models'
        ?h(ModelsAndPricingSection,{activeModels,distEntries,dashboard,isDegradedEmpty,isPendingEmpty,isUnavailableEmpty,mode:modelMode,onModeChange:setModelMode})
        :h(R.Fragment,null,
            h(Heatmap,{requests:summary.requests,range}),
            h(Health,{summary,range,isPendingEmpty,isUnavailableEmpty}),
            h(Distribution,{summary,isPendingEmpty,isUnavailableEmpty}),
            h(ProjectSpend,{summary,isPendingEmpty,isUnavailableEmpty})));
}
function ErrorKindHint({error}){const kind=error?D.classifyRetryReason?.(error):null;return kind?h('div',{className:'pt-muted','data-testid':'agy-error-kind',style:{fontSize:12,marginTop:4}},`${text(kind.zh,kind.en)}：${text(kind.tipZh,kind.tipEn)}`):null;}
function EventTable({dashboard,loading=false,errors=false,unified=false,controlledStatus=null,onStatusChange=null,scopedRequests=null,scopedErrors=null,scopedAnomalies=null}) {
  const [query,setQuery]=R.useState(''),[model,setModel]=R.useState('all'),[scope,setScope]=R.useState('all'),[localStatus,setLocalStatus]=R.useState('all'),[limit,setLimit]=R.useState(50),[copied,setCopied]=R.useState(''),[copyError,setCopyError]=R.useState(''),[expandedRowId,setExpandedRowId]=R.useState('');
  const status=controlledStatus||localStatus;
  const setStatus=onStatusChange||setLocalStatus;
  const {dash:effectiveDash,degraded:dashDegraded}=resolveHealthyDashboard(dashboard);
  const {state:data,degraded:stateDegraded}=resolveHealthyState(env.state());
  const isDegraded=dashDegraded||((errors||unified)&&stateDegraded);
  const activeEmail=String(effectiveDash?.activeAccountEmail||env.capabilities?.()?.email||'').trim().toLowerCase();
  const allDashReqs=effectiveDash?.requests||[];
  const knownEmails=collectAccountEmails(effectiveDash,allDashReqs,activeEmail);
  const matchActive=makeActiveAccountMatcher(allDashReqs,activeEmail,knownEmails);
  const baseRequests=Array.isArray(scopedRequests)?scopedRequests:allDashReqs.filter(matchActive);
  const mergedErrors=Array.isArray(scopedErrors)?scopedErrors:((errors||unified)?collectMergedErrors(effectiveDash,data).filter(matchActive):[]);
  const errorUniverse=(()=>{
    const reqErrs=baseRequests.filter(r=>r.status==='error');
    const reqIds=new Set(reqErrs.map(r=>r.id).filter(Boolean));
    const extras=mergedErrors.filter(e=>!e.id||!reqIds.has(e.id));
    return [...reqErrs,...extras].sort((a,b)=>(b.timestampMs||0)-(a.timestampMs||0));
  })();
  const raw=errors?mergedErrors:(unified&&status==='error'?errorUniverse:baseRequests);
  const models=[...new Set([...baseRequests,...mergedErrors].map(r=>r.model).filter(Boolean))];
  const anomalies=scopedAnomalies||(!errors?(typeof D.annotateCacheDrops==='function'?D.annotateCacheDrops(baseRequests,allDashReqs,effectiveDash?.pricing?.rates):(typeof D.annotateCacheAnomalies==='function'?D.annotateCacheAnomalies(baseRequests):new Map())):new Map());
  const rows=raw.filter(r=>{
    const statusOk=errors||status==='all'||(status==='cache-drop'?anomalies.has(r.id):(status==='error'?(r.status==='error'||Boolean(r.error)):r.status===status));
    return statusOk&&(model==='all'||r.model===model)&&(scope==='all'||r.conversationId===data?.conversationId)&&`${r.model||''} ${r.responseModel||''} ${r.id||''} ${r.error||''}`.toLowerCase().includes(query.toLowerCase());
  });
  const columns=errors?['时间','模型','错误','']:['时间','模型','结果','速度 / 延迟',text('新输入','New input'),'缓存读取',text('缓存命中率','Cache hit rate'),'输出','费用'];
  const copy=async r=>{try{await navigator.clipboard.writeText(r.error);setCopied(r.id);setCopyError('');}catch{setCopyError(text('复制失败，请重试','Copy failed. Try again.'));}};
  const dropBadgeLabel=a=>{
    if(!a)return '';
    const c=a.cause||a.kind;
    if(c==='ttl_expired')return text('闲置超时','Idle expired');
    if(c==='model_switch')return text('切换模型','Model switch');
    if(c==='compacted')return text('压缩重建','Compacted');
    if(c==='account_switch')return text('切换账号','Account switch');
    if(c==='missed')return text('连续未命中','Repeated miss');
    if(c==='cleared')return text('缓存清空','Cache wiped');
    return text('前缀变动','Prefix drop');
  };
  const anomalyTip=a=>{
    if(!a)return undefined;
    const c=a.cause||a.kind;
    const gapStr=formatGapDuration(a.gapMs);
    const extraSuffix=c!=='compacted'&&Number(a.missedTokens)>0
      ?(Number.isFinite(a.extraCostUsd)&&a.extraCostUsd>0
        ?text(`（约 ${n(a.missedTokens)} token 未命中，预计多花 ${money(a.extraCostUsd)}）`,` (~${n(a.missedTokens)} missed tokens, est. +${money(a.extraCostUsd)})`)
        :text(`（约 ${n(a.missedTokens)} token 未命中）`,` (~${n(a.missedTokens)} missed tokens)`))
      :'';
    if(c==='ttl_expired'){
      const winStr=a.effWindowMs?formatGapDuration(a.effWindowMs):text('数分钟','a few min');
      return text(`闲置超时自然冷却：距上一轮同会话请求间隔 ${gapStr}（超过该模型约 ${winStr} 缓存存活窗口），命中率由 ${a.prevHit.toFixed(1)}% (${n(a.prevCache)}) 降至 ${a.curHit.toFixed(1)}% (${n(a.curCache)})。`,`Expired after idle gap: ${gapStr} since previous turn (exceeds ~${winStr} model cache window), hit rate fell from ${a.prevHit.toFixed(1)}% (${n(a.prevCache)}) to ${a.curHit.toFixed(1)}% (${n(a.curCache)}).`)+extraSuffix;
    }
    if(c==='model_switch'){
      return text(`切换模型导致重置：同一会话由 ${a.prevModel||'?'} 切换为 ${a.curModel||'?'}（间隔 ${gapStr}），云端前缀缓存不跨模型复用，命中率由 ${a.prevHit.toFixed(1)}% 降至 ${a.curHit.toFixed(1)}%。`,`Reset by model switch: changed from ${a.prevModel||'?'} to ${a.curModel||'?'} (${gapStr} gap); cloud prefix cache does not carry across models (${a.prevHit.toFixed(1)}% -> ${a.curHit.toFixed(1)}%).`)+extraSuffix;
    }
    if(c==='compacted'){
      return text(`压缩或回退后重建：上下文浓缩或消息撤回改写了历史前缀（总输入由 ${n(a.prevTotalIn)} 变为 ${n(a.curTotalIn)}），本轮重新预热缓存。`,`Rebuilding after compaction or rewind: prompt history changed (${n(a.prevTotalIn)} -> ${n(a.curTotalIn)}), warming fresh cache.`);
    }
    if(c==='account_switch'){
      return text('切换账号导致重置：会话中途更换了登录账号，云端前缀缓存不跨账号共享。','Reset by account switch: cloud prefix cache is not shared across accounts.')+extraSuffix;
    }
    if(c==='missed'){
      return text(`短间隔连续未命中：距上一轮请求（总输入 ${n(a.prevTotalIn)}）仅 ${gapStr}，缓存读取仍为 0，疑似顶部提示词持续变动或节点未建缓存。`,`Repeated cache miss ${gapStr} after previous turn (${n(a.prevTotalIn)} input): 0 cache read.`)+extraSuffix;
    }
    if(a.detail==='post_fold_merge'){
      return text(`折叠后合并同角色导致前缀改写：距上一轮仅 ${gapStr}，折叠区间后强行拼接相邻同角色消息改变了前导字节，导致命中率由 ${a.prevHit.toFixed(1)}% 降至 ${a.curHit.toFixed(1)}%。`,`Prefix rewritten by post-fold same-role merge ${gapStr} after previous turn: coalescing newly adjacent messages altered leading prefix bytes (${a.prevHit.toFixed(1)}% -> ${a.curHit.toFixed(1)}%).`)+extraSuffix;
    }
    return text(`同模型短间隔掉缓存：距上一轮仅 ${gapStr}，命中率由 ${a.prevHit.toFixed(1)}% (${n(a.prevCache)}) 降至 ${a.curHit.toFixed(1)}% (${n(a.curCache)})，疑似头部提示词/工具定义变动、侧路辅助请求或工具续写重建前缀，或云端负载均衡切节点。`,`Unexpected cache drop ${gapStr} after previous same-model turn: ${a.prevHit.toFixed(1)}% (${n(a.prevCache)}) -> ${a.curHit.toFixed(1)}% (${n(a.curCache)}), likely prompt/tool mutation, side-request/tool-turn prefix rebuild, or server reroute.`)+extraSuffix;
  };
  return h('div',{className:'pt-stack'},
    isDegraded&&h('div',{className:'pt-acct-warn-box',role:'status','data-testid':'agy-degraded-banner'},
      icon('warning',15,{style:{flexShrink:0,marginTop:2,color:'var(--warning)'}}),
      h('span',null,raw.length>0
        ?text('统计文件暂时读取受限，当前展示上次缓存记录','Telemetry storage read degraded; showing last cached records')
        :text('统计文件暂时读取受限，记录暂不可用','Telemetry storage read degraded; records temporarily unavailable'))),
    h('div',{className:'pt-toolbar'},
      unified&&h(Tabs,{value:status,onChange:setStatus,testId:'agy-events-quick-tabs',items:[
        ['all',`${text('全部','All')} (${baseRequests.length})`],
        ['error',`${text('错误','Errors')} (${errorUniverse.length})`],
        ['cache-drop',`${text('缓存异常','Cache drops')} (${anomalies.size})`]
      ]}),
      h('div',{className:'pt-search'},icon('search'),h('input',{type:'search',value:query,'aria-label':t('搜索事件'),placeholder:t('搜索事件'),onChange:e=>setQuery(e.target.value)})),
      h(Select,{value:model,onChange:setModel,label:'模型',testId:'agy-model-filter',items:[['all','全部模型'],...models.map(m=>[m,m])]}),
      h(Select,{value:scope,onChange:setScope,label:text('会话','Conversation'),testId:'agy-scope-filter',items:[['all','全部会话'],['current','当前会话']]}),
      !errors&&!unified&&h(Select,{value:status,onChange:setStatus,label:'结果',testId:'agy-result-filter',items:[['all','全部结果'],['success','成功'],['error','错误'],['recorded','已记录'],['cache-drop',text('缓存异常','Cache anomaly')]]})),
    copyError&&h('div',{role:'alert'},copyError),
    h('div',{className:'pt-card pt-table-wrap',style:errors?undefined:{container:'agy-requests / inline-size'}},
      !errors&&h('style',null,`
        .pt-table.pt-requests{min-width:690px}
        .pt-requests th,.pt-requests td{overflow:hidden;text-overflow:ellipsis}
        .pt-requests .pt-status{max-width:100%;overflow:hidden}
        .pt-requests .pt-status-label{min-width:0;overflow:hidden;text-overflow:ellipsis}
        @container agy-requests (max-width:1000px){
          .pt-requests th,.pt-requests td{padding-inline:7px}
          .pt-requests th{white-space:normal}
          .pt-requests col:nth-child(1){width:142px!important}
          .pt-requests col:nth-child(3){width:84px!important}
          .pt-requests col:nth-child(4){width:94px!important}
          .pt-requests col:nth-child(5),.pt-requests col:nth-child(8){width:72px!important}
          .pt-requests col:nth-child(6),.pt-requests col:nth-child(7){width:80px!important}
          .pt-requests col:nth-child(9){width:74px!important}
        }
        @container agy-requests (max-width:840px){
          .pt-requests th,.pt-requests td{padding-inline:5px}
          .pt-requests .pt-date{white-space:normal}
          .pt-requests col:nth-child(1){width:84px!important}
          .pt-requests col:nth-child(5),.pt-requests col:nth-child(6){width:70px!important}
          .pt-requests col:nth-child(8){width:62px!important}
        }
      `),
      h('table',{key:errors?'errors':'requests',className:`pt-table ${errors?'pt-errors':'pt-requests'}`,'data-testid':errors?'agy-errors-table':'agy-requests-table'},
        // Widen colgroup widths for non-CJK locales (agy-powertools #940, MIT).
        h('colgroup',null,...(errors?[164,190,null,48]:[164,null,112,124,84,92,112,84,82]).map((width,index)=>h('col',{key:index,style:width?{width}:undefined}))),
        h('thead',null,h('tr',null,...columns.map((label,index)=>h('th',{key:index,className:!errors&&index>=3?'numeric':''},t(label))))),
        h('tbody',null,...rows.slice(0,limit).flatMap((r,index)=>{
          const anomaly=!errors?anomalies.get(r.id):null;
          const hitTone=cacheTone(r.cacheHitPercent,Boolean(anomaly));
          const hasInlineErr=unified&&Boolean(r.error);
          const canExpand=unified&&(hasInlineErr||Boolean(anomaly));
          const showErrDetail=hasInlineErr&&(status==='error'||expandedRowId===r.id);
          const showDiagDetail=unified&&Boolean(anomaly)&&(status==='cache-drop'||expandedRowId===r.id);
          const modelLabel=r.model||t('未知模型');
          const responseModel=typeof r.responseModel==='string'?r.responseModel.trim():'';
          const modelTitle=responseModel?`${modelLabel}\n${responseModel}`:modelLabel;
          const mainRow=h('tr',{
            key:`${errors?'err':'req'}:${r.id}:${index}`,
            className:anomaly?'pt-cache-drop-row':undefined,
            'data-cache-anomaly':anomaly?(anomaly.cause||anomaly.kind):undefined,
            style:canExpand&&status==='all'?{cursor:'pointer'}:undefined,
            onClick:canExpand&&status==='all'?()=>setExpandedRowId(cur=>cur===r.id?'':r.id):undefined
          },
            h('td',{className:'pt-muted pt-date'},time(r.timestampMs)),
            h('td',{title:modelTitle},
              h('div',{style:{display:'flex',alignItems:'center',flexWrap:'wrap',gap:4}},
                h('span',{className:'pt-error-text'},modelLabel),
                r.kind==='compaction'&&h('span',{className:'pt-compaction-tag','data-testid':'agy-request-compaction-badge',style:{marginLeft:0},title:text('上下文压缩：这次模型调用生成摘要，计入用量与费用，不计入解码速度','Context compaction: this model call writes the summary. It counts toward usage and cost, not decode speed')},text('压缩','Compact'))),
              responseModel&&h('div',{className:'pt-muted pt-label','data-testid':'agy-request-response-model',title:responseModel,style:{fontSize:11,lineHeight:'15px',marginTop:2,fontFamily:'var(--font-mono,ui-monospace,monospace)'}},responseModel)),
            errors?h(R.Fragment,null,h('td',null,h('span',{className:'pt-error-text',title:r.error},r.error),h(ErrorKindHint,{error:r.error})),h('td',null,h(Uy,{variant:'ghost',size:'icon',tooltip:t(copied===r.id?'已复制':'复制'),'aria-label':text('复制错误','Copy error'),'data-testid':'agy-copy-error',onClick:()=>{void copy(r);}},icon(copied===r.id?'check':'content_copy',15)))):
            h(R.Fragment,null,
              h('td',null,h(Status,{value:r.status})),
              h('td',{className:'numeric',title:r.ttftMs!=null&&r.streamingMs!=null?text(`生成速度 ${r.tps??'-'} tok/s | 首字 ${(r.ttftMs/1000).toFixed(2)}s | 流式 ${(r.streamingMs/1000).toFixed(2)}s | 总耗时 ${((r.durationMs||0)/1000).toFixed(2)}s${r.e2eTps!=null?` | 端到端 ${r.e2eTps} tok/s`:''}`,`Decode ${r.tps??'-'} tok/s | TTFT ${(r.ttftMs/1000).toFixed(2)}s | Stream ${(r.streamingMs/1000).toFixed(2)}s | Total ${((r.durationMs||0)/1000).toFixed(2)}s${r.e2eTps!=null?` | E2E ${r.e2eTps} tok/s`:''}`):undefined},r.tps==null?'-':`${r.tps} tok/s`,h('div',{className:'pt-muted'},r.ttftMs==null?'-':`${(r.ttftMs/1000).toFixed(1)}s`)),
              h('td',{className:'numeric'},n(r.inputTokens)),
              h('td',{className:'numeric'},n(r.cacheReadTokens)),
              h('td',{className:'numeric','data-testid':'agy-request-cache-hit',title:anomalyTip(anomaly)},
                h('span',{className:'pt-cache-hit','data-tone':hitTone},r.cacheHitPercent==null?'-':`${r.cacheHitPercent.toFixed(1)}%`),
                anomaly&&h('div',null,h('span',{className:'pt-cache-drop-tag','data-testid':'agy-cache-drop-badge'},dropBadgeLabel(anomaly)))),
              h('td',{className:'numeric'},n(r.outputTokens)),
              h('td',{className:'numeric',title:money(r.costUsd)},h('span',{className:'pt-cost-val','data-high':r.costUsd!=null&&r.costUsd>=1?'true':undefined},money(r.costUsd)))));
          if(!unified)return [mainRow];
          const extras=[];
          if(showDiagDetail){
            extras.push(h('tr',{key:`diag:${r.id}:${index}`,className:'pt-cache-drop-row pt-event-diag-row'},
              h('td',{colSpan:9,style:{color:'var(--pt-error-text)'}},`↳ ${anomalyTip(anomaly)}`)));
          }
          if(showErrDetail){
            extras.push(h('tr',{key:`errdetail:${r.id}:${index}`,className:'pt-event-diag-row'},
              h('td',{colSpan:9},
                h('div',{className:'pt-event-err-box'},
                  h('code',{className:'pt-event-err-code'},r.error),
                  h(ErrorKindHint,{error:r.error}),
                  h(Uy,{variant:'secondary',size:'sm',type:'button','data-testid':'agy-copy-error',onClick:e=>{e?.stopPropagation?.();void copy(r);}},copied===r.id?t('已复制'):text('复制报错','Copy error'))))));
          }
          return [mainRow,...extras];
        }))),
      !rows.length&&h('div',{className:'p-6 text-center pt-muted'},loading&&!effectiveDash?text('正在加载用量数据…','Loading usage telemetry…'):t((errors||status==='error')?'暂无错误记录':'暂无请求记录'))),
    h('div',{className:'pt-row pt-muted'},`${Math.min(limit,rows.length)} / ${rows.length}`,rows.length>limit&&button('显示更多',()=>setLimit(limit+100))));
}
function PlanBadge({tier}){const cap=env.capabilities()||{},plan=tier?D.subscriptionIdentity(tier):(cap.subscription||D.subscriptionIdentity(cap.tier||{id:cap.planId,name:cap.plan}));return h('span',{className:'pt-plan-badge','data-plan':plan.style,'data-testid':'agy-subscription-badge',title:plan.family==='ultra'&&!plan.multiplier?text('客户端未提供 Ultra 倍率','The client does not report the Ultra multiplier'):undefined},h('span',{className:'pt-plan-symbol'},icon(plan.family==='ultra'?'auto_awesome':'verified',20)),plan.label);}
function planInfoOf(tier){if(D?.subscriptionIdentity)return D.subscriptionIdentity(tier||{});const name=tier?.name||'';const id=tier?.id||'';const v=`${name} ${id}`;const family=/ultra/i.test(v)?'ultra':/\bpro\b/i.test(v)?'pro':/plus/i.test(v)?'plus':/team/i.test(v)?'team':/free/i.test(v)?'free':'unknown';return{family,multiplier:null,style:family,label:name||'-',id};}
function shortPlanLabel(plan){if(plan.family==='ultra')return plan.multiplier?`Ultra ${plan.multiplier}x`:'Ultra';if(plan.family==='pro')return 'Pro';if(plan.family==='plus')return 'Plus';if(plan.family==='team')return 'Team';if(plan.family==='free')return 'Free';return plan.label||'-';}
function PlanMiniBadge({tier}){const plan=planInfoOf(tier);return h('span',{className:'pt-acct-plan-mini','data-plan':plan.style},shortPlanLabel(plan));}
function ListViewIcon(){return h('svg',{width:15,height:15,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:2,strokeLinecap:'round','aria-hidden':true},h('line',{x1:8,y1:6,x2:21,y2:6}),h('line',{x1:8,y1:12,x2:21,y2:12}),h('line',{x1:8,y1:18,x2:21,y2:18}),h('circle',{cx:4,cy:6,r:1,fill:'currentColor'}),h('circle',{cx:4,cy:12,r:1,fill:'currentColor'}),h('circle',{cx:4,cy:18,r:1,fill:'currentColor'}));}
function CardViewIcon(){return h('svg',{width:15,height:15,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:2,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},h('rect',{x:3,y:3,width:7,height:7,rx:1.5}),h('rect',{x:14,y:3,width:7,height:7,rx:1.5}),h('rect',{x:3,y:14,width:7,height:7,rx:1.5}),h('rect',{x:14,y:14,width:7,height:7,rx:1.5}));}
function TagIcon(){return h('svg',{width:11,height:11,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:2,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},h('path',{d:'M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z'}),h('circle',{cx:7,cy:7,r:1.5,fill:'currentColor'}));}
function AccountsManageIcon(){return h('svg',{width:15,height:15,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.9,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},h('path',{d:'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2'}),h('circle',{cx:9,cy:7,r:3.5}),h('path',{d:'M22 21v-2a4 4 0 0 0-3-3.87'}),h('path',{d:'M16 3.5a3.5 3.5 0 0 1 0 7'}));}
function GripIcon(){return h('svg',{width:13,height:13,viewBox:'0 0 24 24',fill:'currentColor','aria-hidden':true},h('circle',{cx:9,cy:6,r:1.5}),h('circle',{cx:15,cy:6,r:1.5}),h('circle',{cx:9,cy:12,r:1.5}),h('circle',{cx:15,cy:12,r:1.5}),h('circle',{cx:9,cy:18,r:1.5}),h('circle',{cx:15,cy:18,r:1.5}));}
function AliasTag({alias}){if(!alias)return null;return h('span',{className:'pt-acct-alias-tag',title:alias,'data-testid':'agy-account-alias-tag'},h(TagIcon),h('span',null,alias));}
function AccountAvatar({account,size='sm'}){
  const H=helpers(),plan=planInfoOf(account?.tier);
  if(account?.avatarUrl&&!identityHidden()){
    return h('span',{className:'pt-acct-avatar','data-size':size,'data-photo':'true','aria-hidden':true},h('img',{src:account.avatarUrl,alt:'',className:'pt-acct-avatar-img'}));
  }
  const initial=H?H.accountInitials(account):String(account?.name||account?.email||account?.alias||'A').trim().slice(0,1).toUpperCase()||'A';
  return h('span',{className:'pt-acct-avatar','data-plan':plan.style,'data-size':size,'aria-hidden':true},initial);
}
function bucketToneColor(tone){return tone==='critical'?'var(--error)':tone==='warning'?'var(--warning)':'var(--primary)';}
function displayAccountName(account){const name=account?.name||account?.email?.split('@')[0];return name?hide(name):'-';}
function shortGroupName(group){return group?.shortName||helpers()?.quotaGroupMeta?.(group)?.shortName||(group?.key==='gemini'?'Gemini':'Claude / GPT');}
function compactGroupName(group){return group?.compactName||group?.shortName||helpers()?.quotaGroupMeta?.(group)?.compactName||(group?.key==='gemini'?'Gemini':'Claude/GPT');}
function SwitchConfirmModal({target,active,runningTurn,busy,error,onConfirm,onCancel}){
  const display=a=>a?`${displayAccountName(a)} (${hide(a.email)})`:'-';
  return h(ModalFrame,{open:!!target,title:text('切换账号','Switch account'),onClose:busy?undefined:onCancel,testId:'agy-account-switch-dialog'},
    h('div',{className:'pt-stack',style:{gap:12}},
      h('div',{style:{fontSize:13,lineHeight:1.6}},text(`即将从 ${display(active)} 切换到 ${display(target)}。`,`Switch from ${display(active)} to ${display(target)}.`)),
      runningTurn&&h('div',{className:'pt-acct-warn-box','data-testid':'agy-switch-running-warning'},icon('warning',16,{style:{flexShrink:0,marginTop:2,color:'var(--warning)'}}),h('span',null,text('当前会话仍有任务正在执行，切换账号会中断本轮生成。建议等待完成或先停止后再切换。','The current conversation has a running turn. Switching accounts will interrupt generation.'))),
      h('div',{className:'pt-muted',style:{lineHeight:1.5}},text('切换账号会写入目标账号的本地系统凭据并自动重启 Antigravity 生效，本地历史聊天记录会自动保留。','Switching updates the local system credential and automatically relaunches Antigravity while preserving local chats.')),
      error&&h('div',{role:'alert',className:'text-error',style:{fontSize:12}},error),
      h('div',{style:{display:'flex',justifyContent:'flex-end',gap:8,paddingTop:4}},
        h(Uy,{variant:'secondary',size:'sm',type:'button',disabled:busy,'data-testid':'agy-switch-cancel',onClick:onCancel},t('取消')),
        h(Uy,{variant:'primary',size:'sm',type:'button',disabled:busy,'data-testid':'agy-switch-confirm',onClick:onConfirm},busy?text('正在切换并重启…','Switching…'):runningTurn?text('仍要切换','Switch anyway'):text('确认切换','Confirm switch')))));
}
function AddAccountModal({open,runningTurn,busy,error,onSubmit,onClose}){
  const [alias,setAlias]=R.useState('');
  const [authUrl,setAuthUrl]=R.useState(''),[copiedUrl,setCopiedUrl]=R.useState(false);
  R.useEffect(()=>{if(open)setAlias('');},[open]);
  // While the browser sign-in is pending, show its link so it can be opened in another browser or profile.
  R.useEffect(()=>{
    setCopiedUrl(false);
    if(!open||!busy){setAuthUrl('');return;}
    const read=()=>setAuthUrl(env.loginUrl?.()||'');
    read();
    const unsubscribe=env.onLoginUrlChange?.(url=>setAuthUrl(url||''));
    const timer=setInterval(read,400);
    return()=>{clearInterval(timer);unsubscribe?.();};
  },[open,busy]);
  const copyAuthUrl=async()=>{try{await navigator.clipboard.writeText(authUrl);setCopiedUrl(true);setTimeout(()=>setCopiedUrl(false),1800);}catch{}};
  const cancel=()=>{if(busy)void env.cancelAccountLogin?.();onClose?.();};
  const submit=e=>{e?.preventDefault?.();onSubmit?.(alias.trim());};
  return h(ModalFrame,{open,title:text('添加账号','Add account'),onClose:busy?undefined:onClose,testId:'agy-add-account-dialog'},
    h('form',{className:'pt-stack',style:{gap:14},onSubmit:submit},
      h('div',{className:'pt-muted',style:{lineHeight:1.6}},text('将先在系统凭据管理器中保存当前账号的登录状态，随后拉起 Antigravity 官方 Google 登录流程。登录完成后会自动重启 Antigravity，使新账号彻底生效并避免后台刷新回退到旧账号。','Your current account credential will be backed up in the system keyring first, then Antigravity will open the official Google sign-in flow. Antigravity will automatically relaunch after sign-in so the new account takes effect cleanly without background token refreshes reverting to the previous account.')),
      runningTurn&&h('div',{className:'pt-acct-warn-box','data-testid':'agy-add-running-warning'},icon('warning',16,{style:{flexShrink:0,marginTop:2,color:'var(--warning)'}}),h('span',null,text('当前会话仍有任务正在执行，添加账号完成后的自动重启会中断本轮生成。建议等待完成或先停止后再添加。','The current conversation has a running turn. Relaunching after sign-in will interrupt generation.'))),
      h('label',{className:'pt-stack',style:{gap:6}},
        h('span',{style:{fontSize:12,fontWeight:500,color:'var(--foreground)'}},text('新账号备注（可选）','Alias for new account (optional)')),
        h('input',{className:'pt-acct-input',type:'text',maxLength:40,placeholder:text('例如：公司备用号','e.g. Work backup'),value:alias,onChange:e=>setAlias(e.target.value),'data-testid':'agy-add-account-alias'})),
      authUrl&&h('div',{className:'pt-stack','data-testid':'agy-add-account-oauth-box',style:{gap:8,padding:'10px 12px',borderRadius:8,border:'1px solid var(--border)',background:'color-mix(in srgb,var(--secondary) 55%,transparent)'}},
        h('div',{style:{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8}},
          h('span',{style:{fontSize:12,fontWeight:500,color:'var(--foreground)'}},text('手动打开登录链接','Sign-in link')),
          h(Uy,{variant:'secondary',size:'sm',type:'button','data-testid':'agy-add-account-copy-url',onClick:()=>{void copyAuthUrl();}},icon(copiedUrl?'check':'content_copy',14),h('span',null,copiedUrl?text('已复制','Copied'):text('复制登录链接','Copy sign-in link')))),
        h('div',{'data-testid':'agy-add-account-oauth-url',style:{fontSize:11,fontFamily:'var(--font-mono,ui-monospace,monospace)',color:'var(--muted-foreground)',wordBreak:'break-all',maxHeight:48,overflow:'hidden'}},authUrl),
        h('div',{className:'pt-muted',style:{fontSize:11,lineHeight:1.45}},text('想用其他浏览器或其他配置登录时，复制链接粘贴打开即可，登录完成后会自动回到这里。','To sign in from another browser or profile, copy this link and open it there. Sign-in finishes here automatically.'))),
      error&&h('div',{role:'alert',className:'text-error',style:{fontSize:12}},error),
      h('div',{style:{display:'flex',justifyContent:'flex-end',gap:8,paddingTop:2}},
        h(Uy,{variant:'secondary',size:'sm',type:'button',disabled:busy&&!authUrl,'data-testid':'agy-add-account-cancel',onClick:cancel},t('取消')),
        h(Uy,{variant:'primary',size:'sm',type:'submit',disabled:busy,'data-testid':'agy-add-account-submit'},busy?text('等待浏览器登录…','Waiting for sign-in…'):text('前往 Google 登录','Sign in with Google')))));
}
function Quotas({active=true,accountsOnly=false}={}){
  useDataWhen(active);
  const H=helpers(),store=env.accounts?.(),opts=env.options(),lang=opts.language,now=Date.now();
  const [switchTarget,setSwitchTarget]=R.useState(null),[addOpen,setAddOpen]=R.useState(false),[editingId,setEditingId]=R.useState(''),[editingAlias,setEditingAlias]=R.useState(''),[busy,setBusy]=R.useState(false),[busyAction,setBusyAction]=R.useState(''),[error,setError]=R.useState(''),[notice,setNotice]=R.useState('');
  const [query,setQuery]=R.useState(''),[tierFilter,setTierFilter]=R.useState('all');
  const [dragId,setDragId]=R.useState(''),[dragOverId,setDragOverId]=R.useState('');
  const viewMode=opts.accountViewMode==='card'?'card':'list';
  const winMode=opts.accountQuotaWindow==='weekly'?'weekly':'5h';
  const accounts=store?.accounts||[],activeAcct=accounts.find(a=>a.id===store?.activeId)||accounts[0]||null;
  const groups=env.account()?.groups||[];
  const canReorder=!query.trim()&&tierFilter==='all'&&accounts.length>1&&!editingId;
  const doSwitch=async()=>{if(!switchTarget||busy)return;setBusy(true);setError('');setNotice('');try{const res=await env.switchAccount?.(switchTarget.id);setSwitchTarget(null);if(res?.manualRestartRequired){setNotice(text('账号凭据已切换，请手动重启 Antigravity 生效。','Credentials switched. Please restart Antigravity manually to apply.'));}}catch(e){setError(e.message);}finally{setBusy(false);}};
  const doAdd=async alias=>{if(busy)return;setBusy(true);setError('');setNotice('');try{const res=await env.startAddAccount?.(alias);setAddOpen(false);if(res?.manualRestartRequired){setNotice(text('新账号凭据已保存，请手动重启 Antigravity 以避免旧账号后台刷新导致自动回退。','New account credential saved. Please restart Antigravity manually to prevent reverting to the previous account.'));}}catch(e){setError(e.message);}finally{setBusy(false);}};
  const doRename=async id=>{if(busy)return;setBusy(true);setError('');try{await env.renameAccount?.(id,editingAlias);setEditingId('');}catch(e){setError(e.message);}finally{setBusy(false);}};
  const doToggleDisabled=async acct=>{if(busy)return;setBusy(true);setError('');try{await env.setAccountDisabled?.(acct.id,!acct.disabled);}catch(e){setError(e.message);}finally{setBusy(false);}};
  const doRemove=async id=>{if(busy)return;setBusy(true);setError('');try{await env.removeAccount?.(id);}catch(e){setError(e.message);}finally{setBusy(false);}};
  const doRefreshQuotas=async(accountId='')=>{if(busy||busyAction)return;setBusyAction(`quota:${accountId||'all'}`);setError('');try{await env.refreshAccountQuotas?.(accountId);}catch(e){setError(e.message);}finally{setBusyAction('');}};
  const doDrop=async targetId=>{
    setDragOverId('');
    if(!dragId||dragId===targetId||!canReorder)return;
    const ids=accounts.map(a=>a.id),from=ids.indexOf(dragId),to=ids.indexOf(targetId);
    setDragId('');
    if(from<0||to<0)return;
    const [moved]=ids.splice(from,1);ids.splice(to,0,moved);
    try{await env.reorderAccounts?.(ids);}catch(e){setError(e.message);}
  };
  const tierKey=acct=>planInfoOf(acct?.tier).family;
  const tierCounts={
    all:accounts.length,
    ultra:accounts.filter(a=>tierKey(a)==='ultra').length,
    pro:accounts.filter(a=>tierKey(a)==='pro').length,
    plus:accounts.filter(a=>tierKey(a)==='plus').length,
    team:accounts.filter(a=>tierKey(a)==='team').length,
    free:accounts.filter(a=>tierKey(a)==='free').length
  };
  const tierItems=[
    ['all',`${text('全部','All')} ${tierCounts.all}`],
    ['ultra',`Ultra ${tierCounts.ultra}`],
    ['pro',`Pro ${tierCounts.pro}`],
    ['plus',`Plus ${tierCounts.plus}`],
    ...(tierCounts.team>0?[['team',`Team ${tierCounts.team}`]]:[]),
    ['free',`Free ${tierCounts.free}`]
  ];
  const filtered=accounts.filter(a=>{
    if(tierFilter!=='all'&&tierKey(a)!==tierFilter)return false;
    const q=query.trim().toLowerCase();
    if(!q)return true;
    return `${a.name||''} ${a.email||''} ${a.alias||''}`.toLowerCase().includes(q);
  });
  const currentLabel=opts.multiAccount&&activeAcct?h('div',{style:{display:'flex',alignItems:'center',gap:10,minWidth:0}},
    h(AccountAvatar,{account:activeAcct,size:'sm'}),
    h('div',{style:{minWidth:0}},
      h('div',{style:{display:'flex',alignItems:'center',gap:6,flexWrap:'wrap'}},h('span',{style:{fontWeight:600}},displayAccountName(activeAcct)),h(AliasTag,{alias:activeAcct.alias})),
      h('div',{className:'pt-muted'},hide(activeAcct.email)))):text('订阅方案','Plan');
  const formatLastUsed=ts=>{
    if(!Number.isFinite(ts))return '-';
    const d=new Date(ts),pad=v=>String(v).padStart(2,'0');
    return {date:`${d.getFullYear()}/${d.getMonth()+1}/${d.getDate()}`,clock:`${pad(d.getHours())}:${pad(d.getMinutes())}`};
  };
  const quotaHeader=h('div',{className:'pt-acct-th-quota'},
    h('span',null,text('模型配额','Model quota')),
    h('div',{className:'pt-acct-win-mini','data-testid':'agy-account-window-tabs'},
      h('button',{type:'button','aria-pressed':winMode==='5h',onClick:()=>{void env.change?.({accountQuotaWindow:'5h'});}},'5H'),
      h('button',{type:'button','aria-pressed':winMode==='weekly',onClick:()=>{void env.change?.({accountQuotaWindow:'weekly'});}},text('周','W'))));
  return h('div',{className:'pt-stack'},
    !accountsOnly&&section(opts.multiAccount?text('当前账号额度','Current account quota'):text('订阅','Subscription'),h(TP,null,h(UP,{label:currentLabel,'data-testid':'agy-setting-row-current-plan',rightElement:h(PlanBadge)}))),
    ...(accountsOnly?[]:groups.map(group=>card(group.displayName,h('div',{className:'pt-grid2'},...group.buckets.map(bucket=>{const fraction=bucket.remaining?.case==='remainingFraction'?bucket.remaining.value:null,reset=bucket.resetTime?Number(bucket.resetTime.seconds)*1000:null,estimate=env.estimates()?.find(e=>e.bucketId===bucket.bucketId),liveFull=typeof estimate?.estimateUsd==='number'&&Number.isFinite(estimate.estimateUsd)?estimate.estimateUsd:null,priorFull=liveFull==null&&typeof estimate?.priorEstimateUsd==='number'&&Number.isFinite(estimate.priorEstimateUsd)?estimate.priorEstimateUsd:null,fullUsd=liveFull??priorFull,isPrior=liveFull==null&&priorFull!=null,remUsd=fullUsd!=null?(liveFull!=null&&estimate?.remainingUsd!=null?estimate.remainingUsd:(isPrior&&estimate?.priorRemainingUsd!=null?estimate.priorRemainingUsd:(fraction!=null?fullUsd*fraction:null))):null;return h('div',{key:bucket.bucketId,style:{display:'flex',flexDirection:'column',gap:4},className:'pt-quota'},h('div',{className:'pt-row'},h('span',null,t(isBucketWeekly(bucket)?'周限额':'5 小时限额')),h('span',{className:'font-medium tabular-nums'},fraction==null?'-':`${(fraction*100).toFixed(1)}%`)),h('div',{className:'pt-bar'},h('div',{className:'pt-fill',style:{width:`${Math.max(0,Math.min(1,fraction||0))*100}%`,background:fraction!=null&&fraction<.1?'var(--error)':fraction!=null&&fraction<.25?'var(--warning)':undefined}})),h('div',{className:'pt-row'},h('span',{className:'pt-estimate'},h(Tip,{label:fullUsd==null?text('按本周期消耗推算美元额度（消耗满 1% 后显示）','Estimated USD quota from current cycle usage (shown after 1% use)'):text(`按本周期消耗推算：剩余约 ${money(remUsd)} / 100% 满额 ${money(fullUsd)}${isPrior?'（上轮参考）':''}`,`Estimated from current cycle: ~${money(remUsd)} left / ${money(fullUsd)} cap${isPrior?' (prior ref)':''}`)},h('span',{className:'inline-flex items-center gap-1'},icon('payments',14),fullUsd==null?'-':text(`剩 ${money(remUsd)} / 满 ${money(fullUsd)}${isPrior?'（上轮）':''}`,`${money(remUsd)} / ${money(fullUsd)}${isPrior?' (prior)':''}`)))),h('span',{className:'pt-muted'},reset?new Date(reset).toLocaleString(env.options().language,{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}):'')));}))))),
    H&&opts.multiAccount&&h('section',{className:'pt-stack',style:{gap:12},'data-testid':'agy-accounts-overview'},
      h('div',{className:'pt-row',style:{minHeight:34}},
        h('h2',{className:'pt-section-title'},text(`账号管理与切换 (${accounts.length})`,`Accounts (${accounts.length})`)),
        h('div',{className:'pt-toolbar'},
          h(Uy,{variant:'secondary',size:'sm',type:'button',disabled:busy,'data-testid':'agy-add-account',onClick:()=>{setError('');setAddOpen(true);}},icon('add',15),h('span',null,text('添加账号','Add account'))))),
      store?.vaultSupported===false&&store?.vaultReason&&h('div',{className:'pt-acct-warn-box',role:'status','data-testid':'agy-vault-unsupported'},icon('warning',15,{style:{flexShrink:0,marginTop:2,color:'var(--warning)'}}),h('span',null,store.vaultReason)),
      notice&&h('div',{className:'pt-acct-warn-box',role:'status','data-testid':'agy-switch-manual-restart'},icon('info',15,{style:{flexShrink:0,marginTop:2,color:'var(--primary)'}}),h('span',null,notice)),
      error&&h('div',{role:'alert',className:'text-error',style:{fontSize:12}},error),
      accounts.length>0&&h('div',{className:'pt-acct-toolbar'},
        h('div',{className:'pt-search',style:{minWidth:140,flex:'1 1 160px'}},icon('search',14),h('input',{type:'search',value:query,'aria-label':text('搜索账号、邮箱或备注…','Search accounts...'),placeholder:text('搜索账号、邮箱或备注…','Search accounts...'),onChange:e=>setQuery(e.target.value),'data-testid':'agy-account-search'})),
        h(Tabs,{value:tierFilter,onChange:setTierFilter,testId:'agy-account-tier-tabs',items:tierItems}),
        h('div',{className:'pt-acct-icon-seg','data-testid':'agy-account-view-toggle'},
          h('button',{type:'button',className:'pt-acct-icon-btn','aria-label':text('列表视图','List view'),'aria-pressed':viewMode==='list','data-testid':'agy-view-list',onClick:()=>{void env.change?.({accountViewMode:'list'});}},h(ListViewIcon)),
          h('button',{type:'button',className:'pt-acct-icon-btn','aria-label':text('卡片视图','Card view'),'aria-pressed':viewMode==='card','data-testid':'agy-view-card',onClick:()=>{void env.change?.({accountViewMode:'card'});}},h(CardViewIcon)))),
      accounts.length===0
        ?h('div',{className:'pt-card p-6 text-center pt-muted'},text('正在同步当前登录账号，你也可以点击右上角「添加账号」登录更多 Google 账号。','Waiting for active account sync, or click "Add account" to sign in another Google account.'))
        :viewMode==='list'
          ?h('div',{className:'pt-card pt-table-wrap'},
              h('table',{className:'pt-acct-table','data-testid':'agy-accounts-table'},
                h('colgroup',null,
                  canReorder&&h('col',{style:{width:24}}),
                  h('col',null),
                  h('col',{style:{width:214}}),
                  h('col',{style:{width:76}}),
                  h('col',{style:{width:186}})),
                h('thead',null,h('tr',null,
                  canReorder&&h('th',{style:{padding:'9px 2px'}}),
                  h('th',null,text('账号','Account')),
                  h('th',null,quotaHeader),
                  h('th',null,text('最后使用','Last used')),
                  h('th',{style:{textAlign:'right'}},text('操作','Actions')))),
                h('tbody',null,...filtered.map(acct=>{
                  const isActive=acct.id===activeAcct?.id,summary=H.summarizeAccountQuota(acct,now),editing=editingId===acct.id,lu=formatLastUsed(acct.lastUsedAtMs||acct.syncedAtMs),needsRelogin=!isActive&&acct.hasCredential===false;
                  return h('tr',{
                    key:acct.id,
                    draggable:canReorder,
                    onDragStart:()=>{if(canReorder)setDragId(acct.id);},
                    onDragOver:e=>{if(canReorder&&dragId&&dragId!==acct.id){e.preventDefault();setDragOverId(acct.id);}},
                    onDragLeave:()=>{if(dragOverId===acct.id)setDragOverId('');},
                    onDrop:e=>{e.preventDefault();void doDrop(acct.id);},
                    onDragEnd:()=>{setDragId('');setDragOverId('');},
                    'data-active':isActive?'true':undefined,
                    'data-disabled':acct.disabled?'true':undefined,
                    'data-drag-over':dragOverId===acct.id?'true':undefined,
                    'data-testid':`agy-account-row-${acct.id}`
                  },
                    canReorder&&h('td',{style:{padding:'9px 2px',textAlign:'center'}},h('span',{className:'pt-acct-grip',title:text('拖动排序','Drag to reorder')},h(GripIcon))),
                    h('td',null,
                      editing
                        ?h('form',{className:'pt-acct-edit-form',onSubmit:e=>{e.preventDefault();void doRename(acct.id);}},
                            h('input',{className:'pt-acct-input','data-inline':'true',type:'text',maxLength:40,placeholder:text('输入账号备注','Account alias'),value:editingAlias,onChange:e=>setEditingAlias(e.target.value),'data-testid':`agy-alias-input-${acct.id}`}),
                            h(Uy,{variant:'primary',size:'sm',type:'submit',disabled:busy,className:'pt-acct-edit-btn'},t('保存')),
                            h(Uy,{variant:'ghost',size:'sm',type:'button',className:'pt-acct-edit-btn',onClick:()=>setEditingId('')},t('取消')))
                        :h('div',{style:{display:'flex',alignItems:'center',gap:10,minWidth:0}},
                            h(AccountAvatar,{account:acct,size:'sm'}),
                            h('div',{style:{minWidth:0,flex:1}},
                              h('div',{className:'pt-acct-cell-primary'},
                                h('span',{className:'pt-acct-cell-name',title:displayAccountName(acct)},displayAccountName(acct)),
                                h('span',{className:'pt-muted pt-acct-cell-email',title:hide(acct.email)},hide(acct.email))),
                              h('div',{className:'pt-acct-cell-badges'},
                                h(PlanMiniBadge,{tier:acct.tier}),
                                h(AliasTag,{alias:acct.alias}),
                                isActive&&h('span',{className:'pt-acct-pill','data-tone':'active'},text('当前生效','Active')),
                                needsRelogin&&h('span',{className:'pt-acct-pill','data-tone':'warning'},text('需重新登录','Re-login required')),
                                acct.disabled&&h('span',{className:'pt-acct-pill','data-tone':'critical'},text('已禁用','Disabled')))))),
                    h('td',null,acct.disabled
                      ?h('div',{className:'pt-acct-quota-chip',style:{justifyContent:'center',color:'var(--muted-foreground)'}},icon('block',13),h('span',null,text('账号已禁用','Account disabled')))
                      :h('div',{className:'pt-acct-quota-chips'},...summary.groups.map(group=>{
                          const b=group.buckets.find(item=>item.window===winMode)||group.buckets[0];
                          const pct=b?.effectiveFraction==null?null:Math.round(b.effectiveFraction*100);
                          const cd=b&&!b.isReset?H.formatCompactCountdown(b.resetTimeMs,now):'';
                          const mismatchWin=b&&b.window!==winMode;
                          return h('div',{key:group.key,className:'pt-acct-quota-chip','data-tone':b?.tone||'ok'},
                            h('span',{className:'pt-acct-chip-fill',style:{width:`${pct??0}%`}}),
                            h('span',{className:'pt-acct-chip-label'},shortGroupName(group),mismatchWin&&h('span',{className:'pt-acct-win-tag'},b.window==='weekly'?text('周','7d'):'5h')),
                            h('span',{className:'pt-acct-chip-meta'},cd&&h('span',{className:'pt-muted'},cd),h('strong',{className:'tabular-nums'},pct==null?'-':`${pct}%`)));
                        }))),
                    h('td',null,isActive?h('span',{className:'pt-muted'},text('当前使用','Active')):lu==='-'?'-':h('div',null,h('div',null,lu.date),h('div',{className:'pt-muted',style:{fontSize:11}},lu.clock))),
                    h('td',{style:{textAlign:'right'}},h('div',{style:{display:'inline-flex',alignItems:'center',gap:1}},
                      !isActive&&!acct.disabled&&h(Uy,{variant:'ghost',size:'icon',type:'button',className:'h-7 w-7',disabled:busy,tooltip:needsRelogin?text('需先重新登录该账号','Re-login required'):text('切换到此账号','Switch to this account'),'aria-label':text('切换','Switch'),'data-testid':`agy-switch-account-${acct.id}`,onClick:()=>{setError('');if(needsRelogin){setAddOpen(true);return;}setSwitchTarget(acct);}},icon('compare_arrows',15)),
                      isActive&&h(Uy,{variant:'ghost',size:'icon',type:'button',className:'h-7 w-7',disabled:busy||!!busyAction,tooltip:text('刷新当前账号额度','Refresh current account quota'),'aria-label':text('刷新当前账号额度','Refresh current account quota'),'data-testid':`agy-refresh-quota-${acct.id}`,onClick:()=>{void doRefreshQuotas(acct.id);}},icon('refresh',14,{className:busyAction===`quota:${acct.id}`?'animate-spin':''})),
                      h(Uy,{variant:'ghost',size:'icon',type:'button',className:'h-7 w-7',disabled:busy,tooltip:text('编辑备注','Edit alias'),'aria-label':text('备注','Alias'),'data-testid':`agy-rename-account-${acct.id}`,onClick:()=>{setEditingId(acct.id);setEditingAlias(acct.alias||'');}},icon('edit',15)),
                      !isActive&&h(Uy,{variant:'ghost',size:'icon',type:'button',className:'h-7 w-7',disabled:busy,tooltip:acct.disabled?text('启用账号','Enable account'):text('禁用账号','Disable account'),'aria-label':acct.disabled?text('启用','Enable'):text('禁用','Disable'),'data-testid':`agy-toggle-account-${acct.id}`,onClick:()=>{void doToggleDisabled(acct);}},icon(acct.disabled?'check_circle':'block',15)),
                      !isActive&&h(Uy,{variant:'ghost',size:'icon',type:'button',className:'h-7 w-7',disabled:busy,tooltip:t('移除'),'aria-label':t('移除'),'data-testid':`agy-remove-account-${acct.id}`,onClick:()=>{void doRemove(acct.id);}},icon('delete',15)))));
                }))),
              !filtered.length&&h('div',{className:'p-6 text-center pt-muted'},text('没有匹配的账号','No matching accounts')))
          :h('div',{className:'pt-acct-cards','data-testid':'agy-accounts-cards'},
              ...filtered.map(acct=>{
                const isActive=acct.id===activeAcct?.id,summary=H.summarizeAccountQuota(acct,now),editing=editingId===acct.id,needsRelogin=!isActive&&acct.hasCredential===false;
                return h('article',{
                  key:acct.id,
                  draggable:canReorder,
                  onDragStart:()=>{if(canReorder)setDragId(acct.id);},
                  onDragOver:e=>{if(canReorder&&dragId&&dragId!==acct.id){e.preventDefault();setDragOverId(acct.id);}},
                  onDragLeave:()=>{if(dragOverId===acct.id)setDragOverId('');},
                  onDrop:e=>{e.preventDefault();void doDrop(acct.id);},
                  onDragEnd:()=>{setDragId('');setDragOverId('');},
                  className:'pt-card pt-acct-card',
                  'data-active':isActive?'true':undefined,
                  'data-disabled':acct.disabled?'true':undefined,
                  'data-drag-over':dragOverId===acct.id?'true':undefined,
                  'data-testid':`agy-account-card-${acct.id}`
                },
                  h('div',{className:'pt-acct-card-body'},
                    h('div',{className:'pt-acct-card-head-row'},
                      h('div',{style:{display:'flex',alignItems:'center',gap:10,minWidth:0,flex:1}},
                        canReorder&&h('span',{className:'pt-acct-grip',title:text('拖动排序','Drag to reorder')},h(GripIcon)),
                        h(AccountAvatar,{account:acct,size:'lg'}),
                        editing
                          ?h('form',{className:'pt-acct-edit-form',onSubmit:e=>{e.preventDefault();void doRename(acct.id);}},
                              h('input',{className:'pt-acct-input','data-inline':'true',type:'text',maxLength:40,placeholder:text('输入账号备注','Account alias'),value:editingAlias,onChange:e=>setEditingAlias(e.target.value),'data-testid':`agy-alias-input-${acct.id}`}),
                              h(Uy,{variant:'primary',size:'sm',type:'submit',disabled:busy,className:'pt-acct-edit-btn'},t('保存')),
                              h(Uy,{variant:'ghost',size:'sm',type:'button',className:'pt-acct-edit-btn',onClick:()=>setEditingId('')},t('取消')))
                          :h('div',{style:{minWidth:0,flex:1}},
                              h('div',{style:{display:'flex',alignItems:'center',gap:6,flexWrap:'nowrap',overflow:'hidden'}},
                                h('strong',{style:{fontSize:14,fontWeight:600,flexShrink:0}},displayAccountName(acct)),
                                h(PlanMiniBadge,{tier:acct.tier}),
                                h(AliasTag,{alias:acct.alias}),
                                isActive&&h('span',{className:'pt-acct-pill','data-tone':'active'},text('当前使用','Active')),
                                needsRelogin&&h('span',{className:'pt-acct-pill','data-tone':'warning'},text('需重新登录','Re-login required')),
                                acct.disabled&&h('span',{className:'pt-acct-pill','data-tone':'critical'},text('已禁用','Disabled'))),
                              h('div',{className:'pt-muted pt-label',style:{marginTop:2}},hide(acct.email)))),
                      !editing&&h('div',{style:{display:'flex',alignItems:'center',gap:2,flexShrink:0}},
                        !isActive&&!acct.disabled&&h(Uy,{variant:'ghost',size:'icon',type:'button',className:'h-7 w-7',disabled:busy,tooltip:needsRelogin?text('需先重新登录该账号','Re-login required'):text('切换到此账号','Switch to this account'),'aria-label':needsRelogin?text('重新登录','Re-login'):text('切换','Switch'),'data-testid':`agy-switch-account-${acct.id}`,onClick:()=>{setError('');if(needsRelogin){setAddOpen(true);return;}setSwitchTarget(acct);}},icon('compare_arrows',15)),
                        isActive&&h(Uy,{variant:'ghost',size:'icon',type:'button',className:'h-7 w-7',disabled:busy||!!busyAction,tooltip:text('刷新当前账号额度','Refresh current account quota'),'aria-label':text('刷新当前账号额度','Refresh current account quota'),'data-testid':`agy-refresh-quota-${acct.id}`,onClick:()=>{void doRefreshQuotas(acct.id);}},icon('refresh',15,{className:busyAction===`quota:${acct.id}`?'animate-spin':''})),
                        h(Uy,{variant:'ghost',size:'icon',type:'button',className:'h-7 w-7',disabled:busy,tooltip:text('编辑备注','Edit alias'),'aria-label':text('备注','Alias'),'data-testid':`agy-rename-account-${acct.id}`,onClick:()=>{setEditingId(acct.id);setEditingAlias(acct.alias||'');}},icon('edit',15)),
                        !isActive&&h(Uy,{variant:'ghost',size:'icon',type:'button',className:'h-7 w-7',disabled:busy,tooltip:acct.disabled?text('启用账号','Enable account'):text('禁用账号','Disable account'),'aria-label':acct.disabled?text('启用','Enable'):text('禁用','Disable'),'data-testid':`agy-toggle-account-${acct.id}`,onClick:()=>{void doToggleDisabled(acct);}},icon(acct.disabled?'check_circle':'block',15)),
                        !isActive&&h(Uy,{variant:'ghost',size:'icon',type:'button',className:'h-7 w-7',disabled:busy,tooltip:t('移除'),'aria-label':t('移除'),'data-testid':`agy-remove-account-${acct.id}`,onClick:()=>{void doRemove(acct.id);}},icon('delete',15)))),
                    summary.groups.length>0&&h('div',{className:'pt-acct-card-quotas'},...summary.groups.map(group=>h('div',{key:group.key,className:'pt-acct-bucket-box'},
                      h('div',{style:{fontSize:12,fontWeight:600}},shortGroupName(group)),
                      ...group.buckets.map(b=>{
                        const pct=b.effectiveFraction==null?null:`${(b.effectiveFraction*100).toFixed(1)}%`;
                        const resetLabel=b.isReset?'':H.formatResetCountdown(b.resetTimeMs,now,lang);
                        return h('div',{key:b.bucketId,style:{display:'flex',flexDirection:'column',gap:4}},
                          h('div',{className:'pt-row',style:{fontSize:12}},
                            h('span',{className:'pt-muted'},t(b.window==='weekly'?'周限额':'5 小时限额')),
                            h('span',{className:'tabular-nums font-medium'},pct??'-')),
                          h('div',{className:'pt-bar',style:{height:5}},h('div',{className:'pt-fill',style:{width:`${Math.max(0,Math.min(1,b.effectiveFraction??0))*100}%`,background:bucketToneColor(b.tone)}})),
                          resetLabel&&h('div',{className:'pt-muted',style:{fontSize:11}},resetLabel));
                      })))),
                    !isActive&&acct.syncedAtMs&&h('div',{className:'pt-row pt-muted',style:{fontSize:11}},
                      h('span',null,`${text('更新于 ','Updated ')}${H.formatRelativeTime(acct.syncedAtMs,now,lang)}`))));
              }),
              !filtered.length&&h('div',{className:'pt-card p-6 text-center pt-muted'},text('没有匹配的账号','No matching accounts')))),
    h(SwitchConfirmModal,{target:switchTarget,active:activeAcct,runningTurn:!!env.isTurnRunning?.(),busy,error,onConfirm:()=>{void doSwitch();},onCancel:()=>{setSwitchTarget(null);setError('');}}),
    h(AddAccountModal,{open:addOpen,runningTurn:!!env.isTurnRunning?.(),busy,error,onSubmit:alias=>{void doAdd(alias);},onClose:()=>{setAddOpen(false);setError('');}}));
}
function Pricing({dashboard}){const [busy,setBusy]=R.useState(false),[error,setError]=R.useState(''),catalog=env.capabilities()?.models||[],models=new Map(),rates=dashboard?.pricing?.rates||[],rowId=label=>{const {id,effort}=D.modelIdentity(label),tier=/extra[\s-]*low/i.test(String(label||''))?'extra-low':effort;return tier&&rates.some(r=>r.model===`${id}-${tier}`)?{id:`${id}-${tier}`,effort:''}:{id,effort};};/* Tiers billed at their own price (Flash Low) get their own row. */for(const config of catalog){const {id,effort}=rowId(config.modelId||config.label);if(!models.has(id))models.set(id,new Set());if(effort)models.get(id).add(effort);}const usedIds=new Set((dashboard?.requests||[]).map(r=>rowId(r?.model).id).filter(Boolean));const defaultAntigravityIds=['gemini-4-carbon','gemini-4-neon','gemini-4-hydrogen','claude-opus-5-5','claude-sonnet-5-5'],all=(models.size||usedIds.size)?[...new Set([...models.keys(),...usedIds])]:rates.map(r=>r.model).filter(id=>defaultAntigravityIds.includes(id)),checkedAt=dashboard?.pricing?.checkedAt,isLive=dashboard?.pricing?.status==='live',syncNote=checkedAt?(isLive?`${text('官方同步于 ','Synced from Google ')}${Number.isFinite(Date.parse(checkedAt))?time(Date.parse(checkedAt)):checkedAt}`:text(`内置基准 (${checkedAt})`,`Built-in snapshot (${checkedAt})`)):'' ,refresh=async()=>{setBusy(true);setError('');try{await env.request('pricing.refresh');await env.loadDashboard(true);}catch(e){setError(e.message);}finally{setBusy(false);}};return h('div',{className:'pt-stack'},h('div',{className:'pt-row pt-muted'},h('span',null,t('每百万 Token 单价 (USD)'),syncNote&&h('span',{style:{marginLeft:8,fontSize:11,opacity:.8}},`(${syncNote})`)),h(Uy,{variant:'secondary',size:'sm',onClick:()=>{void refresh();},disabled:busy,'data-testid':'agy-price-refresh'},text(busy?'正在拉取…':'重新拉取价格',busy?'Fetching…':'Fetch prices again'))),error&&h('div',{role:'alert'},error),h('div',{className:'pt-card pt-table-wrap'},h('table',{className:'pt-table','data-testid':'agy-price-table'},h('thead',null,h('tr',null,...['模型','输入','输出','缓存读取',text('缓存写入','Cache write'),''].map((label,index)=>h('th',{key:index,className:index?'numeric':''},t(label))))),h('tbody',null,...all.map(id=>{const rate=findTelemetryRate({model:id},rates),active=rate?.until&&new Date().toISOString().slice(0,10)>=rate.until?rate.next:rate,efforts=[...(models.get(id)||[])].sort((a,b)=>['minimal','low','medium','high','xhigh','max'].indexOf(a)-['minimal','low','medium','high','xhigh','max'].indexOf(b)),isOrchestrator=!active&&/orchestrator/i.test(id);return h('tr',{key:id},h('td',null,h('div',{className:'pt-price-model'},id),h('div',{className:'pt-efforts'},...efforts.map(effort=>h('span',{key:effort,className:'pt-effort',title:text('思考深度','Reasoning effort')},({low:'Low',medium:'Medium',high:'High',xhigh:'XHigh',max:'Max',minimal:'Minimal',thinking:'Thinking'})[effort]||effort)))),isOrchestrator?h('td',{colSpan:5,className:'numeric pt-muted'},text('按实际规划 / 执行模型计价','Priced by underlying planner / execution model')):h(R.Fragment,null,...[active?.input,active?.output,active?.cache,active?.cacheWrite].map((value,index)=>h('td',{key:index,className:'numeric',title:index===3&&active?.cacheWriteTtl?text('5 分钟缓存写入','5-minute cache write'):undefined},value==null?'-':`$${value}`)),h('td',{className:'numeric'},rate?.estimated?text('估算','Estimated'):rate?.source&&h('a',{href:rate.source,target:'_blank',rel:'noreferrer','aria-label':t('官方价格'),className:'text-muted-foreground hover:text-foreground'},icon('open_in_new')))));})))));}

    return {
      Progress, OverviewQuota, OverviewQuotaBanner, Quotas, Pricing, AddAccountModal,
      Overview, EventTable, Heatmap, ModelsAndPricingSection,
      summarizeWeeklyUsdEstimates, overviewRangeItems
    };
  }

  const apiByKit = new WeakMap();
  function getApi(kit) {
    let api = apiByKit.get(kit);
    if (!api) {
      api = makeApi(kit);
      apiByKit.set(kit, api);
    }
    return api;
  }
  // The client script (telemetry-client.js) renders the overview widgets; keep the factory reachable
  // inside the plugin without asking the core to call it by name.
  globalThis.__agyTelemetryPanelsApi = getApi;

  const fmtK = tok => tok === 0 ? '0' : (tok % 1000 === 0 ? String(tok / 1000) : String(Number((tok / 1000).toFixed(1))));
  const parseAutoCompactTokens = (raw, maxTokens = 0) => {
    const s = String(raw ?? '').trim().toLowerCase().replace(/,/g, '');
    if (!s || s === '0' || s === '0k' || s === 'off' || s === '关' || s === '关闭') return 0;
    let tok;
    if (s.endsWith('%')) {
      const pct = Number(s.slice(0, -1));
      if (!Number.isFinite(pct)) return null;
      if (pct <= 0) return 0;
      tok = Math.round((pct / 100) * (Number(maxTokens) > 0 ? Number(maxTokens) : 1000000));
    } else if (s.endsWith('m')) {
      const num = Number(s.slice(0, -1));
      if (!Number.isFinite(num)) return null;
      if (num <= 0) return 0;
      tok = Math.round(num * 1000000);
    } else if (s.endsWith('w') || s.endsWith('万')) {
      const num = Number(s.slice(0, -1));
      if (!Number.isFinite(num)) return null;
      if (num <= 0) return 0;
      tok = Math.round(num * 10000);
    } else {
      const hasK = s.endsWith('k');
      const num = Number(hasK ? s.slice(0, -1) : s);
      if (!Number.isFinite(num)) return null;
      if (num <= 0) return 0;
      tok = !hasK && num > 2000 ? Math.round(num) : Math.round(num * 1000);
    }
    return Math.max(1000, Math.min(2000000, tok));
  };

  function renderKeepAliveSubwell(ctx) {
    const { options, isFilteringAll, env, labelWithTip, renderNumBox, UP, text, h } = ctx;
    if (!Boolean(options.cacheKeepAlive || isFilteringAll)) return null;
    const curMin = options.cacheKeepAliveMinTokens || 150000;
    const curQuota = options.cacheKeepAliveMinQuotaPercent ?? 15;
    const curPings = options.cacheKeepAliveMaxPings || 3;
    const curMaxSessions = options.cacheKeepAliveMaxSessions ?? 5;
    const curCompact = options.cacheHotCompactMinTokens ?? 280000;
    const curCompactSessions = options.cacheHotCompactMaxSessions ?? 5;
    const parseMinTokens = raw => {
      const s = String(raw ?? '').trim().toLowerCase().replace(/,/g, '');
      if (!s) return 150000;
      const num = Number(s.endsWith('k') ? s.slice(0, -1) : s);
      if (!Number.isFinite(num)) return 150000;
      const tok = !s.endsWith('k') && num >= 10000 ? Math.round(num) : Math.round(num * 1000);
      return Math.max(10000, Math.min(1000000, tok));
    };
    const parseMaxPings = raw => {
      const s = String(raw ?? '').trim();
      if (!s) return 3;
      const num = Number(s);
      if (!Number.isFinite(num)) return 3;
      return Math.max(1, Math.min(10, Math.round(num)));
    };
    const parseMaxSessions = raw => {
      const s = String(raw ?? '').trim();
      if (!s) return 5;
      const num = Number(s);
      if (!Number.isFinite(num)) return 5;
      return Math.max(1, Math.min(20, Math.round(num)));
    };
    const parseCompactTokens = raw => {
      const s = String(raw ?? '').trim().toLowerCase().replace(/,/g, '');
      if (!s) return 280000;
      if (s === '0' || s === '0k') return 0;
      const num = Number(s.endsWith('k') ? s.slice(0, -1) : s);
      if (!Number.isFinite(num)) return 280000;
      if (num <= 0) return 0;
      const tok = !s.endsWith('k') && num >= 50000 ? Math.round(num) : Math.round(num * 1000);
      return Math.max(50000, Math.min(1000000, tok));
    };
    const parseCompactSessions = raw => {
      const s = String(raw ?? '').trim().replace(/,/g, '');
      if (!s) return 5;
      const num = Number(s);
      if (!Number.isFinite(num)) return 5;
      if (num <= 0) return 0;
      const rounded = Math.round(num);
      return Number.isSafeInteger(rounded) ? rounded : 5;
    };
    return h('div', { className: 'pt-keepalive-subwell' },
      h(UP, { label: labelWithTip(text('低于额度暂停', 'Pause below quota'), text('任一额度低于此百分比时暂停自动保温与自动压缩，恢复后继续；填 0 关闭保护。', 'Pause pings and compaction below this quota percentage; 0 disables guard.')), 'data-testid': 'agy-setting-row-cacheKeepAliveMinQuotaPercent', rightElement: renderNumBox({
        keyId: 'minQuota', displayVal: String(curQuota), placeholder: '15', unit: '%',
        ariaLabel: text('剩余额度暂停阈值（百分比）', 'Remaining quota threshold (percent)'), testId: 'agy-cache-keepalive-min-quota-percent',
        onCommit: raw => { const s = String(raw ?? '').trim(); const v = /^\d{1,3}$/.test(s) && Number(s) <= 100 ? Number(s) : curQuota; if (v !== curQuota) void env.change({ cacheKeepAliveMinQuotaPercent: v }); return String(v); }
      }) }),
      h(UP, { label: labelWithTip(text('起跳上下文', 'Min context'), text('上下文达到该字数才启动空闲保活（10 至 1000k，默认 150k）。', 'Start idle keep-alive once context reaches this size (10–1000k, default 150k).')), 'data-testid': 'agy-setting-row-cacheKeepAliveMinTokens', rightElement: renderNumBox({
        keyId: 'minTok', displayVal: fmtK(curMin), placeholder: '150', unit: 'k',
        ariaLabel: text('续命起跳阈值 (k Tokens)', 'Keep-alive min context (k tokens)'), testId: 'agy-cache-keepalive-min-tokens',
        onCommit: raw => { const v = parseMinTokens(raw); if (v !== curMin) void env.change({ cacheKeepAliveMinTokens: v }); return fmtK(v); }
      }) }),
      h(UP, { label: labelWithTip(text('单轮最多续命', 'Max pings'), text('按模型安全窗口卡点（Carbon 约 90 秒、Neon 约 3.4 分钟、Hydrogen/Claude 约 4分15秒），可填 1 至 10 次。', 'Calibrated per-model safe windows; 1 to 10 pings (default 3).')), 'data-testid': 'agy-setting-row-cacheKeepAliveMaxPings', rightElement: renderNumBox({
        keyId: 'maxPings', displayVal: String(curPings), placeholder: '3', unit: text('次', 'x'),
        ariaLabel: text('单轮最多续命次数', 'Max keep-alive pings'), testId: 'agy-cache-keepalive-max-pings',
        onCommit: raw => { const v = parseMaxPings(raw); if (v !== curPings) void env.change({ cacheKeepAliveMaxPings: v }); return String(v); }
      }) }),
      h(UP, { label: labelWithTip(text('同时保温会话', 'Max warm chats'), text('优先守护当前前台对话，其余按最近活跃顺序排队续命（1 至 20 个）。', 'Foreground chat first, then LRU warm background chats (1 to 20).')), 'data-testid': 'agy-setting-row-cacheKeepAliveMaxSessions', rightElement: renderNumBox({
        keyId: 'maxSessions', displayVal: String(curMaxSessions), placeholder: '5', unit: text('个', 'chats'),
        ariaLabel: text('同时保温会话上限', 'Max concurrent warm sessions'), testId: 'agy-cache-keepalive-max-sessions',
        onCommit: raw => { const v = parseMaxSessions(raw); if (v !== curMaxSessions) void env.change({ cacheKeepAliveMaxSessions: v }); return String(v); }
      }) }),
      h(UP, { label: labelWithTip(text('趁热压缩阈值', 'Hot-compact at'), text('续命用完后达此字数自动执行 /compact（50 至 1000k；填 0 关闭自动压缩）。', 'Auto-run /compact after max pings above this size (50–1000k; 0 for off).')), 'data-testid': 'agy-setting-row-cacheHotCompactMinTokens', rightElement: renderNumBox({
        keyId: 'compactTok', displayVal: fmtK(curCompact), placeholder: '280', unit: curCompact === 0 ? text('k (已关)', 'k (Off)') : 'k',
        ariaLabel: text('自动趁热压缩阈值 (k Tokens，填 0 关闭)', 'Auto hot-compact threshold (k tokens, 0 for off)'), testId: 'agy-cache-hot-compact-min-tokens',
        onCommit: raw => { const v = parseCompactTokens(raw); if (v !== curCompact) void env.change({ cacheHotCompactMinTokens: v }); return fmtK(v); }
      }) }),
      h(UP, { label: labelWithTip(text('自动压缩上限', 'Max compact chats'), text('最多允许对多少个达标活跃会话自动执行 /compact（填 0 关闭）。', 'Max warm sessions allowed to auto-compact (0 for off).')), 'data-testid': 'agy-setting-row-cacheHotCompactMaxSessions', rightElement: renderNumBox({
        keyId: 'compactSessions', displayVal: String(curCompactSessions), placeholder: '5', unit: curCompactSessions === 0 ? text('个 (已关)', '(Off)') : text('个', 'chats'),
        ariaLabel: text('同时自动压缩会话上限（填 0 关闭）', 'Max auto-compact sessions (0 for off)'), testId: 'agy-cache-hot-compact-max-sessions',
        onCommit: raw => { const v = parseCompactSessions(raw); if (v !== curCompactSessions) void env.change({ cacheHotCompactMaxSessions: v }); return String(v); }
      }) }));
  }

  function renderBarSettings(kit, ctx) {
    const { R, h, t, text, settingsSection, toggle, labelWithTip, renderNumBox, options, isFilteringAll, env, UP, Select } = ctx;
    const curAutoCompact = options.autoCompactTokens ?? 0;
    return h(R.Fragment, null,
      settingsSection(text('输入框底栏指标', 'Composer status bar'), h(TP, null,
        toggle('contextRing', '上下文圆环', text('在输入框下方显示上下文占用圆环与拆解浮窗。', 'Show context usage ring and breakdown popover.')),
        !bus?.getService?.('model-auto-compact') && h(UP, { label: labelWithTip(text('自动压缩阈值', 'Auto-compact at'), text('上下文达到该长度时在当前回复结束后自动执行 /compact（1 至 2000k，支持 200 / 200k / 50%；填 0 关闭）。', 'Auto-run /compact when context reaches this size after a turn ends (1–2000k; 0 disables).')), description: text('保留原有阈值。安装元素周期模型台后，可按模型单独设置。', 'Your existing threshold is preserved. Install Periodic Model Matrix for per-model rules.'), 'data-testid': 'agy-setting-row-autoCompactTokens', rightElement: renderNumBox({
          keyId: 'autoCompactTok', displayVal: fmtK(curAutoCompact), placeholder: '0', unit: curAutoCompact === 0 ? text('k (已关)', 'k (Off)') : 'k',
          ariaLabel: text('自动压缩阈值 (k Tokens，填 0 关闭)', 'Auto-compact threshold (k tokens, 0 for off)'), testId: 'agy-auto-compact-tokens-setting',
          onCommit: raw => { const parsed = parseAutoCompactTokens(raw, env.state()?.contextWindow?.maxTokens); const v = parsed == null ? curAutoCompact : parsed; if (v !== curAutoCompact) void env.change({ autoCompactTokens: v }); return fmtK(v); }
        }) }),
        toggle('speedStats', text('速度与统计', 'Speed & statistics'), text('在输入框下方显示生成速度码表与会话统计。', 'Show generation speed dial and session stats.')),
        toggle('quotaResetNotices', text('额度重置公告', 'Quota reset notices'), text('打开额度浮窗时，最多每小时向第三方 Gemini Resets 查询一次。不会发送账号或会话内容。', 'When you open the quota popover, check Gemini Resets at most once an hour. No account or conversation data is sent.')),
        toggle('composerQuota', text('输入框额度指示器', 'Composer quota indicator'), text('紧邻模型选择器显示额度圆环与波浪进度浮窗。', 'Show quota ring next to model selector with wavy breakdown popover.')),
        (options.composerQuota || isFilteringAll) && h(UP, { label: text('输入框额度周期', 'Composer quota window'), description: text('自动模式取 5 小时与周限额中较低一项。', 'Auto tracks the lower of 5-hour and weekly limits.'), 'data-testid': 'agy-setting-row-composerQuotaWindow', rightElement: h(Select, { value: options.composerQuotaWindow || 'auto', onChange: composerQuotaWindow => { void env.change({ composerQuotaWindow }); }, label: text('输入框额度周期', 'Composer quota window'), testId: 'agy-composer-quota-window', items: [['auto', text('自动（较低项）', 'Auto (lower)')], ['5h', text('5 小时限额', '5-hour limit')], ['weekly', text('周限额', 'Weekly limit')], ['both', text('5 小时 + 周限额（双环）', '5h + Weekly (dual ring)')]] }) }),
        h(UP, { label: text('底栏指标样式', 'Composer indicator style'), description: text('语义彩色或低干扰静谧灰单色。', 'Semantic status colors or quiet monochrome gray.'), 'data-testid': 'agy-setting-row-composerIndicatorTone', rightElement: h(Select, { value: options.composerIndicatorTone || 'semantic', onChange: composerIndicatorTone => { void env.change({ composerIndicatorTone }); }, label: text('底栏指标样式', 'Composer indicator style'), testId: 'agy-composer-indicator-tone', items: [['semantic', text('语义彩色', 'Semantic color')], ['muted', text('静谧灰', 'Quiet muted')]] }) }),
        toggle('composerIndicatorCompact', text('底栏仅显示图标', 'Icon-only composer indicators'), text('隐藏底栏内联数字，悬停或点击仍可看完整明细。', 'Hide inline numbers while keeping hover and click popovers.')))),
      settingsSection(text('卡住、额度与报错提醒', 'Stall, quota & error alerts'), h(TP, null,
        h(UP, { label: text('任务卡住提示', 'Stall hint'), description: text('任务运行中超过这么久没有新步骤，就在输入框下方亮起提示（只提醒，不会自动重发）。', 'Light a composer hint when a running task makes no progress for this long (hint only, nothing is re-sent).'), 'data-testid': 'agy-setting-row-stallHintMinutes', rightElement: h(Select, { value: options.stallHintMinutes ?? 5, onChange: v => { void env.change({ stallHintMinutes: Number(v) }); }, label: text('任务卡住提示', 'Stall hint'), testId: 'agy-stall-hint-minutes', items: [[0, text('关闭', 'Off')], [3, text('3 分钟', '3 min')], [5, text('5 分钟', '5 min')], [10, text('10 分钟', '10 min')], [20, text('20 分钟', '20 min')]] }) }),
        h(UP, { label: text('低额度提醒', 'Low quota alert'), description: text('任一额度池低于这个比例时弹出提醒，每个重置周期只提醒一次。', 'Alert when any quota pool drops below this share, once per reset cycle.'), 'data-testid': 'agy-setting-row-lowQuotaAlertPercent', rightElement: h(Select, { value: options.lowQuotaAlertPercent ?? 20, onChange: v => { void env.change({ lowQuotaAlertPercent: Number(v) }); }, label: text('低额度提醒', 'Low quota alert'), testId: 'agy-low-quota-percent', items: [[0, text('关闭', 'Off')], [10, '10%'], [20, '20%'], [30, '30%']] }) }),
        toggle('errorExplain', text('报错中文解释', 'Explain errors'), text('当前会话报错时弹出中文提示：是哪类问题、该怎么办。', 'When the current chat errors, show what kind of problem it is and what to do.')))),
      settingsSection(text('统计口径与概览面板', 'Metrics & overview panel'), h(TP, null,
        h(UP, { label: text('概览默认时间范围', 'Default Overview range'), description: text('打开「概览」页时默认选中的时间范围。', 'Default time range selected on the Overview tab.'), 'data-testid': 'agy-setting-row-overviewRange', rightElement: h(Select, { value: options.overviewRange || 'weeklyQuota', onChange: overviewRange => { void env.change({ overviewRange }); }, label: text('概览默认时间范围', 'Default Overview range'), testId: 'agy-overview-range', items: [['weeklyQuota', text('本轮周限额内用量', 'Current weekly quota')], ['today', text('今天', 'Today')], ['24h', text('最近 24 小时', 'Last 24 hours')], ['yesterday', text('昨天', 'Yesterday')], ['week', text('本周', 'This week')], ['month', text('本月', 'This month')], ['30d', text('最近 30 天', 'Last 30 days')], ['all', text('全部时间', 'All time')]] }) }),
        h(UP, { label: text('Token 计数单位', 'Token unit'), description: text('国际 K / M 或中文万 / 亿缩写。', 'Abbreviate counts as K / M or Chinese 万 / 亿.'), 'data-testid': 'agy-setting-row-tokenUnit', rightElement: h(Select, { value: options.tokenUnit || 'compact', onChange: tokenUnit => { void env.change({ tokenUnit }); }, label: text('Token 计数单位', 'Token unit'), testId: 'agy-token-unit', items: [['compact', text('国际（K / M）', 'International (K / M)')], ['zh', text('中文（万 / 亿）', 'Chinese (万 / 亿)')]] }) }),
        h(UP, { label: text('费用显示货币', 'Cost currency'), description: text('人民币按每日汇率换算（单价表仍显示官方美元原价）。', 'CNY converts at daily rate; pricing sheet keeps USD list rates.'), 'data-testid': 'agy-setting-row-currency', rightElement: h(Select, { value: options.currency || 'USD', onChange: currency => { void env.change({ currency }); }, label: text('费用显示货币', 'Cost currency'), testId: 'agy-currency', items: [['USD', text('美元 $', 'USD $')], ['CNY', text('人民币 ¥', 'CNY ¥')]] }) }),
        toggle('progress', '任务进度', text('在右侧对话概览栏展示任务清单与实时阶段。', 'Show checklist progress and live phase in chat Overview.')),
        toggle('overviewQuota', text('概览显示账号额度', 'Show quota in Overview'), text('在右侧对话概览栏底部展示各模型组剩余额度。', 'Show active account remaining quota in chat Overview.')),
        toggle('subagentTelemetry', text('子智能体上下文与统计', 'Subagent context & telemetry'), text('展示各子智能体的模型、上下文占用与费用。', 'Show per-subagent model, context usage, and cost.')),
        toggle('timing', '每轮用时', text('在每轮已完成回复顶部显示总耗时。', 'Display completion duration atop each finished turn.')),
        toggle('toolDetails', '点击用时展开工具', text('点击每轮用时标签展开或收起工具调用详情。', 'Click turn duration label to toggle tool details.')))));
  }

  function renderCacheSettings(kit, ctx) {
    const { R, h, t, text, settingsSection, toggle, options, isFilteringAll, env, labelWithTip, renderNumBox, UP, Select } = ctx;
    return h(R.Fragment, null,
      settingsSection(text('隐式缓存与自动保温', 'Implicit cache & keep-alive'), h(TP, null,
        toggle('composerCachePill', text('底栏隐式缓存热度胶囊', 'Composer implicit cache pill'), text('底栏显示各模型实测缓存倒计时、命中率与掉缓存原因，支持一键趁热压缩。', 'Show live cache TTL arc, hit rate, drop diagnostics, and one-click /compact.'), text('云端命中前缀缓存可省约 95% 输入开销并加快首字响应；倒计时按各模型历史请求自动实测校准。', 'Cloud prefix cache hits save ~95% input cost and speed up TTFT; TTLs auto-calibrate per model.')),
        toggle('cacheKeepAlive', text('自动缓存保温与超时趁热压缩', 'Auto cache keep-alive & hot compact'), text('空闲热对话到期前自动无痕续命，续命满上限后按阈值趁热自动 /compact。', 'Ping idle warm chats before expiry and auto-run /compact after max pings.'), text('通过官方客户端发极短指令并立即无痕撤回（不碰草稿、不改文件），优先守护前台对话并错峰排队；命中率低于 50% 自动熔断，剩余额度低于阈值自动暂停。', 'Sends a short ping before expiry and immediately reverts it without touching drafts or files. Trips fuse below 50% hit rate and pauses on low quota.')),
        renderKeepAliveSubwell(ctx))),
      settingsSection(text('图片瘦身与负载预警', 'Image slimming & payload guard'), h(TP, null,
        toggle('imageCompact', text('多图会话瘦身', 'Compact conversation images'), text('等比压缩贴入输入框的图片（不改原文件）。', 'Shrink pasted composer images proportionally without touching originals.')),
        (options.imageCompact !== false || isFilteringAll) && h(UP, { label: text('图片长边像素上限', 'Maximum image edge'), description: text('输入框贴图等比压缩上限，不放大原图。', 'Proportional max edge for pasted images; never upscales.'), 'data-testid': 'agy-setting-row-imageCompactMaxEdge', rightElement: h(Select, { value: options.imageCompactMaxEdge, onChange: edge => { void env.change({ imageCompactMaxEdge: Number(edge) }); }, label: text('图片长边像素上限', 'Maximum image edge'), testId: 'agy-image-compact-max-edge', items: [[1280, '1280 px'], [1568, text('1568 px（推荐）', '1568 px (recommended)')], [2048, '2048 px']] }) }),
        toggle('imageCompactDedupRead', text('拦截未改动图片的重复读取', 'Skip repeated reads of unchanged images'), text('跳过同一检查点内已确认读取成功的未改动 PNG/JPEG。', 'Skip repeated reads of unchanged PNG/JPEG within the same checkpoint.')),
        h(UP, { label: labelWithTip(text('单轮字节负载预警线', 'Request payload warning threshold'), text('按上次压缩检查点后的本地 SQLite 累积负载估算（3 至 20 MiB，默认 6 MiB）。', 'Estimated from local SQLite step payload since last compaction (3–20 MiB).')), description: text('累计负载达标时在输入框提示一键压缩。', 'Warn in composer and offer one-click compaction above this size.'), 'data-testid': 'agy-setting-row-payloadWarnMb', rightElement: h('span', { className: 'pt-search', style: { minWidth: 0, width: 95 } }, h('input', { key: options.payloadWarnMb, type: 'number', min: 3, max: 20, step: 1, defaultValue: options.payloadWarnMb, 'aria-label': text('单轮字节负载预警线（MiB）', 'Request payload warning threshold (MiB)'), onKeyDown: e => { if (e.key === 'Enter') e.currentTarget.blur(); }, onBlur: e => { const el = e.currentTarget, v = el.valueAsNumber; if (!Number.isInteger(v) || v < 3 || v > 20) { el.value = options.payloadWarnMb; return; } if (v !== options.payloadWarnMb) void env.change({ payloadWarnMb: v }); } }), h('span', { className: 'pt-muted' }, 'MiB')) }))));
  }

  if (bus) {
    const disposeTab = bus.registerTab('telemetry', {
      id: 'overview',
      order: 10,
      label: '概览',
      default: true,
      wide: 'overview',
      aliases: ['requests', 'errors', 'quota', 'pricing'],
      needsDashboard: true,
      toolbar: (kit, ctx) => kit.h(kit.Refresh, {
        onClick: () => { void ctx.load(true); },
        busy: ctx.busy,
        testId: 'agy-refresh-dashboard'
      }),
      render: (kit, ctx) => kit.h(getApi(kit).Overview, {
        dashboard: ctx.dashboard,
        active: ctx.active,
        loading: ctx.loading,
        loadError: ctx.loadError,
        jumpTarget: ctx.jump
      })
    });
    const disposeSettings = bus.registerSettingsGroup('telemetry', {
      id: 'settings',
      order: 10,
      groups: [
        { id: 'bar', label: '底栏与概览', render: (kit, ctx) => renderBarSettings(kit, ctx) },
        { id: 'cache', label: '缓存保温与图片瘦身', render: (kit, ctx) => renderCacheSettings(kit, ctx) }
      ],
      aliases: { context: 'cache' }
    });
    bus.track('telemetry', disposeTab);
    bus.track('telemetry', disposeSettings);
  }
})();
