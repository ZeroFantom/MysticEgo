import type {VoiceFrame} from '../../../frontend/packages/ui/src/avatar/avatarFeedback';
import type {AvatarReaction} from '../../../frontend/packages/ui/src/avatar/useAvatarReaction';

export type StationFrame =
  | {type:'audit-avatar';motion:'wave'|'nod'|'sit'|'dance'|'listen'|'idle'|'crawl'|'point'|'press'|'think'|'celebrate'|'shrug'|'stretch';facing?:-1|1;mood:'happy'|'neutral'|'surprised'|'sad'}
  | ({type:'audit-voice'} & VoiceFrame)
  | {type:'audit-avatar-stop'};

// Station owns the audio. Only present the latest gesture and live mouth
// frames. A stop from the station must not cancel an independent local reply.
export function stationPlayback(
  {react,stop}:Pick<AvatarReaction,'react'|'stop'>,
  mouth:(frame:VoiceFrame|null)=>void,
  face?:(direction:-1|1|undefined)=>void
){
  let active=false;
  let timeout:number|undefined;
  function silence(){
    window.clearTimeout(timeout);
    mouth(null);
  }
  function reset(){
    if(!active)return;
    active=false;
    face?.(undefined);
    silence();
    stop();
  }
  function receive(frame:StationFrame){
    if(frame.type==='audit-avatar'){
      // A new gesture may arrive mid-sentence. The station signals speech
      // completion separately and keeps sending visemes until then.
      if(!active)stop();
      active=true;
      face?.(frame.facing);
      react({motion:frame.motion,mood:frame.mood});
    }else if(active&&frame.type==='audit-avatar-stop'){
      reset();
    }else if(active&&frame.type==='audit-voice'){
      if(!frame.speaking){silence();return}
      window.clearTimeout(timeout);
      mouth({speech:frame.speech,viseme:frame.viseme,speaking:true});
      // Don't leave the mouth open on a suspended parent or a missed frame.
      timeout=window.setTimeout(silence,600);
    }
  }
  return {receive,reset};
}
