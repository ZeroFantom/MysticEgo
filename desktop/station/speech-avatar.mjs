// Only the owner-launched Audit companion gets this private child-process IPC.
// The rest of the system, including history, never receives speech data.
const motions=new Set(['wave','nod','sit','dance','listen','idle','point','press','crawl','think','stretch','celebrate','shrug']);
const moods=new Set(['happy','neutral','surprised','sad']);
const shapes=['aa','ih','ou','ee','oh'];

// Trusted station renderer reports CSS pixels inside its own content box.
// Never forward a selector, a label or an arbitrary screen location from a model.
export function buttonPosition(point,box,zoom){
  if(!Number.isFinite(point?.x)||!Number.isFinite(point?.y)||!Number.isFinite(zoom)||zoom<=0)return null;
  const x=Math.round(point.x*zoom),y=Math.round(point.y*zoom);
  if(x<=0||x>=box.width||y<=0||y>=box.height)return null;
  return {x:box.x+x,y:box.y+y};
}

export function createSpeechAvatar({account,now=Date.now}){
  let target=null,owner=null,revision=0,aimRevision=0,stream=null,sequence=0;
  function active(generation){
    return Number.isSafeInteger(generation)&&owner===generation&&account()===owner&&
      target?.connected===true&&!target.killed;
  }
  function send(generation,message){
    if(!active(generation))return false;
    try{
      target.send(message,()=>{}); // Exiting companion must not interrupt chat.
      return true;
    }catch{return false}
  }
  function endVoice(){
    if(!stream)return;
    clearTimeout(stream.timer);
    stream=null;
    send(owner,{type:'audit-voice',speech:0,viseme:'aa',speaking:false});
  }
  function stop(){
    revision++;
    endVoice();
    return send(owner,{type:'audit-avatar-stop'});
  }
  function detach(){
    stop();
    target=owner=null;
  }
  function attach(child,generation){
    detach();
    if(!child?.connected||account()!==generation||!Number.isSafeInteger(generation))return;
    target=child;owner=generation;
    child.once('disconnect',()=>{if(child===target)detach()});
  }
  function command(generation,motion,mood,point){
    if(!active(generation)||!moods.has(mood))return {ok:false};
    if(motion==='stop'&&mood==='neutral')return {ok:stop()};
    if(!motions.has(motion))return {ok:false};
    if(point!==undefined){
      if(!['point','press'].includes(motion)||mood!=='neutral'||!Number.isSafeInteger(point?.x)||!Number.isSafeInteger(point?.y))
        return {ok:false};
      const ok=send(generation,{type:'audit-avatar',motion,mood,target:{x:point.x,y:point.y}});
      // A late thought or answer must not interrupt the hand en route to a
      // button. Keep the independent voice stream and its playback ticket.
      if(ok)aimRevision++;
      return {ok};
    }
    return {ok:send(generation,{type:'audit-avatar',motion,mood})};
  }
  function prepareReply(generation){
    if(!active(generation))return;
    const pending=++revision,aim=aimRevision;
    const current=()=>pending===revision&&aim===aimRevision&&active(generation);
    const timer=setTimeout(()=>{
      if(current()&&!stream)command(generation,'think','neutral');
    },850);
    timer.unref();
    return avatar=>{
      clearTimeout(timer);
      if(!current())return;
      endVoice();
      command(generation,motions.has(avatar?.motion)?avatar.motion:'idle',moods.has(avatar?.mood)?avatar.mood:'neutral');
    };
  }
  async function speak(service,generation){
    const pending=revision;
    const data=await service.speak(generation);
    if((!data?.bytes&&data?.system!==true)||pending!==revision||!active(generation))return data;
    endVoice();
    const ticket=++sequence;
    const timer=setTimeout(endVoice,240000);
    timer.unref();
    stream={ticket,timer,last:-Infinity};
    return {...data,playbackTicket:ticket};
  }
  function frame(generation,ticket,level,shape){
    if(!stream||stream.ticket!==ticket||!active(generation))return false;
    if(level===-1&&shape===0){endVoice();return true}
    const time=now();
    if(!Number.isInteger(level)||level<0||level>15||!Number.isInteger(shape)||
      shape<0||shape>=shapes.length||time-stream.last<90)return false;
    stream.last=time;
    return send(generation,{type:'audit-voice',speech:level/15,viseme:shapes[shape],speaking:true});
  }
  return {attach,detach,prepareReply,speak,command,frame,endVoice,stop};
}
