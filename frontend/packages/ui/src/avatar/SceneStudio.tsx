import {useState} from 'react';
import {DimensionScene,type ScenePeer} from '../avatar/DimensionScene';
import {themeNames,objectNames,type Environment,type Theme,type ObjectKind} from '../avatar/dimensionEnvironment';

export function SceneStudio({environment,peers,busy,onSave,onCancel}:{environment:Environment;peers:ScenePeer[];busy:boolean;onSave:(value:Environment)=>void;onCancel:()=>void}){
 const [draft,setDraft]=useState<Environment>(()=>({...environment,objects:environment.objects.map(x=>({...x}))}));
 const [kind,setKind]=useState<ObjectKind>('crystal');
 const conflict=draft.revision!==environment.revision;
 function patch(id:string,change:Partial<Environment['objects'][number]>){setDraft(old=>({...old,objects:old.objects.map(x=>x.id===id?{...x,...change}:x)}))}
 return <div className="stack">
  <h3>Scene Studio</h3><p>Локальный предпросмотр. Участники увидят изменения только после сохранения.</p>
  {conflict&&<p role="alert">Сцена изменилась. Откройте редактор заново, чтобы не перезаписать чужую редакцию.</p>}
  <DimensionScene peers={peers} environment={draft}/>
  <label>Оформление<select value={draft.theme} disabled={busy} onChange={e=>setDraft(old=>({...old,theme:e.target.value as Theme}))}>{Object.entries(themeNames).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
  <div className="row-actions"><label>Предмет<select value={kind} disabled={busy} onChange={e=>setKind(e.target.value as ObjectKind)}>{Object.entries(objectNames).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
   <button className="btn secondary" disabled={busy||draft.objects.length>=12} onClick={()=>setDraft(old=>({...old,objects:[...old.objects,{id:crypto.randomUUID(),kind,x:0,z:0,yaw:0}]}))}>Добавить ({draft.objects.length}/12)</button></div>
  {draft.objects.map((object,i)=><article className="panel stack" key={object.id}>
   <strong>{i+1}. {objectNames[object.kind]}</strong>
   <label>X · {object.x.toFixed(1)}<input type="range" min={-4.5} max={4.5} step={.5} value={object.x} disabled={busy} onChange={e=>patch(object.id,{x:Number(e.target.value)})}/></label>
   <label>Z · {object.z.toFixed(1)}<input type="range" min={-4.5} max={4.5} step={.5} value={object.z} disabled={busy} onChange={e=>patch(object.id,{z:Number(e.target.value)})}/></label>
   <label>Поворот · {object.yaw}°<input type="range" min={0} max={315} step={45} value={object.yaw} disabled={busy} onChange={e=>patch(object.id,{yaw:Number(e.target.value)})}/></label>
   <button className="btn secondary" disabled={busy} onClick={()=>setDraft(old=>({...old,objects:old.objects.filter(x=>x.id!==object.id)}))}>Удалить предмет</button>
  </article>)}
  <div className="row-actions"><button className="btn" disabled={busy||conflict} onClick={()=>onSave(draft)}>Сохранить сцену</button><button className="btn secondary" disabled={busy} onClick={onCancel}>Отмена</button></div>
  <small>Декоративные объекты пока не имеют коллизий и действий. Личные модели и сторонние ассеты не загружаются.</small>
 </div>;
}
