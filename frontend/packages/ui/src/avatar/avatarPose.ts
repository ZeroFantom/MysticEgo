import type {DanceStyle} from './danceClock';
import type {AvatarMotion} from './AvatarStage';

import {gesturePose,gestureDurations,type Details,type Facing,type Gesture,type Proportions} from './avatarGestures.ts';

export type Angles = [number, number, number];
export type LegLengths = {thigh: number; shin: number; hipWidth?: number};
export const defaultLeg: LegLengths = {thigh: .36, shin: .35};
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const unit = (value: number) => clamp(Number.isFinite(value) ? value : 0, 0, 1);
const acos = (n: number) => Math.acos(clamp(n, -1, 1));
const turn = Math.PI * 2;

export function transitionWeight(elapsed: number, motion: AvatarMotion) {
  const duration = motion === 'crawl' ? .42 : motion === 'bump' ? .09 : motion === 'sit' || motion === 'perch' ? .38 : .23;
  const u = unit(elapsed / duration);
  return u * u * (3 - 2 * u);
}

// The seat is at about 60% of the default viewport. The hip position is measured
// after fitting the actual rig, so shorter models don't hover over a window.
export function seatOffset(hipsY: number) {
  return Number.isFinite(hipsY) ? clamp(.62 - hipsY, -.46, .06) : -.2;
}

// Analytic two-link solution in the sagittal plane. The stance foot stays
// on the floor while the other foot lifts, passes it, then rolls onto its heel.
function step(stride: number, sweep: number, drop: number, leg: LegLengths, strength: number): Angles {
  const {thigh, shin} = leg;
  const reach = thigh + shin;
  const lift = Math.max(0, -sweep) ** 2;
  const down = reach - drop - .16 * reach * lift * strength;
  const forward = .29 * reach * stride * strength;
  const distance = clamp(Math.hypot(down, forward), Math.abs(thigh - shin) + .00001, reach);
  const hip = -Math.atan2(forward, down) - acos((thigh ** 2 + distance ** 2 - shin ** 2) / (2 * thigh * distance));
  const knee = acos((distance ** 2 - thigh ** 2 - shin ** 2) / (2 * thigh * shin));
  return [hip, knee, -hip - knee + (.21 * lift - .06 * stride) * strength];
}

// Choreography in eight-count phrases. Each phrase changes weight transfer,
// foot placement and arm paths together. Blend the final count into the next
// phrase at the same beat phase, including when playback has no audio analyser.
export const danceLoopSeconds=24;
const moves = ['step', 'twist', 'reach', 'knees', 'wave', 'box'] as const;
type DanceMove = typeof moves[number];
const phraseOrder = {
  balanced:[0,1,2,3,4,5,1,4,3,0,5,2,4,0,3,5,2,1],
  calm:[4,1,2,0,4,2,1,4,0,2,1,5],
  lively:[3,0,5,2,3,1,5,3,0,1,5,4],
};

// Distances are fractions of the fitted leg. A four-step figure opens each
// foot outward in turn, holds that contact, then closes in the same order.
const steps = {
  step:  {beats:1, lift:.19, width:.15, stride:-.09, shift:.15},
  twist: {beats:2, lift:.15, width:.09, stride: .11, shift:.13},
  reach: {beats:2, lift:.17, width:.14, stride: .06, shift:.16},
  knees: {beats:1, lift:.27, width:.07, stride: .19, shift:.14},
  wave:  {beats:2, lift:.14, width:.11, stride:-.08, shift:.15},
  box:   {beats:2, lift:.20, width:.12, stride: .16, shift:.13},
} satisfies Record<DanceMove, {beats:number;lift:number;width:number;stride:number;shift:number}>;

const smooth = (t:number) => unit(t) ** 2 * (3 - 2 * unit(t));

