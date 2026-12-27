import type {Viseme} from '../AvatarStage';

export type MouthPose = Readonly<{viseme: Viseme; speech: number}>;
export const closed: MouthPose = {viseme:'aa',speech:0};

// Rhubarb's nine shapes do not map one-to-one onto VRM's five vowels.
// A and X are rests, the remaining consonants approximate the lip opening.
const shapes = {
  A:closed, B:{viseme:'ih',speech:.28}, C:{viseme:'ee',speech:.62},
  D:{viseme:'aa',speech:.85}, E:{viseme:'oh',speech:.68}, F:{viseme:'ou',speech:.48},
  G:{viseme:'ih',speech:.14}, H:{viseme:'ee',speech:.37}, X:closed,
} as const satisfies Record<string,MouthPose>;
export type MouthCue = Readonly<{start:number;end:number;value:keyof typeof shapes}>;

// Only copy timing and shape. Metadata (including any source paths) stays out of playback.
export function parseMouthCues(input:unknown):MouthCue[] {
  const cues = (input as {mouthCues?:unknown}|null)?.mouthCues;
  if (!Array.isArray(cues) || !cues.length || cues.length>20000) throw Error('mouthCues');
  let previousEnd = 0;
  return cues.map(cue=>{
    const {start,end,value}=cue??{};
    if (!Number.isFinite(start) || !Number.isFinite(end) || start<previousEnd ||
        end<=start || end>3600 || typeof value!=='string' || !Object.hasOwn(shapes,value))
      throw Error('mouthCue');
    previousEnd=end;
    return {start,end,value:value as keyof typeof shapes};
  });
}

// Sample the audio position in seconds. A gap or a seek outside all cues closes the mouth.
export function poseAt(cues:readonly MouthCue[],seconds:number):MouthPose {
  if (!Number.isFinite(seconds)) return closed;
  let low=0, high=cues.length;
  while (low<high) {
    const mid=(low+high)>>>1;
    if (cues[mid].end<=seconds) low=mid+1;
    else high=mid;
  }
  const cue=cues[low];
  return cue && cue.start<=seconds ? shapes[cue.value] : closed;
}

export function textPose(char:string):MouthPose {
  if (!char || /[\s\p{P}мбпmbp]/iu.test(char)) return closed;
  if (/[оёo]/iu.test(char)) return shapes.E;
  if (/[уюuw]/iu.test(char)) return shapes.F;
  if (/[еэée]/iu.test(char)) return shapes.C;
  if (/[ыийi]/iu.test(char)) return {viseme:'ih',speech:.61};
  if (/[аяa]/iu.test(char)) return shapes.D;
  return {viseme:'aa',speech:.21};
}

// Web Speech reports UTF-16 word offsets, not timed phonemes. Estimate only between
// reported anchors, using elapsed playback time instead of counting timer ticks.
export class SpeechClock {
  private text:string;
  private since:number;
  private index=0;
  private pausedAt:number|null=null;
  private msPerChar=68;
  constructor(text:string,now:number) {
    this.text=text;
    this.since=now;
  }
  boundary(index:number,now:number) {
    if (this.pausedAt!==null || !Number.isInteger(index) || index<=this.index || index>=this.text.length) return;
    const observed=(now-this.since)/(index-this.index);
    if (observed>0) this.msPerChar=.6*this.msPerChar+.4*Math.min(180,Math.max(32,observed));
    this.index=index;
    this.since=now;
  }
  pause(now:number) { this.pausedAt??=now; }
  resume(now:number) {
    if (this.pausedAt===null) return;
    this.since+=now-this.pausedAt;
    this.pausedAt=null;
  }
  private position(now:number) {
    return this.index+Math.floor(Math.max(0,(this.pausedAt??now)-this.since)/this.msPerChar);
  }
  ended(now:number) { return this.position(now)>=this.text.length; }
  pose(now:number) { return this.pausedAt===null ? textPose(this.text[this.position(now)]) : closed; }
}
