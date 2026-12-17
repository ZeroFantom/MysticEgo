import {execFile} from 'node:child_process';

export function supportsRoaming(platform, env) {
  return platform === 'linux' && env.XDG_SESSION_TYPE === 'x11' && /^(unix\/)?(:\d+)(\.\d+)?$/.test(env.DISPLAY ?? '') &&
    (env.XDG_CURRENT_DESKTOP ?? '').toUpperCase().split(':').includes('KDE') &&
    env.MYSTICEGO_PERSONAL_COMPANION === '1' && env.MYSTICEGO_DESKTOP_SCOPE === 'audit' &&
    env.MYSTICEGO_AVATAR_HANDOFF !== '1' && !env.MYSTICEGO_DESKTOP_DEV_URL;
}

// Only the station launcher supplies the exact origin that authenticated the current owner.
export function companionLoginOrigin(env, bundled) {
  const personal = env.MYSTICEGO_PERSONAL_COMPANION === '1' && env.MYSTICEGO_DESKTOP_SCOPE === 'audit' &&
    env.MYSTICEGO_AVATAR_HANDOFF !== '1' && bundled;
  const raw = personal ? env.MYSTICEGO_PERSONAL_AUTH : env.MYSTICEGO_DESKTOP_AUTH_URL || 'http://127.0.0.1:5400';
  const url = new URL(raw);
  const loopback = ['127.0.0.1','localhost','[::1]'].includes(url.hostname);
  if (url.username || url.password || url.hash || url.search || url.pathname !== '/' ||
      !(url.protocol === 'https:' && (personal || loopback) || url.protocol === 'http:' && loopback))
    throw Error('Для входа требуется HTTPS-адрес центра владельца или локальная служба Auth.');
  return url.origin;
}

const clamp = (value, low, high) => Math.min(Math.max(low, high), Math.max(low, value));
const roles = new Set(['button', 'tab', 'menu', 'toolbar']);

export function chooseDestination(snapshot, work, bounds, toDip, index) {
  const right = work.x + work.width - bounds.width;
  const floor = work.y + work.height - bounds.height;
  const options = [];
  // Remain on the current display. Both native rectangles and Electron points have absolute origins.
  for (const element of (snapshot?.status === 'ok' || snapshot?.status === 'partial' ? snapshot.elements ?? [] : [])) {
    if (!roles.has(element?.role) || ![element.x, element.y, element.width, element.height].every(Number.isSafeInteger) ||
        element.width <= 0 || element.height <= 0) continue;
    const center = toDip({x:element.x + Math.floor(element.width / 2), y:element.y});
    if (center.x < work.x || center.x >= work.x + work.width || center.y < work.y || center.y >= work.y + work.height) continue;
    const bottom = toDip({x:element.x, y:element.y + element.height}).y;
    const beside = center.y - bounds.height >= work.y ? center.y - bounds.height : bottom;
    options.push({x:clamp(center.x - Math.floor(bounds.width / 2), work.x, right),
      y:clamp(beside, work.y, floor), kind:'element'});
  }
  if (options.length) return options[index % options.length];
  const frame = activeFrame(snapshot,work,toDip);
  if (frame) {
    const edge = index % 2 ? frame.left : frame.right - bounds.width;
    const y = frame.top - bounds.height >= work.y ? frame.top - bounds.height : frame.bottom;
    return {x:clamp(edge, work.x, right), y:clamp(y, work.y, floor), kind:'window'};
  }
  return {
    x:bounds.x - work.x < (right - work.x) / 2 ? Math.max(work.x, right) : work.x,
    y:Math.max(work.y, floor), kind:'desktop'
  };
}

// X11 reports physical pixels. Convert both corners before intersecting with
// this display's logical work area, including negative multi-monitor origins.
function activeFrame(snapshot, work, toDip) {
  const box = snapshot?.windows?.[0];
  if (!box || !['ok','partial'].includes(snapshot.status) ||
      ![box.x,box.y,box.width,box.height].every(Number.isSafeInteger) || box.width <= 0 || box.height <= 0) return null;
  const start = toDip({x:box.x,y:box.y});
  const end = toDip({x:box.x+box.width,y:box.y+box.height});
  const left = Math.max(work.x,Math.round(start.x)), right = Math.min(work.x+work.width,Math.round(end.x));
  const top = Math.max(work.y,Math.round(start.y)), bottom = Math.min(work.y+work.height,Math.round(end.y));
  return right > left && bottom > top ? {left,right,top,bottom} : null;
}