function danceLegs(leg:LegLengths, root:{x:number;y:number;z:number;yaw:number},
                   kind:DanceMove, local:number, mirror:number, strength:number) {
  const {thigh,shin}=leg;
  const length=thigh+shin;
  const halfWidth=(leg.hipWidth ?? length*.32)/2;
  const {beats,lift,width,stride}=steps[kind];
  const phase=(local/beats)%4;
  const cos=Math.cos(root.yaw),sin=Math.sin(root.yaw);
  const target=(sign:number)=>{
    const swing=phase-(mirror===sign?1:0);
    const open=smooth(swing)-smooth(swing-2);
    const raised=Math.max(0,-sign*mirror*Math.sin(Math.PI*phase))**2;
    // Invert the pelvis transform before solving. Moving the root alone
    // would drag the supporting foot sideways, especially during a twist.
    const x=sign*(halfWidth+length*width*open*strength)-root.x;
    const z=length*stride*raised*strength-root.z;
    return {x:x*cos-z*sin-sign*halfWidth,z:x*sin+z*cos,lift:length*lift*raised*strength};
  };
  const left=target(1),right=target(-1);
  // Bend a little more when a wide stance would otherwise overextend a leg.
  for(const foot of [left,right]){
    const down=Math.sqrt(Math.max(0,length**2-foot.x**2-foot.z**2));
    root.y=Math.min(root.y,down+foot.lift-length-.003*length*strength);
  }
  const solve=({x,z,lift}:ReturnType<typeof target>):[Angles,Angles,Angles]=>{
    const down=length+root.y-lift;
    const vertical=Math.hypot(down,x);
    const distance=clamp(Math.hypot(vertical,z),Math.abs(thigh-shin)+.00001,length);
    const pitch=-Math.atan2(z,vertical)-acos((thigh**2+distance**2-shin**2)/(2*thigh*distance));
    const knee=acos((distance**2-thigh**2-shin**2)/(2*thigh*shin));
    const roll=Math.atan2(x,down);
    const c=Math.cos(roll),s=Math.sin(roll),p=Math.sin(pitch),q=Math.cos(pitch);
    // Convert Rz(roll) Rx(pitch) to the renderer's XYZ Euler order. Undo
    // the whole chain at the ankle so a planted sole stays level and still.
    return [
      [Math.atan2(c*p,q),Math.asin(s*p),Math.atan2(s*q,c)],
      [knee,0,0],
      [-pitch-knee+Math.atan2(-s*sin,cos),Math.asin(-c*sin),Math.atan2(-s,c*cos)],
    ];
  };
  const [leftUpperLeg,leftLowerLeg,leftFoot]=solve(left);
  const [rightUpperLeg,rightLowerLeg,rightFoot]=solve(right);
  return {leftUpperLeg,leftLowerLeg,leftFoot,rightUpperLeg,rightLowerLeg,rightFoot};
}

