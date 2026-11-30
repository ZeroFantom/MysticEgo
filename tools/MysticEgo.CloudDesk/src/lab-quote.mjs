// Offline quote-request/review contract. Never authorizes a provider operation.
// Monetary amounts are integer kopecks; no inferred billing units, discounts or free services.
import {presets} from './lab-presets.mjs';
export const MAX_QUOTE_BYTES=128*1024;
export const QUOTE_CATEGORIES=['compute','public-ip','private-network','load-balancer','traffic','storage-backup','other','cleanup-delay'];
export const COST_LABELS={compute:'VPS', 'public-ip':'Публичные IP', 'private-network':'VPC / NAT', 'load-balancer':'Управляемый балансировщик',traffic:'Трафик','storage-backup':'Диски / бэкапы',other:'Прочие доплаты','cleanup-delay':'Резерв при задержке удаления'};
const requireThat=(ok,message)=>{if(!ok)throw Error(message)};
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(v);
const positive=v=>Number.isSafeInteger(v)&&v>0;
const amount=v=>Number.isSafeInteger(v)&&v>=0&&v<=100000000000;
const text=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.length<=max&&!/[\x00-\x1f\x7f]/.test(v);
const time=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
function canonical(value){
 if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
 if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
 return JSON.stringify(value);
}
export function quoteRequest(plan){
 const p=presets.find(x=>x.id===plan?.presetId);
 requireThat(p&&plan.schema===3&&plan.mode==='preview-only'&&plan.provider==='Timeweb Cloud'&&plan.currency==='RUB'&&plan.ttlMinutes===15&&plan.cleanupReserveMinutes===3&&time(plan.createdAt),'Некорректный план.');
 requireThat(Array.isArray(plan.nodes)&&plan.nodes.length===p.nodes.length,'Неполный состав VPS.');
 const nodes=plan.nodes.map((n,i)=>{
  const role=p.nodes[i];
  requireThat(n.id===role.id&&positive(n.presetId)&&positive(n.osId)&&id(n.zone)&&id(n.location)&&positive(n.actualCpu)&&positive(n.actualRam)&&positive(n.actualDisk)&&n.actualCpu>=role.cpu&&n.actualRam>=role.ram&&n.actualDisk>=role.disk,'Несовместимый тариф.');
  return {role:n.id,presetId:n.presetId,osId:n.osId,zone:n.zone,location:n.location,cpu:n.actualCpu,ramMiB:n.actualRam,diskMiB:n.actualDisk};
 });
 const expectedNetworks=[...(!p.distinctLocations?[{id:'core',members:p.nodes.filter(n=>n.group!=='club').map(n=>n.id)}]:[]),...(p.networks??[]).map(n=>({id:n.id,members:n.members}))];
 requireThat(Array.isArray(plan.networks)&&plan.networks.length===expectedNetworks.length,'Неполная топология сети.');
 const networks=plan.networks.map((n,i)=>{
  const expected=expectedNetworks[i];
  requireThat(n.id===expected.id&&n.kind==='private-vpc'&&n.publicIngress===false&&n.zonePolicy==='same-availability-zone'&&canonical(n.members)===canonical(expected.members)&&new Set(n.members.map(role=>nodes.find(r=>r.role===role)?.zone)).size===1,'Несовместимая приватная сеть.');
  return {id:n.id,members:[...n.members],publicIngress:false,zone:nodes.find(r=>r.role===n.members[0]).zone};
 });
 // No automatic public IP allocation or managed load balancer. Their requirements and charges must be explicitly confirmed.
 return {schema:1,mode:'quote-request-only',provider:'Timeweb Cloud',currency:'RUB',presetId:p.id,planCreatedAt:plan.createdAt,ttlMinutes:15,cleanupStartMinute:12,nodes,networks,publicIpPolicy:'not-selected',managedBalancerPolicy:'not-selected',categories:[...QUOTE_CATEGORIES],executionAllowed:false};
}
export function reviewQuote(plan,raw,now=Date.now()){
 requireThat(typeof raw==='string'&&new TextEncoder().encode(raw).length<=MAX_QUOTE_BYTES,'Слишком большой файл сметы.');
 const q=JSON.parse(raw),request=quoteRequest(plan);
 requireThat(q?.schema===1&&q.mode==='manual-provider-quote'&&canonical(q.request)===canonical(request),'Смета не соответствует выбранному плану.');
 requireThat(text(q.reference,200)&&time(q.issuedAt)&&time(q.expiresAt)&&Number.isSafeInteger(now),'Нет ссылки или срока сметы.');
 const issued=Date.parse(q.issuedAt),expires=Date.parse(q.expiresAt);
 requireThat(issued>=Date.parse(request.planCreatedAt)&&issued<=now&&expires>now&&expires>issued&&expires-issued<=24*60*60*1000,'Смета просрочена или имеет неподтверждённый срок.');
 requireThat(Array.isArray(q.lines)&&q.lines.length===QUOTE_CATEGORIES.length,'Требуются все категории расходов.');
 const seen=new Set(),lines=[];
 for(const line of q.lines){
  requireThat(line&&QUOTE_CATEGORIES.includes(line.category)&&!seen.has(line.category)&&amount(line.kopecks)&&text(line.basis,500),'Неопределённая или повторная статья расходов.');
  requireThat(line.category!=='compute'||line.kopecks>0,'Стоимость VPS не подтверждена.');
  seen.add(line.category);lines.push({category:line.category,kopecks:line.kopecks,basis:line.basis});
 }
 const total=lines.reduce((sum,line)=>sum+line.kopecks,0);
 requireThat(amount(q.totalKopecks)&&q.totalKopecks===total,'Итог не совпадает со статьями.');
 return {schema:1,mode:'manual-review-only',trust:'unverified-manual-entry',request,reference:q.reference,issuedAt:q.issuedAt,expiresAt:q.expiresAt,lines,totalKopecks:total,executionAllowed:false,approvalGranted:false};
}
