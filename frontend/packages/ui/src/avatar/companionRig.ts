type Obj = Record<string,unknown>;
const obj = (value:unknown):Obj => value && typeof value==='object' && !Array.isArray(value) ? value as Obj : {};
const index = (value:unknown, count:number):value is number =>
  typeof value==='number' && Number.isInteger(value) && value>=0 && value<count;

const parentBones: Record<string,string> = {
  spine:'hips',head:'spine',
  leftUpperArm:'spine',leftLowerArm:'leftUpperArm',leftHand:'leftLowerArm',
  rightUpperArm:'spine',rightLowerArm:'rightUpperArm',rightHand:'rightLowerArm',
  leftUpperLeg:'hips',leftLowerLeg:'leftUpperLeg',leftFoot:'leftLowerLeg',
  rightUpperLeg:'hips',rightLowerLeg:'rightUpperLeg',rightFoot:'rightLowerLeg'
};
const required=['hips',...Object.keys(parentBones)];
export const requiredBones=required.length;

function boneMap(extension:unknown) {
  const human=obj(obj(extension).humanoid).humanBones;
  if (Array.isArray(human)) return new Map(human.map(value=>[obj(value).bone,obj(value).node]));
  return new Map(Object.entries(obj(human)).map(([key,value])=>[key,obj(value).node]));
}

// GLTFLoader is also guarded by avatarResourceUrl. Reject linked assets here
// before creating an object URL so an incomplete clip cannot silently bind.
function checkEmbedded(document:unknown) {
  for (const key of ['buffers','images']) {
    const resources=obj(document)[key];
    if (resources===undefined)continue;
    if (!Array.isArray(resources))throw Error('Invalid resources');
    for (const resource of resources) {
      const uri=obj(resource).uri;
      if (uri!==undefined&&(typeof uri!=='string'||!uri.startsWith('data:')))throw Error('Linked resource');
    }
  }
}

// The VRMA adapter plays the first animation. Require a channel on the source
// skeleton, then AvatarStage checks actual tracks bound to the target rig.
export function checkCompanionClip(document:unknown) {
  checkEmbedded(document);
  const {nodes,extensions,animations}=obj(document);
  const extension=obj(obj(extensions).VRMC_vrm_animation);
  if (extension.specVersion!=='1.0'||!Array.isArray(nodes)||!nodes.length||nodes.length>65536)
    throw Error('Invalid VRMA');
  const bones=boneMap(extension);
  const targets=new Set(bones.values());
  if (!index(bones.get('hips'),nodes.length)||!Array.isArray(animations))throw Error('Missing VRMA skeleton');
  const {channels,samplers}=obj(animations[0]);
  if(!Array.isArray(channels)||!Array.isArray(samplers)||!channels.some(channel=>{
    const {node,path}=obj(obj(channel).target);
    return index(obj(channel).sampler,samplers.length)&&index(node,nodes.length)&&targets.has(node)
      &&(path==='rotation'||(node===bones.get('hips')&&path==='translation'));
  }))throw Error('Missing VRMA bone track');
}

// Inspect structural compatibility only. The VRM loader performs final parsing
// and the Three VRM animation adapter binds actual tracks to the selected rig.
export function checkCompanionRig(document:unknown) {
  checkEmbedded(document);
  const nodes=obj(document).nodes;
  const extensions=obj(obj(document).extensions);
  if (!Array.isArray(nodes)||!nodes.length||nodes.length>65536) throw Error('Invalid nodes');
  const bones=boneMap(extensions.VRMC_vrm??extensions.VRM);
  const links=new Map<number,number>();
  for (const [id,node] of nodes.entries()) {
    const children=obj(node).children;
    if (children===undefined)continue;
    if (!Array.isArray(children))throw Error('Invalid child list');
    for (const child of children) {
      if (!index(child,nodes.length)||links.has(child))throw Error('Invalid parent');
      links.set(child,id);
    }
  }
  const ids=new Map<string,number>();
  for (const name of required) {
    const node=bones.get(name);
    if (!index(node,nodes.length)||!nodes[node])throw Error('Missing bone');
    ids.set(name,node);
  }
  if (new Set(ids.values()).size!==ids.size)throw Error('Duplicated joint');
  for (const [name,id] of ids) {
    const target=ids.get(parentBones[name]);
    let reached=target===undefined;
    let node:number|undefined=id;
    for(let depth=0;node!==undefined;depth++){
      if(depth>nodes.length)throw Error('Cyclic rig');
      node=links.get(node);
      if(node===target)reached=true;
    }
    if(!reached)throw Error('Detached joint');
  }
  return ids.size;
}