function dancePose(t: number, power: number, beat: number, leg: LegLengths, loop: boolean, style:DanceStyle, gaze?: {x:number;y:number}) {
  const order=phraseOrder[style];
  const count = t * 2;
  const phrase = Math.floor(count / 8);
  const local = count % 8;
  const blend = smooth(local - 7);
  const strength = Math.min(power, 1.15);
  const amount = Math.min(1, power);
  const time = turn * (t % 4);
  const pulse = .5 - .5 * Math.cos(2 * time);
  const accent = .60 * pulse + .40 * unit(beat);
  const wave = Math.sin(time);
  const sway = Math.sin(time / 2);
  const rise = .5 - .5 * Math.cos(time / 2);
  const variation = (index: number) => {
    if(loop)index %= moves.length;
    const kind: DanceMove = moves[order[index % order.length]];
    const mirror = (Math.floor(index / 6) % 2) ? -1 : 1;
    const side = mirror * (steps[kind].beats === 1 ? wave : sway);
    const shift = side * strength;
    const lower = kind === 'box' ? .067 : kind === 'twist' ? .049 : .033;
    const drop = (leg.thigh + leg.shin) * (.018 + lower * accent) * strength;
    const reach = leg.thigh + leg.shin;
    const arms = (sign:number): Angles[] => {
      const lead = sign * mirror;
      const lift = .5 + .5 * lead * Math.sin(time - .35);
      const arc = .5 + .5 * lead * Math.sin(time / 2 - .35);
      let spread:number, pitch:number, elbow:number, curl=0;
      switch (kind) {
        case 'step':
          spread = 1.12 - 1.35 * lift - .24 * accent;
          pitch = -.15 - .22 * lift;
          elbow = .32 + .42 * lift + .28 * accent;
          break;
        case 'twist':
          spread = .96 - .17 * pulse;
          pitch = -.34 - .4 * arc;
          elbow = 1.30 - .34 * arc;
          curl = .30 + .16 * lead * wave;
          break;
        case 'reach':
          spread = .93 - 1.65 * arc;
          pitch = -.16 + .3 * lead * wave;
          elbow = 1.12 - .87 * arc;
          curl = .16 + .22 * arc;
          break;
        case 'knees':
          spread = 1.08 - .32 * lift;
          pitch = -.1 - .85 * lift;
          elbow = .8 + .32 * (1 - lift);
          curl = .12;
          break;
        case 'wave':
          spread = .28 - .79 * rise + .22 * lead * wave;
          pitch = -.12 - .30 * rise;
          elbow = .36 + .28 * arc;
          curl = .28 + .58 * (.5 + .5 * lead * Math.sin(time - .8));
          break;
        case 'box': {
          const jab = Math.max(0, lead * wave) ** 2;
          spread = 1.08 - .32 * jab;
          pitch = -.31 - 1.03 * jab;
          elbow = 1.14 - .94 * jab;
          curl = .56 * (1 - jab);
          break;
        }
      }
      return [[-.07 + (pitch + .07) * amount, 0, -sign * (1.23 + (spread - 1.23) * amount)],
        [0, -sign * (.16 + (elbow - .16) * amount), sign * curl * amount]];
    };
    const [leftArm,leftElbow] = arms(1), [rightArm,rightElbow] = arms(-1);
    const twist = (kind === 'twist' ? .52 : kind === 'box' ? .34 : .12) * shift;
    const lean = (kind === 'reach' || kind === 'wave' ? .23 : .085) * shift;
    const width = reach * steps[kind].shift;
    return {
      kind,mirror,
      root: {x:width*shift,y:-drop,z:kind==='box'?.048*accent*strength:0,yaw:twist,roll:0},
      joints: {
        leftUpperArm:leftArm, rightUpperArm:rightArm,leftLowerArm:leftElbow,rightLowerArm:rightElbow,
        spine:[(.03 + .11*accent)*strength,-.66*twist,lean],
        head:[.09*accent*strength + (gaze?.y??0)*.12, (gaze?.x??0)*.22 + .08*shift,-.64*lean],
      } satisfies Record<string,Angles>,
    };
  };
  const pose=variation(phrase);
  if (blend>0) {
    const next=variation(phrase+1);
    // Keep weight on the current support leg until both feet have landed.
    for(const key of ['y','z','yaw','roll'] as const)
      pose.root[key]+=(next.root[key]-pose.root[key])*blend;
    for(const key of Object.keys(pose.joints) as (keyof typeof pose.joints)[])
      for(let axis=0;axis<3;axis++) pose.joints[key][axis]+=(next.joints[key][axis]-pose.joints[key][axis])*blend;
  }
  const {root,joints,kind,mirror}=pose;
  return {root,joints:{...joints,...danceLegs(leg,root,kind,local,mirror,strength)}};
}

export type BodyPose=Pick<ReturnType<typeof dancePose>,'root'|'joints'>&{detail?:Details};
export type PoseInput = {
  facing?:Facing;
  rig?:Proportions;
  motion: AvatarMotion;
  seconds: number;
  strength: number;
  beat: number;
  loopDance?:boolean;
  style?:DanceStyle;
  leg?: LegLengths;
  seat?: number;
  gaze?: {x: number; y: number};
};