function bottomStop(display, bounds) {
  const work = display.workArea;
  // Only a reserved strip below the work area is a possible horizontal panel.
  // Never occupy the strip itself or use a side panel as a seat.
  const panel = display.bounds && display.bounds.y + display.bounds.height > work.y + work.height;
  const range = Math.max(0,work.width-bounds.width);
  const x = work.x + Math.round(range * (bounds.x-work.x < range/2 ? .86 : .14));
  return {x,y:work.y+Math.max(0,work.height-bounds.height),kind:panel?'taskbar':'desktop'};
}

function windowSeat(frame, work, bounds, index) {
  if (!frame || frame.right-frame.left < bounds.width) return null;
  // The default seated VRM places the hips about 60% down the transparent canvas.
  const y = frame.top - Math.round(.6*bounds.height);
  if (y < work.y || y + bounds.height > work.y+work.height) return null;
  const x = frame.left + Math.round((frame.right-frame.left-bounds.width) * (index%2 ? .32 : .68));
  return {x,y,kind:'seat'};
}

function destination(data, frame, display, bounds, toDip, index) {
  const round = Math.floor(index / 3);
  const seat = windowSeat(frame,display.workArea,bounds,round);
  if (index % 3 === 0 && seat) return seat;
  if (index % 3 === 1 || !frame && !data?.elements?.length) return bottomStop(display,bounds);
  return chooseDestination(data,display.workArea,bounds,toDip,round + (index%3===2 && !seat ? 1 : 0));
}

// A side impact is measured at the figure's torso, not the transparent
// margin. Approaching a control inside the active window is intentional.
// A route can have at most one recoil. After it we walk parallel to the
// edge, then either reach the seat or stay on the accessible side.
function collision(frame, display, bounds, next, target) {
  if (!frame || target.kind === 'element') return null;
  const work = display.workArea;
  const waist = next.y + Math.round(.6*bounds.height);
  if (waist <= frame.top || waist >= frame.bottom) return null;
  const fromLeft = bounds.x < next.x;
  const offset = Math.round(bounds.width * (fromLeft ? .70 : .30));
  const edge = fromLeft ? frame.left : frame.right;
  const direction = fromLeft ? 1 : -1;
  if ((bounds.x+offset-edge)*direction > 0 || (next.x+offset-edge)*direction <= 0) return null;
  const x = clamp(bounds.x - direction*Math.round(bounds.width*.24),work.x,work.x+work.width-bounds.width);
  const floor = bottomStop(display,bounds);
  const landing = target.kind === 'seat' || floor.y + bounds.height*.60 >= frame.bottom
    ? target : {...floor,x};
  return {x,landing,blocked:landing!==target};
}

// If a window reaches the panel, keep patrolling the free side instead of
// bumping into the same wall once per trip. Recompute on geometry changes.
function sideStop(display,bounds,frame) {
  const work = display.workArea;
  const left = bounds.x + bounds.width/2 < frame.left;
  const low = left ? work.x : Math.ceil(frame.right - bounds.width*.30);
  const high = left ? Math.floor(frame.left - bounds.width*.70) : work.x + work.width - bounds.width;
  const x = bounds.x < (low+high)/2 ? high : low;
  return {...bottomStop(display,bounds),x:clamp(x,work.x,work.x+work.width-bounds.width)};
}

export function stepTowards(bounds, target) {
  const dx = target.x - bounds.x, dy = target.y - bounds.y;
  const length = Math.hypot(dx, dy);
  const step = length > 8 ? 8 / length : 1;
  return {x:Math.round(bounds.x + dx * step), y:Math.round(bounds.y + dy * step)};
}

export function readGeometry(script, signal, figureId) {
  return new Promise(resolve => {
    const args = ['-I', script, '--snapshot'];
    if (figureId !== undefined) args.push(String(figureId));
    execFile('/usr/bin/python3', args, {signal, timeout:2700, maxBuffer:65536}, (error, stdout) => {
      if (error) return resolve(null);
      try { resolve(JSON.parse(stdout)); } catch { resolve(null); }
    });
  });
}

