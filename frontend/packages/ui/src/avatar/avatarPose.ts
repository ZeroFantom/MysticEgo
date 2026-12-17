import type {AvatarMotion} from './AvatarStage';

type Angles = [number, number, number];
export type LegLengths = {thigh: number; shin: number};
export const defaultLeg: LegLengths = {thigh: .36, shin: .35};
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const unit = (value: number) => clamp(Number.isFinite(value) ? value : 0, 0, 1);
const acos = (n: number) => Math.acos(clamp(n, -1, 1));
const turn = Math.PI * 2;

export function transitionWeight(elapsed: number, motion: AvatarMotion) {
  const duration = motion === 'bump' ? .09 : motion === 'sit' || motion === 'perch' ? .38 : .23;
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

export type PoseInput = {
  motion: AvatarMotion;
  seconds: number;
  strength: number;
  beat: number;
  leg?: LegLengths;
  seat?: number;
  gaze?: {x: number; y: number};
};

// Radians in a +Z-facing normalized humanoid. The renderer converts the
// rotations to the VRM version's axes before applying them to its rest pose.
export function samplePose({motion, seconds, strength, beat, leg = defaultLeg, seat = -.2, gaze}: PoseInput) {
  const t = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const power = Number.isFinite(strength) ? clamp(strength, 0, 1.3) : 0;
  const active = power > 0;
  const walk = active && motion === 'walk';
  const dance = active && motion === 'dance';
  const seated = motion === 'sit' || motion === 'perch' || motion === 'listen';
  const lean = active && motion === 'lean';
  const contact = motion === 'bump' && t < .74 ? power * Math.sin(Math.PI * t / .74) : 0;
  const recoil = contact * Math.sin(2.6 * Math.PI * t);
  const flinch = Math.max(0, recoil);
  const breath = Math.sin(1.85 * t) * power;
  const phase = turn * t / 1.08;
  const stride = Math.cos(phase);
  const sweep = Math.sin(phase);
  const side = dance ? Math.sin(turn * t) * power : 0;
  const pulse = dance ? (.45 * (.5 - .5 * Math.cos(2 * turn * t)) + .55 * unit(beat)) * power : 0;
  const drop = walk ? (leg.thigh + leg.shin) * (.009 + .05 * (stride * power) ** 2) : 0;
  const arms = (sign: number): Angles[] => {
    const wave = active && motion === 'wave' && sign < 0;
    const reach = dance ? .5 * (1 + sign * Math.sin(turn * t - .35)) * power : 0;
    const swing = walk ? .34 * stride * sign * power : 0;
    const spread = wave ? -.12 : lean && sign < 0 ? .7 : seated ? 1.34 :
      1.23 - .015 * breath - .52 * flinch - 1.45 * reach - .18 * pulse;
    const pitch = swing - (seated ? .22 : .07) - .55 * flinch - .19 * reach;
    const elbow = wave ? .22 : seated ? .7 : .16 + .58 * flinch + .52 * reach + .29 * pulse - .26 * swing;
    return [[pitch, 0, -sign * spread], [0, -sign * elbow,
      wave ? sign * (1.05 + .32 * Math.sin(t * 7) * power) : seated ? -sign * .5 : 0]];
  };
  const legs = (sign: number): Angles => {
    if (seated) {
      const sway = motion === 'perch' ? sign * Math.sin(t * 3.8) * .25 * power : 0;
      return [-1.46, 1.48 + sway, .08 - .4 * sway];
    }
    if (walk) return step(stride * sign, sweep * sign, drop, leg, power);
    const bend = .5 * pulse + .39 * flinch;
    return [-bend * .5 - .12 * side * sign, bend, -.5 * bend];
  };
  const [leftArm, leftElbow] = arms(1), [rightArm, rightElbow] = arms(-1);
  const [leftHip, leftKnee, leftFoot] = legs(1), [rightHip, rightKnee, rightFoot] = legs(-1);
  const nod = motion === 'nod' ? Math.sin(t * 3) * .15 : motion === 'talk' ? Math.sin(t * 2.3) * .045 : 0;
  const root = {
    x: walk ? .026 * sweep * power : lean ? .105 * power : .065 * side,
    y: seated ? seat : -drop - .046 * pulse - .042 * flinch,
    z: -.11 * flinch,
    yaw: .17 * side + (walk ? -.095 * stride * power : .025 * breath),
    roll: lean ? -.11 * power : .035 * side,
  };
  const joints = {
    leftUpperArm: leftArm, rightUpperArm: rightArm, leftLowerArm: leftElbow, rightLowerArm: rightElbow,
    leftUpperLeg: [leftHip, 0, 0], rightUpperLeg: [rightHip, 0, 0],
    leftLowerLeg: [leftKnee, 0, 0], rightLowerLeg: [rightKnee, 0, 0],
    leftFoot: [leftFoot, 0, 0], rightFoot: [rightFoot, 0, 0],
    spine: [(seated ? .13 : 0) + .022 * breath - .29 * recoil + .09 * pulse,
      walk ? .18 * stride * power : -.16 * side, lean ? -.1 * power : .115 * side],
    head: [nod * power + .38 * recoil + .11 * pulse + (gaze?.y ?? 0) * .12,
      (gaze?.x ?? 0) * .22, motion === 'listen' ? .12 : -.09 * side],
  } satisfies Record<string, Angles>;
  return {root, joints};
}
export type PoseBone = keyof ReturnType<typeof samplePose>['joints'];