// Radians in a +Z-facing normalized humanoid. The renderer converts the
// rotations to the VRM version's axes before applying them to its rest pose.
export function samplePose({motion, seconds, strength, beat, loopDance=false, style='balanced', leg = defaultLeg, seat = -.2, gaze, rig, facing}: PoseInput):BodyPose {
  const t = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const power = Number.isFinite(strength) ? clamp(strength, 0, 1.3) : 0;
  const active = power > 0;
  const walk = active && motion === 'walk';
  if (active && motion === 'dance') return dancePose(t, power, beat, leg, loopDance, style, gaze);
  const seated = motion === 'sit' || motion === 'perch' || motion === 'listen';
  const lean = active && motion === 'lean';
  const contact = motion === 'bump' && t < .74 ? power * Math.sin(Math.PI * t / .74) : 0;
  const recoil = contact * Math.sin(2.6 * Math.PI * t);
  const flinch = Math.max(0, recoil);
  const breath = Math.sin(1.85 * t) * power;
  const phase = turn * t / 1.08;
  const stride = Math.cos(phase);
  const sweep = Math.sin(phase);
  const drop = walk ? (leg.thigh + leg.shin) * (.009 + .05 * (stride * power) ** 2) : 0;
  const arms = (sign: number): Angles[] => {
    const wave = active && motion === 'wave' && sign < 0;
    const swing = walk ? .34 * stride * sign * power : 0;
    const spread = wave ? -.12 : lean && sign < 0 ? .7 : seated ? 1.34 :
      1.23 - .015 * breath - .52 * flinch;
    const pitch = swing - (seated ? .22 : .07) - .55 * flinch;
    const elbow = wave ? .22 : seated ? .7 : .16 + .58 * flinch - .26 * swing;
    return [[pitch, 0, -sign * spread], [0, -sign * elbow,
      wave ? sign * (1.05 + .32 * Math.sin(t * 7) * power) : seated ? -sign * .5 : 0]];
  };
  const legs = (sign: number): Angles => {
    if (seated) {
      const sway = motion === 'perch' ? sign * Math.sin(t * 3.8) * .25 * power : 0;
      return [-1.46, 1.48 + sway, .08 - .4 * sway];
    }
    if (walk) return step(stride * sign, sweep * sign, drop, leg, power);
    const bend = .39 * flinch;
    return [-bend * .5, bend, -.5 * bend];
  };
  const [leftArm, leftElbow] = arms(1), [rightArm, rightElbow] = arms(-1);
  const [leftHip, leftKnee, leftFoot] = legs(1), [rightHip, rightKnee, rightFoot] = legs(-1);
  const nod = motion === 'nod' ? Math.sin(t * 3) * .15 : motion === 'talk' ? Math.sin(t * 2.3) * .045 : 0;
  const root = {
    x: walk ? .026 * sweep * power : lean ? .105 * power : 0,
    y: seated ? seat : -drop - .042 * flinch,
    z: -.11 * flinch,
    yaw: (walk ? -.095 * stride * power : .025 * breath),
    roll: lean ? -.11 * power : 0,
  };
  const joints = {
    leftUpperArm: leftArm, rightUpperArm: rightArm, leftLowerArm: leftElbow, rightLowerArm: rightElbow,
    leftUpperLeg: [leftHip, 0, 0], rightUpperLeg: [rightHip, 0, 0],
    leftLowerLeg: [leftKnee, 0, 0], rightLowerLeg: [rightKnee, 0, 0],
    leftFoot: [leftFoot, 0, 0], rightFoot: [rightFoot, 0, 0],
    spine: [(seated ? .13 : 0) + .022 * breath - .29 * recoil,
      walk ? .18 * stride * power : 0, lean ? -.1 * power : 0],
    head: [nod * power + .38 * recoil + (gaze?.y ?? 0) * .12,
      (gaze?.x ?? 0) * .22, motion === 'listen' ? .12 : 0],
  } satisfies Record<string, Angles>;
  const pose:BodyPose={root,joints};
  if(active&&Object.hasOwn(gestureDurations,motion))gesturePose(pose,motion as Gesture,t,power,leg,rig,facing);
  return pose;
}
export type PoseBone = keyof ReturnType<typeof samplePose>['joints'];