// Only the main process receives the snapshot. The renderer receives animation names.
export function roamingSession({window, screen, snapshot, onMotion, onStatus, move,
  paused = () => false, now = Date.now}) {
  const controller = new AbortController();
  let covered = false, busy = false, nextRead = 0, index = 0, perchUntil = 0;
  let blocked = false, resumeAfter = 0;
  let target, frame, lastDisplay, reaction, lastMotion = '', pendingDrag = false;
  function animate(motion) {
    if (motion !== lastMotion) { lastMotion = motion; onMotion(motion); }
  }
  function replan(keepFrame = false) {
    if (!keepFrame) { frame = null; blocked = false; }
    target = reaction = null;
    nextRead = perchUntil = 0;
  }
  function status() {
    onStatus({element:'Прогулка у элементов окна', window:'Прогулка у границы активного окна',
      seat:'Прогулка у верхнего края окна', taskbar:'Прогулка у нижней панели',
      desktop:'Прогулка по рабочей области'}[target.kind]);
  }
  async function tick() {
    if (controller.signal.aborted || window.isDestroyed()) return;
    if (paused()) { pendingDrag = true; return; }
    if (busy) return;
    busy = true;
    try {
      const bounds = window.getBounds();
      const display = screen.getDisplayMatching(bounds), work = display.workArea;
      const workKey = [display.id, display.scaleFactor, work.x, work.y, work.width, work.height].join(',');
      if (pendingDrag || workKey !== lastDisplay) {
        replan(); pendingDrag = false; lastDisplay = workKey;
      }
      if (now() >= nextRead) {
        const data = await snapshot(controller.signal);
        if (controller.signal.aborted || window.isDestroyed()) return;
        const current = window.getBounds();
        if (paused() || pendingDrag || current.x !== bounds.x || current.y !== bounds.y ||
            current.width !== bounds.width || current.height !== bounds.height) {
          pendingDrag = true;
          return;
        }
        // Keep the resting silhouette stable while the composited alpha
        // mask catches up as a fullscreen foreground window is dismissed.
        if (covered && data?.reason !== 'covered') resumeAfter = now() + 700;
        covered = data?.reason === 'covered';
        if (covered) {
          replan();
          nextRead = now() + 1200;
          onStatus('Фигура за активным окном. Переключите окно или выйдите из полноэкранного режима');
          animate('perch');
          return;
        }
        const dip = point => screen.screenToDipPoint(point);
        const updated = activeFrame(data,work,dip);
        if ((reaction || blocked) && (!updated || !frame || updated.left!==frame.left || updated.right!==frame.right ||
            updated.top!==frame.top || updated.bottom!==frame.bottom)) replan();
        frame = updated;
        if (!reaction) {
          let selected = destination(data,frame,display,bounds,dip,index);
          if (blocked && frame) {
            if (selected.kind === 'seat' || selected.kind === 'element') blocked = false;
            else selected = sideStop(display,bounds,frame);
          }
          // Keep the chosen side until arrival even after crossing the display midpoint.
          if (!target || selected.kind !== target.kind || !['desktop','taskbar'].includes(selected.kind)) target = selected;
          status();
        }
        nextRead = now() + 2400;
      }
      if (covered || !target) return;
      const time = now();
      if (time < resumeAfter) return;
      const at = point => Math.abs(bounds.x-point.x) <= 1 && Math.abs(bounds.y-point.y) <= 1;
      const advance = point => {
        const p = stepTowards(bounds,point);
        move(clamp(p.x,work.x,work.x+work.width-bounds.width),clamp(p.y,work.y,work.y+work.height-bounds.height));
      };
      if (reaction) {
        if (time < reaction.until) {
          if (time >= reaction.start && Math.abs(bounds.x-reaction.x)>1) advance({x:reaction.x,y:bounds.y});
          return;
        }
        if (reaction.corner) {
          if (!at(reaction.corner)) { advance(reaction.corner); animate('walk'); return; }
          reaction.corner = null;
          status();
        }
      }
      if (at(target)) {
        if (!perchUntil) perchUntil = time + (target.kind==='seat'||target.kind==='taskbar' ? 3500 : 1800);
        // A window or control destination aligns the canvas bottom, not the hips.
        animate(target.kind==='taskbar'?'taskbar':target.kind==='seat'?'perch':'idle');
        if (time >= perchUntil) { index++; replan(true); }
      } else {
        perchUntil = 0;
        const hit = !reaction && collision(frame,display,bounds,stepTowards(bounds,target),target);
        if (hit) {
          blocked = hit.blocked;
          target = hit.landing;
          reaction = {x:hit.x, start:time+100, until:time+620, corner:{x:hit.x,y:target.y}};
          onStatus('Прогулка · обхожу край окна');
          animate('bump');
          return;
        }
        advance(target);
        animate('walk');
      }
    } catch {
      onStatus('Геометрия окна недоступна');
      replan();
      nextRead = now() + 2400;
    } finally { busy = false; }
  }
  return {tick,stop:()=>controller.abort()};
}

export function startRoaming(options) {
  const session = roamingSession(options);
  const timer = setInterval(session.tick,50);
  void session.tick();
  return () => { clearInterval(timer); session.stop(); };
}

