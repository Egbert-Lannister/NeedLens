/* Saved research snapshots drive this view. No demo timer, stage roster, or guessed totals. */
(() => {
'use strict';
const root=document.getElementById('idea-live-engine');
if(!root)return;
const english=document.documentElement.lang==='en';
const t=(zh,en)=>english?en:zh;
const graph=root.querySelector('.ie-graph'),svg=root.querySelector('.ie-links');
const ns='http://www.w3.org/2000/svg',reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
const kindNames={idea:'IDEA',retrieval:t('检索任务','RETRIEVAL'),evidence:t('来源证据','EVIDENCE'),agent:'AGENT',result:t('结论','RESULT')};
const stateNames={queued:t('等待输入','Queued'),running:t('处理中','Processing'),succeeded:t('已完成','Completed'),failed:t('失败','Failed'),retrying:t('重试中','Retrying'),skipped:t('已跳过','Skipped'),paused:t('已暂停','Paused'),waiting:t('等待确认','Awaiting input'),cancelled:t('已取消','Cancelled')};
const runNames={running:t('研究进行中','Research running'),completed:t('研究完成','Research complete'),paused:t('研究已暂停','Research paused'),failed:t('执行中断','Execution interrupted'),cancelled:t('研究已取消','Research cancelled'),clarifying:t('等待补充信息','Awaiting clarification'),awaiting_plan:t('等待确认计划','Awaiting plan approval'),awaiting_approval:t('等待确认报告','Awaiting report approval'),pending:t('等待执行','Queued')};
// Queue health can change without a new run revision or a new graph payload.
// Derive the display from the same localized status as the workspace.
function withExecutionStatus(data){
 if(!data || data.contentBlocked)return data;
 const progress=document.getElementById('research-progress');
 const code=progress?.dataset.statusCode;
 if(!code)return data;
 const title=progress.querySelector('[data-run-status-title]')?.textContent.trim();
 const queued=['offline','degraded','queued'].includes(code);
 const idle=!['running','foreground','completed'].includes(code);
 const status=queued?'queued':code==='cancelled'?'cancelled':code==='interrupted'?'failed':'waiting';
 const nodes=idle?data.nodes.map(node=>
  ['running','retrying'].includes(node.status)
   ?{...node,status,detail:title||stateNames[status]}
   :node):data.nodes;
 return {...data,nodes,executionCode:code,executionTitle:title,idle};
}
function motionStopped(data){
 return document.hidden||['offline','degraded','queued','interrupted','blocked','source_delay','step_limit'].includes(data?.executionCode)||['paused','cancelled','failed'].includes(data?.status);
}
function el(tag,cls,content){const e=document.createElement(tag);if(cls)e.className=cls;if(content!==undefined)e.textContent=content;return e;}
function sv(tag,attrs){const e=document.createElementNS(ns,tag);Object.entries(attrs).forEach(([k,v])=>e.setAttribute(k,v));return e;}
/* Standalone browser function. Inputs use unscaled world coordinates.
 * rectangles may include shadows beyond source/target's actual card bounds.
 * Returns an empty path when a port is covered or no safe route exists.
 */
function routeConnection(source, target, rectangles) {
  const PADDING = 10, CLEARANCE = 0.5, TURN_COST = 22, EPS = 1e-7;
  const valid = r => r && [r.x, r.y, r.w, r.h].every(Number.isFinite) && r.w > 0 && r.h > 0;
  if (!valid(source) || !valid(target)) return '';
  const key = r => String(r.id);
  const byId = new Map();
  for (const r of Array.isArray(rectangles) ? rectangles : []) if (valid(r)) byId.set(key(r), r);
  if (!byId.has(key(source))) byId.set(key(source), source);
  if (!byId.has(key(target))) byId.set(key(target), target);
  // Union endpoint cards with their supplied shadow rectangles.
  for (const endpoint of [source, target]) {
    const r = byId.get(key(endpoint)), x = Math.min(r.x, endpoint.x), y = Math.min(r.y, endpoint.y);
    byId.set(key(endpoint), { id: endpoint.id, x, y,
      w: Math.max(r.x + r.w, endpoint.x + endpoint.w) - x,
      h: Math.max(r.y + r.h, endpoint.y + endpoint.h) - y });
  }
  const obstacles = [...byId.values()].map(r => ({ id: key(r), l: r.x - PADDING,
    t: r.y - PADDING, r: r.x + r.w + PADDING, b: r.y + r.h + PADDING }));
  const sourceObstacle = obstacles.find(r => r.id === key(source));
  const targetObstacle = obstacles.find(r => r.id === key(target));
  const sourcePort = { x: source.x + source.w / 2, y: source.y + source.h };
  const targetPort = { x: target.x + target.w / 2, y: target.y };
  const start = { x: sourcePort.x, y: sourceObstacle.b + CLEARANCE };
  const end = { x: targetPort.x, y: targetObstacle.t - CLEARANCE };
  const inside = (p, r) => p.x > r.l + EPS && p.x < r.r - EPS && p.y > r.t + EPS && p.y < r.b - EPS;
  const equal = (a, b) => Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS;
  const fmt = n => String(Math.round(n * 1000) / 1000);
  const xy = p => fmt(p.x) + ' ' + fmt(p.y);
  const mix = (a, b, t = 0.5) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

  // All routing segments are axis-aligned; boundary contact is allowed.
  function segmentBlocked(a, b, list = obstacles) {
    if (Math.abs(a.x - b.x) < EPS) {
      const low = Math.min(a.y, b.y), high = Math.max(a.y, b.y);
      return list.some(r => a.x > r.l + EPS && a.x < r.r - EPS && high > r.t + EPS && low < r.b - EPS);
    }
    const low = Math.min(a.x, b.x), high = Math.max(a.x, b.x);
    return list.some(r => a.y > r.t + EPS && a.y < r.b - EPS && high > r.l + EPS && low < r.r - EPS);
  }
  // Conservative subdivision tests the actual curve, not its whole bounding box.
  function curveBlocked(a, b, c, d, list = obstacles, depth = 0) {
    const left = Math.min(a.x, b.x, c.x, d.x), right = Math.max(a.x, b.x, c.x, d.x);
    const top = Math.min(a.y, b.y, c.y, d.y), bottom = Math.max(a.y, b.y, c.y, d.y);
    const hits = list.filter(r => right > r.l + EPS && left < r.r - EPS && bottom > r.t + EPS && top < r.b - EPS);
    if (!hits.length) return false;
    if (hits.some(r => inside(a, r) || inside(d, r))) return true;
    if (depth >= 18 || Math.max(right - left, bottom - top) < 0.05) return true;
    const ab = mix(a, b), bc = mix(b, c), cd = mix(c, d), abc = mix(ab, bc), bcd = mix(bc, cd), mid = mix(abc, bcd);
    return curveBlocked(a, ab, abc, mid, hits, depth + 1) || curveBlocked(mid, bcd, cd, d, hits, depth + 1);
  }
  // A stub can leave its own shadow/padding, but cannot cross another card.
  if (segmentBlocked(sourcePort, start, obstacles.filter(r => r.id !== key(source))) ||
      segmentBlocked(end, targetPort, obstacles.filter(r => r.id !== key(target)))) return '';

  // Keep the ordinary connection smooth whenever the real curve is unobstructed.
  const dy = end.y - start.y;
  if (dy > EPS) {
    const handle = Math.min(160, dy * 0.45);
    const c1 = { x: start.x, y: start.y + handle }, c2 = { x: end.x, y: end.y - handle };
    if (!curveBlocked(start, c1, c2, end)) {
      return 'M ' + xy(sourcePort) + ' L ' + xy(start) + ' C ' + xy(c1) + ', ' + xy(c2) + ', ' + xy(end) + ' L ' + xy(targetPort);
    }
  }

  // Sparse coordinate grid: obstacle boundaries, endpoint stubs, and outer lanes.
  const xs = [start.x, end.x], ys = [start.y, end.y];
  for (const r of obstacles) {
    xs.push(r.l - CLEARANCE, r.r + CLEARANCE);
    ys.push(r.t - CLEARANCE, r.b + CLEARANCE);
  }
  xs.push(Math.min(...xs) - 24, Math.max(...xs) + 24);
  ys.push(Math.min(...ys) - 24, Math.max(...ys) + 24);
  const unique = values => [...new Set(values)].sort((a, b) => a - b);
  const X = unique(xs), Y = unique(ys), nx = X.length, count = nx * Y.length;
  const index = p => Y.indexOf(p.y) * nx + X.indexOf(p.x);
  const point = i => ({ x: X[i % nx], y: Y[Math.floor(i / nx)] });
  const startIndex = index(start), endIndex = index(end);
  const pointCache = new Int8Array(count), linkCache = new Int8Array(count * 4);
  function blocked(i) {
    if (!pointCache[i]) pointCache[i] = obstacles.some(r => inside(point(i), r)) ? -1 : 1;
    return pointCache[i] === -1;
  }
  if (blocked(startIndex) || blocked(endIndex)) return '';
  function canConnect(i, j, direction) {
    const cacheKey = i * 4 + direction;
    if (!linkCache[cacheKey]) linkCache[cacheKey] = blocked(j) || segmentBlocked(point(i), point(j)) ? -1 : 1;
    return linkCache[cacheKey] === 1;
  }
  const heap = [];
  function push(entry) {
    heap.push(entry); let i = heap.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (heap[p].f <= entry.f) break; heap[i] = heap[p]; i = p; }
    heap[i] = entry;
  }
  function pop() {
    const first = heap[0], last = heap.pop();
    if (heap.length) {
      let i = 0;
      while (true) {
        let child = i * 2 + 1; if (child >= heap.length) break;
        if (child + 1 < heap.length && heap[child + 1].f < heap[child].f) child++;
        if (heap[child].f >= last.f) break;
        heap[i] = heap[child]; i = child;
      }
      heap[i] = last;
    }
    return first;
  }
  const distances = new Float64Array(count * 2); distances.fill(Infinity);
  const previous = new Int32Array(count * 2); previous.fill(-1);
  // Each vertex has separate horizontal / vertical arrival states.
  const initial = startIndex * 2 + 1;
  distances[initial] = 0; push({ state: initial, g: 0, f: Math.abs(start.x - end.x) + Math.abs(start.y - end.y) });
  let finish = -1;
  while (heap.length) {
    const item = pop(); if (item.g > distances[item.state] + EPS) continue;
    const i = Math.floor(item.state / 2), axis = item.state % 2;
    if (i === endIndex) { finish = item.state; break; }
    const ix = i % nx, iy = Math.floor(i / nx), a = point(i);
    const neighbors = [[ix > 0 ? i - 1 : -1, 0], [ix < nx - 1 ? i + 1 : -1, 0],
      [iy > 0 ? i - nx : -1, 1], [iy < Y.length - 1 ? i + nx : -1, 1]];
    for (let direction = 0; direction < neighbors.length; direction++) {
      const [j, nextAxis] = neighbors[direction];
      if (j < 0 || !canConnect(i, j, direction)) continue;
      const b = point(j), nextState = j * 2 + nextAxis;
      const cost = item.g + Math.abs(a.x - b.x) + Math.abs(a.y - b.y) +
        (nextAxis !== axis ? TURN_COST : 0) + (j === endIndex && nextAxis !== 1 ? TURN_COST : 0);
      if (cost + EPS >= distances[nextState]) continue;
      distances[nextState] = cost; previous[nextState] = item.state;
      push({ state: nextState, g: cost, f: cost + Math.abs(b.x - end.x) + Math.abs(b.y - end.y) });
    }
  }
  if (finish < 0) return '';
  const route = [];
  for (let state = finish; state >= 0; state = previous[state]) route.push(point(Math.floor(state / 2)));
  route.reverse();
  const points = [];
  for (const p of [sourcePort, ...route, targetPort]) {
    if (points.length && equal(points[points.length - 1], p)) continue;
    while (points.length > 1) {
      const a = points[points.length - 2], b = points[points.length - 1];
      const vertical = Math.abs(a.x - b.x) < EPS && Math.abs(b.x - p.x) < EPS && (b.y - a.y) * (p.y - b.y) >= 0;
      const horizontal = Math.abs(a.y - b.y) < EPS && Math.abs(b.y - p.y) < EPS && (b.x - a.x) * (p.x - b.x) >= 0;
      if (!vertical && !horizontal) break;
      points.pop();
    }
    points.push(p);
  }
  // Round only corners whose actual quadratic remains outside all obstacles.
  let d = 'M ' + xy(points[0]);
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1], corner = points[i], b = points[i + 1];
    const incoming = Math.hypot(corner.x - a.x, corner.y - a.y), outgoing = Math.hypot(b.x - corner.x, b.y - corner.y);
    let radius = Math.min(12, incoming / 2, outgoing / 2), before, after;
    while (radius >= 0.375) {
      before = mix(corner, a, radius / incoming); after = mix(corner, b, radius / outgoing);
      const c1 = mix(before, corner, 2 / 3), c2 = mix(after, corner, 2 / 3);
      if (!curveBlocked(before, c1, c2, after)) break;
      radius /= 2;
    }
    if (radius < 0.375) d += ' L ' + xy(corner);
    else d += ' L ' + xy(before) + ' Q ' + xy(corner) + ', ' + xy(after);
  }
  return d + ' L ' + xy(points[points.length - 1]);
}

