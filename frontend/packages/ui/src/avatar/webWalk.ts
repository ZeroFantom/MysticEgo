export type WebRail = {left:number;right:number;top:number};
export type WalkState = {x:number; direction:-1|1; phase:'walk'|'bump'|'perch'; elapsed:number};
type Bounds = {left:number;right:number;top:number};

// Positions are in CSS pixels. The edge under the feet is the top of a
// visible panel. When none fits, the lower viewport edge is the fallback.
export function pageRails(view:Bounds & {bottom:number},width:number,height:number,edges:Bounds[]):WebRail[] {
  const rails:WebRail[]=[];
  if(view.right-view.left<width||view.bottom-view.top<height)return rails;
  for(const edge of edges){
    const left=Math.max(view.left,edge.left);
    const right=Math.min(view.right,edge.right)-width;
    const top=edge.top-height*.87;
    if(![left,right,top].every(Number.isFinite)||right-left<32||top<view.top||top+height>view.bottom)continue;
    if(!rails.some(item=>Math.abs(item.top-top)<8&&Math.abs(item.left-left)<8))
      rails.push({left,right,top});
  }
  if(!rails.length)rails.push({left:view.left,right:view.right-width,top:view.bottom-height});
  return rails;
}

export function walkStep(current:WalkState,rail:WebRail,seconds:number):WalkState {
  const dt=Number.isFinite(seconds)?Math.max(0,Math.min(seconds,.08)):0;
  const {left,right}=rail;
  const clamp=(n:number)=>Math.max(left,Math.min(n,right));
  const {direction,phase}=current;
  const elapsed=current.elapsed+dt;
  const x=clamp(current.x);
  if(right-left<20)return {x,direction,phase:'perch',elapsed:0};
  if(phase==='bump'){
    // Recoil only after the impact, with a shorter step on narrow cards.
    const recoil=Math.min((right-left)*.32,26);
    const progress=Math.max(0,Math.min(1,(elapsed-.14)/.46));
    const offset=recoil*Math.sin(progress*Math.PI/2);
    return {x:clamp(direction===1?right-offset:left+offset),direction,
      phase:elapsed>=.7?'perch':'bump',elapsed:elapsed>=.7?0:elapsed};
  }
  if(phase==='perch')return elapsed>=3.4
    ? {x,direction:direction===1?-1:1,phase:'walk',elapsed:0}
    : {x,direction,phase,elapsed};
  const moved=x+direction*dt*58;
  return {x:clamp(moved),direction,phase:moved<=left||moved>=right?'bump':'walk',elapsed:0};
}