// Electron work areas and window bounds are already device-independent.
// Map the available travel range, keeping a docked avatar on the same edge.
export function monitorBounds(bounds, from, to) {
  function axis(position, size, start, span, origin, room) {
    const fraction = span > size ? clamp((position-start)/(span-size),0,1) : 0.5;
    return origin + Math.round(fraction * Math.max(0,room-size));
  }
  return {
    x:axis(bounds.x,bounds.width,from.x,from.width,to.x,to.width),
    y:axis(bounds.y,bounds.height,from.y,from.height,to.y,to.height),
    width:Math.min(bounds.width,to.width),height:Math.min(bounds.height,to.height)
  };
}

export function monitorSession({window,screen,allowed,getSaved,setSaved,changed,now=Date.now}) {
  let previous, resumeAt=0, menuOpen=false, revision=0, generation=0;
  const displays=()=>screen.getAllDisplays().filter(d=>d.workArea.width>0 && d.workArea.height>0)
    .sort((a,b)=>a.bounds.x-b.bounds.x || a.bounds.y-b.bounds.y || a.id-b.id);
  const current=()=>screen.getDisplayMatching(window.getBounds());
  const pause=()=>{revision++;resumeAt=now()+650;};
  function move(id) {
    if (!allowed()) return false;
    const source=current(), target=displays().find(d=>d.id===id);
    if (!target || target.id===source.id) return false;
    const bounds=window.getBounds(), saved=getSaved();
    // A user may enter/leave figure mode between the outward trip and return.
    // Never restore the dimensions of the other mode.
    const back=previous?.id===id && Boolean(previous.saved)===Boolean(saved)?previous:null;
    const place=rect=>monitorBounds(rect,source.workArea,target.workArea);
    pause();
    window.setBounds(back?monitorBounds(back.bounds,back.work,target.workArea):place(bounds),false);
    if (saved) setSaved(back?.saved?monitorBounds(back.saved,back.work,target.workArea):place(saved));
    previous={id:source.id,bounds,work:source.workArea,saved};
    changed(true);
    return true;
  }
  function menuMove(id) {
    const session=generation;
    return ()=>session===generation && move(id);
  }
  function options() {
    const items=displays(), source=current();
    return items.map((d,i)=>{
      const dx=d.bounds.x-source.bounds.x, dy=d.bounds.y-source.bounds.y;
      const side=dx<0?'слева':dx>0?'справа':dy<0?'сверху':dy>0?'снизу':'здесь';
      return {id:d.id,dx,label:'Монитор '+(i+1)+' · '+side,enabled:d.id!==source.id,click:menuMove(d.id)};
    });
  }
  const menuItem=({label,click})=>({label,click});
  function actions() {
    const enabled=options().filter(item=>item.enabled);
    const next={label:'Перейти на другой монитор',enabled:enabled.length>0};
    if (enabled.length>1) next.submenu=enabled.map(menuItem);
    else next.click=enabled[0]?.click;
    return [next,...(previous && enabled.some(item=>item.id===previous.id)?
      [{label:'Вернуться на предыдущий монитор',click:menuMove(previous.id)}]:[])];
  }
  function request(action,choose) {
    if (!allowed()) return false;
    if (action==='return') return move(previous?.id);
    const items=options();
    if (Number.isSafeInteger(action) && action>0) return items[action-1]?.click()??false;
    if (action==='left'||action==='right') {
      const side=items.filter(d=>action==='left'?d.dx<0:d.dx>0);
      return side.sort((a,b)=>Math.abs(a.dx)-Math.abs(b.dx))[0]?.click()??false;
    }
    if (action!=='next') return false;
    const choices=items.filter(item=>item.enabled);
    if (choices.length>1) { choose(choices.map(menuItem));return true; }
    return choices[0]?.click()??false;
  }
  function reconnect() {
    if (!allowed()) return;
    const items=displays();
    if (!items.length) return;
    if (!items.some(d=>d.id===previous?.id)) previous=null;
    const target=items.find(d=>d.id===current().id)??items[0];
    const fit=rect=>monitorBounds(rect,target.workArea,target.workArea);
    const bounds=window.getBounds(), next=fit(bounds);
    if (getSaved()) setSaved(fit(getSaved()));
    const moved=Object.keys(next).some(key=>bounds[key]!==next[key]);
    if (moved) {
      pause();window.setBounds(next,false);
    }
    changed(moved);
  }
  return {request,actions,reconnect,reset:()=>{previous=null;menuOpen=false;resumeAt=0;revision++;generation++},
    menu:open=>{menuOpen=open;if (!open) pause()},
    paused:()=>menuOpen || now()<resumeAt,revision:()=>revision};
}