function createGraphView(){
 let runId=null,nodes=new Map(),edges=new Map(),logs=[],selected=null,paused=false,packets=[],frame=0,lastTime=0,snapshot=null;
 const paths=new Map();
 const viewport=root.querySelector('.ie-viewport'),grid=root.querySelector('.ie-grid'),mini=root.querySelector('.ie-minimap');
 let camera={x:0,y:0,k:1},follow=true,cameraFrame=0,cameraGeneration=0,gesture=null,suppressClickUntil=0,zoomSave=null,scene=null;
 let focusId=null,focusTimer=null,focusGeneration=0,lastFocusAt=0,autoCameraTarget=null;
 const pointers=new Map(),manual=new Map(),motion=new Map(),layouts=Object.create(null);
 const clamp=(v,lo,hi)=>Math.min(hi,Math.max(lo,v));
 function bounds(){const a=[...nodes.values()].filter(n=>Number.isFinite(n.x));if(!a.length)return{x:0,y:0,w:400,h:250};const x=Math.min(...a.map(n=>n.x)),y=Math.min(...a.map(n=>n.y));return{x,y,w:Math.max(...a.map(n=>n.x+n.w))-x,h:Math.max(...a.map(n=>n.y+n.h))-y};}
 function drawMini(){const b=bounds(),s=Math.min(126/(b.w+60),70/(b.h+60)),ox=8+(126-b.w*s)/2,oy=8+(70-b.h*s)/2;mini.replaceChildren();nodes.forEach(n=>{if(!Number.isFinite(n.x))return;mini.append(sv('rect',{x:ox+(n.x-b.x)*s,y:oy+(n.y-b.y)*s,width:n.w*s,height:n.h*s,rx:1,class:'ie-mini-node'+(n.status==='running'?' ie-mini-active':'')}));});mini.append(sv('rect',{x:ox+(-camera.x/camera.k-b.x)*s,y:oy+(-camera.y/camera.k-b.y)*s,width:viewport.clientWidth/camera.k*s,height:viewport.clientHeight/camera.k*s,class:'ie-mini-view'}));}
 function paintCamera(){graph.style.transform=`translate(${camera.x}px,${camera.y}px) scale(${camera.k})`;grid.style.backgroundSize=`${24*camera.k}px ${24*camera.k}px,${120*camera.k}px ${120*camera.k}px,${120*camera.k}px ${120*camera.k}px`;grid.style.backgroundPosition=`${camera.x}px ${camera.y}px`;root.querySelector('[data-zoom-label]').textContent=Math.round(camera.k*100)+'%';root.querySelector('[data-follow]').setAttribute('aria-pressed',String(follow));root.dataset.camera=JSON.stringify(camera);drawMini();}
 function cameraTo(next,smooth=false,duration=420){cancelAnimationFrame(cameraFrame);const token=++cameraGeneration;if(!smooth||reduced){camera={...next};paintCamera();return;}const from={...camera},start=performance.now();const step=now=>{if(token!==cameraGeneration)return;const t=Math.min(1,(now-start)/duration),e=1-Math.pow(1-t,3);camera={x:from.x+(next.x-from.x)*e,y:from.y+(next.y-from.y)*e,k:from.k+(next.k-from.k)*e};paintCamera();if(t<1)cameraFrame=requestAnimationFrame(step);};cameraFrame=requestAnimationFrame(step);}
 function cancelFollow(){clearTimeout(focusTimer);focusTimer=null;focusGeneration++;autoCameraTarget=null;cameraTo(camera);}
 function manualView(){follow=false;cancelFollow();root.querySelector('[data-camera-label]').textContent=t('自由浏览 · 镜头跟随已暂停','Free view · follow paused');paintCamera();}
 function fit(smooth=true){const b=bounds(),k=Math.min((viewport.clientWidth-60)/(b.w+20),(viewport.clientHeight-90)/(b.h+20),1);cameraTo({k,x:(viewport.clientWidth-b.w*k)/2-b.x*k,y:(viewport.clientHeight-b.h*k)/2-b.y*k},smooth);}
 function focusNode(n,smooth=true,force=false){
  if(!n||!Number.isFinite(n.x)||!follow||gesture)return;
  const incoming=[...edges.values()].filter(e=>e.to===n.id).map(e=>nodes.get(e.from)).filter(Boolean),parentIds=new Set(incoming.map(p=>p.id));
  const siblings=[...nodes.values()].filter(p=>p.id!==n.id&&p.kind===n.kind&&['agent','retrieval'].includes(p.kind)&&p.status==='running'&&[...edges.values()].some(e=>e.to===p.id&&parentIds.has(e.from)));
  let context=[n,...incoming,...siblings];
  const box=list=>{const x=Math.min(...list.map(p=>p.x)),y=Math.min(...list.map(p=>p.y));return{x,y,w:Math.max(...list.map(p=>p.x+p.w))-x,h:Math.max(...list.map(p=>p.y+p.h))-y};};
  const vw=viewport.clientWidth,vh=viewport.clientHeight,availableW=vw-(vw<600?36:100),availableH=vh-120;
  let b=box(context),fitK=Math.min(availableW/b.w,availableH/b.h,1);
  if(fitK<.65){context=[n];b=box(context);fitK=Math.min(availableW/b.w,availableH/b.h,1);}
  const k=Math.min(clamp(camera.k,.78,1),fitK),next={k,x:vw/2-(b.x+b.w/2)*k,y:vh*.52-(b.y+b.h/2)*k};
  root.dataset.focusNode=n.id;root.querySelector('[data-camera-label]').textContent=t('镜头跟随 · ','Following · ')+n.label;
  if(smooth&&autoCameraTarget&&Math.abs(autoCameraTarget.x-next.x)<2&&Math.abs(autoCameraTarget.y-next.y)<2&&Math.abs(autoCameraTarget.k-next.k)<.01)return;
  autoCameraTarget=next;cameraTo(next,smooth,680);
 }
 function scheduleFocus(id,immediate=false){
  if(!nodes.has(id))return;focusId=id;clearTimeout(focusTimer);if(!follow||paused||gesture)return;
  const token=++focusGeneration,requestRun=runId;
  const show=()=>{focusTimer=null;if(token!==focusGeneration||requestRun!==runId||paused||!follow||gesture)return;lastFocusAt=performance.now();focusNode(nodes.get(focusId),true,true);};
  if(immediate)show();else focusTimer=setTimeout(show,Math.max(100,360-(performance.now()-lastFocusAt)));
 }
 function beginFollowing(){follow=true;paintCamera();scheduleFocus(focusId||[...nodes.keys()].at(-1),true);}
 function localPoint(e){const r=viewport.getBoundingClientRect();return{x:e.clientX-r.left,y:e.clientY-r.top};}
 function zoom(k,p={x:viewport.clientWidth/2,y:viewport.clientHeight/2}){manualView();k=clamp(k,.25,1.8);const wx=(p.x-camera.x)/camera.k,wy=(p.y-camera.y)/camera.k;cameraTo({k,x:p.x-wx*k,y:p.y-wy*k});clearTimeout(zoomSave);zoomSave=setTimeout(saveSelection,200);}
 function pulse(n,kind){if(!n||paused)return;const c='is-'+kind;n.element.classList.remove(c);void n.element.offsetWidth;n.element.classList.add(c);if(kind!=='processing')n.element.querySelector('.ie-io').textContent=kind==='receiving'?'INPUT RECEIVED':'OUTPUT READY';setTimeout(()=>n.element.classList.remove(c),kind==='processing'?3300:1000);}
 function paintNode(n){n.element.style.transform=`translate(${n.x}px,${n.y}px)`;n.element.dataset.worldX=n.x;n.element.dataset.worldY=n.y;}
 function moveNode(n,x,y,grow=false){cancelAnimationFrame(motion.get(n.id));motion.delete(n.id);n.element.style.opacity='1';n.targetX=x;n.targetY=y;if(gesture?.kind==='node'&&gesture.id===n.id){n.targetX=n.x;n.targetY=n.y;return;}n.x=x;n.y=y;paintNode(n);if(grow&&!paused&&!reduced)n.element.animate([{scale:'.94',opacity:.25},{scale:'1',opacity:1}],{duration:380,easing:'ease-out'});}
 function overlaps(a,b,gap=28){return a.x<b.x+b.w+gap-.01&&a.x+a.w+gap>b.x+.01&&a.y<b.y+b.h+gap-.01&&a.y+a.h+gap>b.y+.01;}
 function freePosition(rect,obstacles,{forward=false,width=1120}={}){
  if(!obstacles.some(b=>overlaps(rect,b)))return{x:rect.x,y:rect.y};
  const xs=new Set([rect.x]),ys=new Set([rect.y]);
  for(const b of obstacles){xs.add(b.x-rect.w-28);xs.add(b.x+b.w+28);ys.add(b.y-rect.h-28);ys.add(b.y+b.h+28);}
  let best=null,cost=Infinity;
  for(const x of xs)for(const y of ys){if(forward&&(x<28||x+rect.w>width-28||y<rect.y))continue;const candidate={...rect,x,y};const distance=(x-rect.x)**2*(forward ? 0.35 : 1)+(y-rect.y)**2;if(distance>=cost||obstacles.some(b=>overlaps(candidate,b)))continue;cost=distance;best={x,y};}
  return best||{x:rect.x,y:Math.max(rect.y,...obstacles.map(b=>b.y+b.h+28))};
 }
 function settleNode(n){if(!n)return;const others=[...nodes.values()].filter(b=>b.id!==n.id&&Number.isFinite(b.x)).map(b=>({x:b.x,y:b.y,w:b.w,h:b.h}));const p=freePosition({x:n.x,y:n.y,w:n.w,h:n.h},others);manual.set(n.id,p);moveNode(n,p.x,p.y);layout();}
 viewport.addEventListener('pointerdown',e=>{if(e.button!==0||pointers.size>=2)return;cancelFollow();const p=localPoint(e);pointers.set(e.pointerId,p);viewport.setPointerCapture(e.pointerId);if(pointers.size===2){manualView();const [a,b]=[...pointers.values()],mid={x:(a.x+b.x)/2,y:(a.y+b.y)/2};gesture={kind:'pinch',distance:Math.hypot(a.x-b.x,a.y-b.y),k:camera.k,world:{x:(mid.x-camera.x)/camera.k,y:(mid.y-camera.y)/camera.k},moved:true};return;}const id=e.target.closest('.ie-node')?.dataset.id,n=nodes.get(id);if(n){cancelAnimationFrame(motion.get(n.id));motion.delete(n.id);n.element.style.opacity='1';}gesture={kind:n?'node':'pan',id,start:p,world:n?{x:n.x,y:n.y}:null,camera:{...camera},moved:false};});
 viewport.addEventListener('pointermove',e=>{if(!pointers.has(e.pointerId)||!gesture)return;const p=localPoint(e);pointers.set(e.pointerId,p);if(pointers.size===2){const [a,b]=[...pointers.values()],mid={x:(a.x+b.x)/2,y:(a.y+b.y)/2},k=clamp(gesture.k*Math.hypot(a.x-b.x,a.y-b.y)/Math.max(1,gesture.distance),.25,1.8);cameraTo({k,x:mid.x-gesture.world.x*k,y:mid.y-gesture.world.y*k});return;}if(gesture.kind==='pinch')return;const dx=p.x-gesture.start.x,dy=p.y-gesture.start.y;if(!gesture.moved&&Math.hypot(dx,dy)<4)return;if(!gesture.moved){manualView();gesture.moved=true;}viewport.classList.add('is-dragging');if(gesture.kind==='node'){const n=nodes.get(gesture.id);if(!n)return;cancelAnimationFrame(motion.get(n.id));motion.delete(n.id);n.x=gesture.world.x+dx/camera.k;n.y=gesture.world.y+dy/camera.k;manual.set(n.id,{x:n.x,y:n.y});n.element.classList.add('is-dragging');paintNode(n);renderLinks();drawMini();}else cameraTo({...camera,x:gesture.camera.x+dx,y:gesture.camera.y+dy});});
 function endPointer(e){if(!pointers.has(e.pointerId))return;pointers.delete(e.pointerId);if(gesture?.moved)suppressClickUntil=performance.now()+400;if(viewport.hasPointerCapture(e.pointerId))viewport.releasePointerCapture(e.pointerId);if(pointers.size){const [p]=pointers.values();gesture={kind:'pan',start:p,camera:{...camera},moved:true};return;}viewport.classList.remove('is-dragging');nodes.forEach(n=>n.element.classList.remove('is-dragging'));const finished=gesture;gesture=null;if(e.type==='pointerup'&&finished?.kind==='node'&&!finished.moved){inspect(finished.id);suppressClickUntil=performance.now()+400;saveSelection();}if(finished?.moved){if(finished.kind==='node')settleNode(nodes.get(finished.id));else layout();saveSelection();}}
 viewport.addEventListener('pointerup',endPointer);viewport.addEventListener('pointercancel',endPointer);
 viewport.addEventListener('click',e=>{if(performance.now()<suppressClickUntil){e.preventDefault();e.stopImmediatePropagation();}},true);
 viewport.addEventListener('wheel',e=>{e.preventDefault();zoom(camera.k*Math.exp(-clamp(e.deltaY,-120,120)*.0025),localPoint(e));},{passive:false});
 root.querySelector('[data-zoom-in]').addEventListener('click',()=>zoom(camera.k*1.2));root.querySelector('[data-zoom-out]').addEventListener('click',()=>zoom(camera.k/1.2));
 root.querySelector('[data-fit]').addEventListener('click',()=>{manualView();fit();setTimeout(saveSelection,450);});
 root.querySelector('[data-follow]').addEventListener('click',()=>{if(follow)manualView();else beginFollowing();setTimeout(saveSelection,750);});
 function restoreLayout(){const state=layouts[scene];if(!state){if(viewport.clientWidth<600){camera.k=.9;focusNode([...nodes.values()].at(-1),false,true);}else fit(false);return;}if(state.camera&&[state.camera.x,state.camera.y,state.camera.k].every(Number.isFinite)){camera={x:state.camera.x,y:state.camera.y,k:clamp(state.camera.k,.25,1.8)};}follow=state.follow!==false;paintCamera();}
 function renderLogs(){
  const holder=root.querySelector('[data-events]');
  const expanded=new Set([...holder.querySelectorAll('details[open]')].map(d=>d.dataset.group));
  const groups=[];
  for(const entry of logs){
   const node=nodes.get(entry.nodeId),last=groups.at(-1);
   const key=node?.activity&&JSON.stringify([node.activity,node.round,node.status]);
   if(key&&last?.key===key)last.entries.push(entry);
   else groups.push({key,entries:[entry],label:node?.activity});
  }
  holder.replaceChildren(...groups.slice(0,4).map(group=>{
   const rows=group.entries.map(l=>{
    const row=el('div','ie-event');row.append(el('time','',String(l.seq).padStart(3,'0')),el('span','',l.text));return row;
   });
   if(rows.length===1)return rows[0];
   const details=el('details','ie-activity-group');
   details.dataset.group=group.entries.at(-1).nodeId;
   details.open=expanded.has(details.dataset.group);
   details.append(el('summary','',group.label+' × '+rows.length),...rows);
   return details;
  }));
 }
 function log(e){
  if(!e.message)return;
  logs.unshift({seq:(logs[0]?.seq||0)+1,text:e.message,nodeId:e.nodeId});logs=logs.slice(0,24);renderLogs();
 }
 function clearInspector(){
  selected=null;
  root.querySelector('[data-inspect-title]').textContent=t('选择节点查看输入与产出','Select a node to inspect its input and output');
  root.querySelector('[data-inspect-in]').textContent='';
  root.querySelector('[data-inspect-out]').textContent='';
  root.querySelector('[data-inspect-basis]').textContent='';
  root.querySelector('[data-inspect-finding]').textContent='';
  root.querySelector('[data-inspect-limits]').textContent='';
  root.querySelector('[data-inspect-original]').replaceChildren();
  const link=root.querySelector('[data-inspect-link]');
  if(link){link.hidden=true;link.removeAttribute('href');}
 }
 function inspect(id){
  const n=nodes.get(id);if(!n)return;
  selected=id;nodes.forEach(v=>v.element.setAttribute('aria-pressed',String(v.id===id)));
  root.querySelector('[data-inspect-title]').textContent=(n.source||kindNames[n.kind]||n.kind)+' · '+n.label;
  const inputs=root.querySelector('[data-inspect-in]');
  inputs.textContent=n.input?t('输入 · ','Input · ')+n.input:'';
  const originals=root.querySelector('[data-inspect-original]');
  originals.replaceChildren();
  const refs=[];
  for(const id of n.originalRefs||[]){
   const item=nodes.get(id);
   if(!item||item.kind!=='evidence'||!id.startsWith('evidence:'))continue;
   refs.push(item.ref);
   const excerpt=el('p','ie-original',t('原文摘录 · ','Original excerpt · ')+item.ref+' · '+(item.snippet||item.label));
   const evidenceId=id.slice('evidence:'.length);
   if(/^[a-zA-Z0-9_-]+$/.test(evidenceId)&&originals.dataset.evidenceBase){
    const button=el('button','',t('定位原文','Locate original'));
    button.type='button';button.dataset.workspaceUrl=originals.dataset.evidenceBase+encodeURIComponent(evidenceId);
    if(n.citationRef===id&&n.basis){
     button.dataset.workspaceQuote=n.basis;
     if(Number.isInteger(n.citationStart))button.dataset.workspaceQuoteStart=String(n.citationStart);
    }
    excerpt.append(' ',button);
   }
   originals.append(excerpt);
  }
  const output=n.output||n.snippet||t('尚未保存产出','No output saved yet');
  const session=n.kind==='agent'&&n.snippet&&n.snippet!==output?n.snippet+' · ':'';
  root.querySelector('[data-inspect-out]').textContent=t('产出摘要 · ','Output summary · ')+session+output;
  root.querySelector('[data-inspect-finding]').textContent=n.finding?t('关联发现 · ','Related finding · ')+n.finding:'';
  root.querySelector('[data-inspect-limits]').textContent=n.limitations?t('限制 · ','Limitations · ')+n.limitations:'';
  const basis=[n.basis,refs.join(', ')].filter(Boolean).join(' · ');
  root.querySelector('[data-inspect-basis]').textContent=t('依据 · ','Basis · ')+(basis||t('未记录可展示的关联依据','No displayable basis recorded'));
  const link=root.querySelector('[data-inspect-link]');
  if(link){link.hidden=true;link.removeAttribute('href');try{const url=new URL(n.url);if(['http:','https:'].includes(url.protocol)){link.href=url.href;link.hidden=false;}}catch(_){}}
 }
 function updateNode(n){
  const b=n.element;
  b.dataset.status=n.status;
  b.toggleAttribute('data-model-turn',Number.isInteger(n.turnNumber));
  b.setAttribute('aria-label',n.label+t('，可拖动，方向键移动节点',', draggable, use arrow keys to move'));
  b.querySelector('.ie-node-title').textContent=n.label;
  const snippet=b.querySelector('.ie-snippet');
  snippet.textContent=n.snippet||'';
  snippet.title=snippet.textContent;
  const state=b.querySelector('.ie-state');
  state.textContent=(n.status==='succeeded'?'✓ ':n.status==='failed'?'! ':n.status==='running'?'◌ ':'')+
   (n.detail||stateNames[n.status]||n.status)+(n.attempt>1?t(' · 尝试 ',' · attempt ')+n.attempt:'');
  state.title=state.textContent;
  if(n.status!=='running')b.classList.remove('is-processing');
  const head=b.querySelector('.ie-node-head');
  head.firstElementChild.textContent=n.source||kindNames[n.kind]||n.kind;
  if(head.children[1])head.children[1].textContent=n.ref||n.id.slice(-8).toUpperCase();
  if(selected===n.id)inspect(n.id);
 }
 function addNode(data){if(nodes.has(data.id))return;const n={status:'queued',attempt:1,...data};const b=el('button','ie-node cursor-interaction');b.type='button';b.dataset.id=n.id;b.dataset.kind=n.kind;b.setAttribute('aria-pressed','false');b.setAttribute('aria-label',n.label+t('，可拖动；方向键移动节点',', draggable; use arrow keys to move'));const head=el('span','ie-node-head');head.append(el('span','',n.source||kindNames[n.kind]||n.kind));if(n.kind!=='idea')head.append(el('span','',n.ref||n.id.slice(-8).toUpperCase()));b.append(head,el('span','ie-node-title'),el('span','ie-snippet'),el('span','ie-state'),el('span','ie-scan'),el('span','ie-pulse'),el('span','ie-io'));if(n.kind==='agent'){const core=el('span','ie-core'),icon=el('i');icon.textContent='◇';icon.setAttribute('aria-hidden','true');core.append(icon);b.append(core);}n.element=b;b.addEventListener('click',()=>{inspect(n.id);saveSelection();});b.addEventListener('keydown',e=>{if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key))return;e.preventDefault();manualView();const step=e.shiftKey?40:10;cancelAnimationFrame(motion.get(n.id));motion.delete(n.id);n.element.style.opacity='1';n.x+=(e.key==='ArrowLeft'?-step:e.key==='ArrowRight'?step:0);n.y+=(e.key==='ArrowUp'?-step:e.key==='ArrowDown'?step:0);manual.set(n.id,{x:n.x,y:n.y});settleNode(n);saveSelection();});nodes.set(n.id,n);graph.append(b);updateNode(n);if(!paused){b.classList.add('is-arriving');setTimeout(()=>b.classList.remove('is-arriving'),550);if(n.status==='running')pulse(n,'processing');} }
 function layout(){
  const width=1120,groups=new Map(),incoming=new Map(),ranks=new Map();
  for(const edge of edges.values())if(nodes.has(edge.from)&&nodes.has(edge.to)){
   if(!incoming.has(edge.to))incoming.set(edge.to,[]);incoming.get(edge.to).push(nodes.get(edge.from));
  }
  const parents=id=>incoming.get(id)||[];
  function depth(id,trail=new Set()){
   if(ranks.has(id))return ranks.get(id);if(trail.has(id))return 0;
   const next=new Set(trail);next.add(id);const list=parents(id);
   // Imported originals have no retrieval parent. Keep these inputs above
   // their consumers without inventing a retrieval edge for them.
   const rank=list.length?1+Math.max(...list.map(n=>depth(n.id,next))):nodes.get(id)?.kind==='evidence'?1:0;
   ranks.set(id,rank);return rank;
  }
  const hasRank=n=>parents(n.id).length||n.kind==='idea'||n.kind==='evidence';
  let maxDepth=0;nodes.forEach(n=>{if(hasRank(n))maxDepth=Math.max(maxDepth,depth(n.id));});
  for(const n of nodes.values()){const rank=hasRank(n)?depth(n.id):maxDepth+1;if(!groups.has(rank))groups.set(rank,[]);groups.get(rank).push(n);}
  let y=40;const ordered=[],plans=new Map(),placed=[],resolved=new Map();
  // Resolve every card's dimensions before choosing positions.
  for(const rank of [...groups.keys()].sort((a,b)=>a-b)){const group=groups.get(rank);for(let offset=0;offset<group.length;offset+=4){const row=group.slice(offset,offset+4),h=row.some(n=>n.kind==='evidence')?154:row.some(n=>n.kind==='agent')?148:126,w=row.length===1?320:236,start=(width-(row.length*w+28*(row.length-1)))/2;row.forEach((n,i)=>{n.w=w;n.h=h;plans.set(n.id,{id:n.id,x:start+i*(w+28),y,w,h});ordered.push(n);});y+=h+70;}}
  // Existing user positions reserve space. Repair conflicting saved positions in stable order.
  for(const n of ordered){const dragging=gesture?.kind==='node'&&gesture.id===n.id,pin=dragging?{x:n.x,y:n.y}:manual.get(n.id);if(!pin)continue;const rect={...plans.get(n.id),...pin},p=dragging||gesture?pin:freePosition(rect,placed);if(!dragging)manual.set(n.id,p);const fixed={...rect,...p};resolved.set(n.id,fixed);placed.push(fixed);}
  for(const n of ordered){if(resolved.has(n.id))continue;const rect={...plans.get(n.id)};for(const parent of parents(n.id)){const p=resolved.get(parent.id);if(p)rect.y=Math.max(rect.y,p.y+p.h+70);}const position=freePosition(rect,placed,{forward:true,width});const fixed={...rect,...position};resolved.set(n.id,fixed);placed.push(fixed);}
  // Commit together: no old card slides through the space being given to a new card.
  for(const n of ordered){const p=resolved.get(n.id);n.element.style.width=n.w+'px';n.element.style.height=n.h+'px';const grow=!n.hasGrown;n.hasGrown=true;moveNode(n,p.x,p.y,grow);}
  const height=Math.max(240,...placed.map(p=>p.y+p.h+70));graph.style.height=height+'px';svg.setAttribute('viewBox',`0 0 ${width} ${height}`);svg.style.height=height+'px';renderLinks();drawMini();
 }
 function connectionPath(a,b){
  const obstacles=[...nodes.values()].map(n=>({id:n.id,x:n.x,y:n.y,w:n.w+(n.kind==='evidence'?6:0),h:n.h+(n.kind==='evidence'?7:0)}));
  return routeConnection(a,b,obstacles);
 }
 function renderLinks(){for(const e of edges.values()){const a=nodes.get(e.from),b=nodes.get(e.to);if(!a||!b||!Number.isFinite(a.x)||!Number.isFinite(b.x))continue;let p=paths.get(e.id);if(!p){p=sv('path',{class:'ie-link','data-relation':e.relation||'data','data-edge':e.id});svg.prepend(p);paths.set(e.id,p);}const d=connectionPath(a,b);p.setAttribute('d',d);p.dataset.routeBlocked=String(!d);p.style.display=d?'':'none';}}
 function status(){
  const list=[...nodes.values()],state=snapshot?.status;
  const visibleEvidence=list.filter(n=>n.kind==='evidence').length,totalEvidence=snapshot?.counts?.evidence;
  root.querySelector('[data-evidence-count]').textContent=Number.isInteger(totalEvidence)&&totalEvidence>visibleEvidence?`${visibleEvidence} / ${totalEvidence}`:visibleEvidence;
  root.querySelector('[data-active-count]').textContent=list.filter(n=>['running','retrying'].includes(n.status)&&n.kind!=='evidence'&&!n.turnNumber).length;
  root.querySelector('[data-run-label]').textContent=snapshot?.executionTitle||runNames[state]||state||t('暂无可读取的进度','No readable progress');
  root.dataset.execution=snapshot?.executionCode||state||'unavailable';
  root.classList.toggle('ie-idle',!!snapshot?.idle);
  root.querySelector('[data-report-state]').textContent=snapshot?.result?t('已有分析结论','Analysis available'):t('等待分析产出','Awaiting analysis');
  root.querySelector('[data-frontier]').textContent=state==='completed'?t('本次研究已结束 · 下方查看证据与报告','Research complete · evidence and report below'):['paused','cancelled','failed'].includes(state)?t('已停止推进 · 保留已保存的流程','Execution stopped · saved progress retained'):state?.startsWith('awaiting_')||state==='clarifying'?t('等待你的确认或补充','Waiting for your input or approval'):t('新任务与证据保存后自动出现','New saved tasks and evidence appear automatically');
  if(snapshot?.idle&&snapshot.executionTitle)root.querySelector('[data-frontier]').textContent=snapshot.executionTitle;
  if(snapshot?.contentBlocked){root.querySelector('[data-run-label]').textContent=t('来源内容不可用','Source content unavailable');root.querySelector('[data-frontier]').textContent=t('相关证据和分析已从画布移除','Related evidence and analysis removed from the canvas');}root.dataset.runState=state||'unavailable';
 }
 function tick(now){const dt=lastTime?Math.min(60,now-lastTime):0;lastTime=now;if(!paused)packets.forEach(p=>p.t+=dt);packets=packets.filter(p=>{const path=paths.get(p.edgeId);if(!path||!path.getAttribute('d')||p.t>=p.duration){p.dot.remove();p.tail.remove();p.halo.remove();p.label.remove();p.sparks.forEach(s=>s.remove());if(path){if(!packets.some(q=>q!==p&&q.edgeId===p.edgeId&&q.t<q.duration))path.classList.remove('is-transfer');const target=nodes.get(edges.get(p.edgeId)?.to);pulse(target,'receiving');if(target?.status==='running')pulse(target,'processing');}return false;}const len=path.getTotalLength(),dist=len*Math.max(0,p.t/p.duration),pt=path.getPointAtLength(dist);p.dot.setAttribute('cx',pt.x);p.dot.setAttribute('cy',pt.y);p.label.setAttribute('x',pt.x+10);p.label.setAttribute('y',pt.y-9);[p.tail,p.halo].forEach(mark=>{mark.setAttribute('d',path.getAttribute('d'));mark.setAttribute('stroke-dasharray',`30 ${len+30}`);mark.setAttribute('stroke-dashoffset',String(30-dist));});p.sparks.forEach((s,i)=>{const at=path.getPointAtLength(Math.max(0,dist-(i+1)*11));s.setAttribute('cx',at.x);s.setAttribute('cy',at.y);});return true;});if(packets.length&&!paused)frame=requestAnimationFrame(tick);else{frame=0;lastTime=0;}}
 function transfer(p){const path=paths.get(p.edgeId);if(!path||!path.getAttribute('d')||paused)return;path.classList.add('is-transfer');pulse(nodes.get(edges.get(p.edgeId)?.from),'outputting');if(reduced){pulse(nodes.get(edges.get(p.edgeId)?.to),'receiving');setTimeout(()=>path.classList.remove('is-transfer'),500);return;}const tail=sv('path',{class:'ie-beam'}),halo=sv('path',{class:'ie-beam-halo'}),dot=sv('circle',{class:'ie-packet',r:4}),label=sv('text',{class:'ie-packet-label'}),sparks=[0,1,2].map(i=>sv('circle',{class:'ie-packet',r:2.5-i*.5,opacity:.65-i*.15}));label.textContent=p.label||'DATA';const pt=path.getPointAtLength(0);[dot,...sparks].forEach(s=>{s.setAttribute('cx',pt.x);s.setAttribute('cy',pt.y);});label.setAttribute('x',pt.x+10);label.setAttribute('y',pt.y-9);svg.append(halo,tail,...sparks,dot,label);packets.push({edgeId:p.edgeId,dot,tail,halo,sparks,label,t:0,duration:1500});if(!frame&&!paused)frame=requestAnimationFrame(tick);}
 function rememberLayout(){
  if(scene&&nodes.size)layouts[scene]={camera:{...camera},positions:Object.fromEntries([...manual.entries()].slice(0,200)),follow,selected};
 }
 function saveSelection(){
  rememberLayout();
  // Geometry only, tab scoped: evidence and model output are never persisted here.
  try{if(scene&&layouts[scene])sessionStorage.setItem('need2code:canvas:'+scene,JSON.stringify(layouts[scene]));}catch(_){}
 }
 function reset(nextScene){
  cancelFollow();focusId=null;lastFocusAt=0;
  for(const id of pointers.keys())if(viewport.hasPointerCapture(id))viewport.releasePointerCapture(id);
  pointers.clear();gesture=null;viewport.classList.remove('is-dragging');
  saveSelection();cancelAnimationFrame(frame);motion.forEach(cancelAnimationFrame);motion.clear();
  frame=0;packets=[];lastTime=0;nodes.forEach(n=>n.element.remove());nodes.clear();edges.clear();paths.clear();svg.replaceChildren();logs=[];
  manual.clear();scene=nextScene;
  try{if(scene&&!layouts[scene])layouts[scene]=JSON.parse(sessionStorage.getItem('need2code:canvas:'+scene)||'null');}catch(_){}
  const state=layouts[scene];
  for(const [id,p] of Object.entries(state?.positions||{}))if(Number.isFinite(p.x)&&Number.isFinite(p.y))manual.set(id,p);
  camera=state?.camera&&[state.camera.x,state.camera.y,state.camera.k].every(Number.isFinite)?{...state.camera}:{x:viewport.clientWidth/2-560,y:40,k:1};
  camera.k=clamp(camera.k,.1,1.8);follow=state?.follow!==false;
  root.querySelector('[data-events]').replaceChildren();clearInspector();paintCamera();
 }
 function applySnapshot(data){
  if(!data||!Array.isArray(data.nodes)||!Array.isArray(data.edges)){
   reset(null);snapshot=null;runId=null;status();return;
  }
  const key=data.runId+':'+data.revision,initial=scene!==key;
  if(initial)reset(key);
  runId=data.runId;snapshot=data;
  paused=motionStopped(data);
  viewport.classList.toggle('ie-paused',paused);
  const incoming=new Map(data.nodes.map(n=>[n.id,n])),changed=[],added=[],newEdges=[];
  let layoutChanged=initial;
  for(const [id,n] of nodes)if(!incoming.has(id)){layoutChanged=true;n.element.remove();nodes.delete(id);manual.delete(id);if(selected===id)clearInspector();logs=logs.filter(l=>l.nodeId!==id);}
  for(const dataNode of incoming.values()){
   const n=nodes.get(dataNode.id),signature=JSON.stringify(dataNode);
   if(!n){layoutChanged=true;addNode(dataNode);nodes.get(dataNode.id).signature=signature;nodes.get(dataNode.id).dataKeys=Object.keys(dataNode);added.push(dataNode.id);}
   else if(n.signature!==signature){if(n.kind!==dataNode.kind)layoutChanged=true;logs=logs.filter(l=>l.nodeId!==n.id);for(const key of n.dataKeys||[])if(!Object.hasOwn(dataNode,key))delete n[key];Object.assign(n,{attempt:1,status:'queued'},dataNode);n.dataKeys=Object.keys(dataNode);n.signature=signature;updateNode(n);changed.push(n.id);}
  }
  const nextEdges=new Map(data.edges.filter(e=>nodes.has(e.from)&&nodes.has(e.to)).map(e=>[e.id,e]));
  for(const [id,path] of paths)if(!nextEdges.has(id)){path.remove();paths.delete(id);}
  for(const [id,edge] of nextEdges)if(!edges.has(id))newEdges.push(edge);
  if(JSON.stringify([...edges.values()])!==JSON.stringify([...nextEdges.values()]))layoutChanged=true;
  edges=nextEdges;
  // Reconcile the whole saved snapshot atomically, then route once.
  if(layoutChanged)layout();else drawMini();
  status();renderLogs();
  const relevant=[...added,...changed];
  if(initial){
   restoreLayout();const saved=layouts[scene];if(saved?.selected)inspect(saved.selected);
   log({seq:1,message:t('已载入保存的研究进度','Saved research progress loaded')});
   for(const id of added.filter(id=>nodes.get(id)?.activity).slice(-12)){
    const n=nodes.get(id);log({nodeId:id,message:n.label+' · '+(n.detail||stateNames[n.status]||n.status)});
   }
  }else{
   for(const id of relevant.slice(-4)){const n=nodes.get(id);log({seq:logs.length+1,nodeId:id,message:n.label+' · '+(n.detail||stateNames[n.status]||n.status)});if(n.status==='running')pulse(n,'processing');else if(n.status==='succeeded')pulse(n,'outputting');}
   const transfers=new Map(newEdges.map(e=>[e.id,e]));
   for(const e of edges.values())if(changed.includes(e.to)&&nodes.get(e.to)?.status==='succeeded')transfers.set(e.id,e);
   for(const e of [...transfers.values()].slice(-24))transfer({edgeId:e.id,label:e.label||'DATA'});
  }
  // Only new facts move the camera. Identical polling responses leave it alone.
  const candidates=initial?[...nodes.keys()]:relevant;
  const focus=candidates.findLast(id=>nodes.get(id)?.kind==='result'||id==='agent:wait')||
   candidates.findLast(id=>nodes.get(id)?.turnNumber&&nodes.get(id)?.status==='running')||
   candidates.findLast(id=>nodes.get(id)?.status==='running')||added.at(-1)||candidates.at(-1);
  if(focus){
   focusId=focus;
   if(initial&&!layouts[scene])focusNode(nodes.get(focus),false);
   else if(!initial)scheduleFocus(focus);
  }
  if(selected)inspect(selected);
  if(paused){
   cancelFollow();
   if(!document.hidden&&!initial&&focus==='agent:wait')focusNode(nodes.get(focus),true);
  }
  root.dataset.revision=String(data.revision);root.dataset.updatedAt=data.updatedAt||'';
 }
 new ResizeObserver(()=>{paintCamera();if(follow&&!paused)focusNode(nodes.get(focusId)||[...nodes.values()].at(-1),false);}).observe(viewport);
 document.addEventListener('visibilitychange',()=>{
  paused=motionStopped(snapshot);viewport.classList.toggle('ie-paused',paused);
  if(paused){cancelFollow();cancelAnimationFrame(frame);frame=0;lastTime=0;}else{if(packets.length&&!frame)frame=requestAnimationFrame(tick);if(follow)scheduleFocus(focusId,true);}
 });
 window.addEventListener('pagehide',()=>{saveSelection();cancelFollow();cancelAnimationFrame(frame);});
 return{applySnapshot};
}

const view=createGraphView();
function paintResult(data){
 const panel=root.querySelector('[data-result-summary]');if(!panel)return;
 panel.hidden=!data;
 const body=root.querySelector('[data-result-rows]');body.replaceChildren();
 root.querySelector('[data-result-title]').textContent=data?.title||'';
 const score=Number.isFinite(data?.score)?String(data.score)+(data.scoreUnit==='%'?'%':''):'';
 root.querySelector('[data-score]').textContent=score||'—';
 const badge=graph.querySelector('[data-kind="result"] .ie-node-head span:last-child');
 if(badge){
  const label=data?.scoreUnit==='%'?t('证据覆盖率','Evidence coverage'):t('评分','Score');
  badge.textContent=score?label+' '+score:'';
  badge.title=data?.scoreLabel||'';
 }
 root.querySelector('[data-score-label]').textContent=data?.scoreLabel||t('未提供数值评分','No numeric score supplied');
 for(const row of data?.rows||[]){const tr=el('tr');for(const cell of row)tr.append(el('td','',String(cell??'')));body.append(tr);}
}
function sync(){
 const payload=document.getElementById('research-canvas-data');
 try{const data=payload?withExecutionStatus(JSON.parse(payload.textContent)):null;
  const question=root.querySelector('[data-canvas-question]'),round=root.querySelector('[data-canvas-round]');
  function choices(select,items,label){if(!select)return;const value=select.value;select.replaceChildren(new Option(label,''),...items.map(item=>new Option(item.label,item.id)));if(items.some(item=>String(item.id)===value))select.value=value;}
  choices(question,(data?.questions||[]).map(q=>({id:q.id,label:q.question})),t('最近步骤','Recent steps'));
  choices(round,[...new Set((data?.nodes||[]).map(n=>n.round).filter(Number.isInteger))].sort((a,b)=>a-b).map(n=>({id:String(n),label:String(n)})),t('全部已显示轮次','All displayed rounds'));
  let shown=data;
  if(data&&(question?.value||round?.value)){
   const kept=data.nodes.filter(n=>n.kind==='idea'||n.kind==='result'||(!question.value||(n.hypothesisIds||[]).includes(question.value))&&(!round.value||String(n.round)===round.value));
   const ids=new Set(kept.map(n=>n.id));shown={...data,nodes:kept,edges:data.edges.filter(e=>ids.has(e.from)&&ids.has(e.to))};
  }
  const relation=root.querySelector('[data-canvas-relation]')?.value;
  if(shown&&relation)shown={...shown,edges:shown.edges.filter(edge=>(edge.relation||'data')===relation)};
  const omitted=data?.window;
  const note=root.querySelector('[data-canvas-window]');if(note)note.textContent=omitted&&(omitted.omitted_tasks||omitted.omitted_evidence||omitted.earlier_steps)?t('已折叠较早记录；全部材料和持久调查记录可在研究问题视图查看。','Earlier records are folded. Browse all materials and the saved timeline in the questions view.'):'';
  view.applySnapshot(shown);paintResult(data?.result);}catch(error){
  view.applySnapshot(null);paintResult(null);root.querySelector('[data-frontier]').textContent=t('画布数据暂不可用，请刷新进度','Canvas data unavailable. Refresh progress.');
  console.error('Research canvas could not display the saved snapshot',error);
 }
}
root.querySelectorAll('[data-canvas-question], [data-canvas-round], [data-canvas-relation]').forEach(input=>input.addEventListener('change',sync));
window.Need2CodeCanvas={sync};
document.addEventListener('research:updated',sync);
document.addEventListener('research:status',sync);
document.addEventListener('htmx:afterSwap',event=>{if(event.detail?.target?.id==='research-progress')sync();});
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',sync,{once:true});else sync();
})();
