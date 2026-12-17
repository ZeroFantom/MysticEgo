import type {RgbStatus} from '../app/commandWorkspace';
import {Badge} from './primitives';

export function RgbOverview({status}:{status:RgbStatus}){
 return <div className="json-array">
  <div><Badge ok={status.available} text={status.available?'OpenRGB доступен':'OpenRGB недоступен'}/></div>
  {status.reason&&<p className="footnote">{status.reason}</p>}
  {!status.devices.length&&!status.reason&&<p className="footnote">Устройства не найдены.</p>}
  {status.devices.map((d,index)=><div className="json-item" key={index}>
   <strong>{index+1}. {d.name}</strong> · {d.mode}
   {!d.zones.length&&<p className="footnote">Нет зон подсветки</p>}
   {d.zones.map(z=><p className="footnote" key={z.zone}>{z.name} · №{z.zone} · {z.available?'Доступна':'Недоступна'}
    {z.canRestore&&' · Можно восстановить цвет'}{z.reason&&' · '+z.reason}</p>)}
  </div>)}
 </div>;
}

export function RgbControls({status,values,onChange,disabled}:{
 status:RgbStatus;values:Record<string,string>;onChange:(values:Record<string,string>)=>void;disabled:boolean
}){
 const device=status.devices.find(d=>d.device===values.device);
 const zone=device?.zones.find(z=>String(z.zone)===values.zone);
 if(!status.available||!status.installed||!status.devices.some(d=>d.zones.some(z=>z.available)))return <RgbOverview status={status}/>;
 return <>
  <label>Устройство OpenRGB<select required disabled={disabled} value={device?.device??''} onChange={e=>onChange({device:e.target.value})}>
   <option value="">Выберите устройство</option>
   {status.devices.map((d,index)=><option key={index} value={d.device} disabled={!d.zones.some(z=>z.available)}>{index+1}. {d.name} · {d.mode}{!d.zones.some(z=>z.available)&&' · '+(d.zones[0]?.reason||'Нет доступных зон')}</option>)}
  </select></label>
  {device&&(device.zones.length?<label>Зона подсветки<select required disabled={disabled} value={zone?.zone??''} onChange={e=>onChange({device:device.device,zone:e.target.value,color:'#8B5CF6'})}>
   <option value="">Выберите зону</option>
   {device.zones.map(z=><option key={z.zone} value={z.zone} disabled={!z.available}>{z.name} · №{z.zone}{!z.available&&' · '+(z.reason||'Недоступна')}</option>)}
  </select></label>:<p className="footnote">Нет зон подсветки</p>)}
  {zone?.available&&<>
   {zone.canRestore&&<label className="check-row"><input type="checkbox" disabled={disabled} checked={values.color==='restore'}
    onChange={e=>onChange({...values,color:e.target.checked?'restore':'#8B5CF6'})}/> Восстановить исходный цвет зоны</label>}
   {(!zone.canRestore||values.color!=='restore')&&<div className="color-input">
    <input type="color" aria-label="Палитра" disabled={disabled} value={/^#[0-9a-f]{6}$/i.test(values.color)?values.color:'#8b5cf6'} onChange={e=>onChange({...values,color:e.target.value})}/>
    <input type="text" aria-label="HEX-цвет" required disabled={disabled} value={values.color??''} pattern="#[0-9A-Fa-f]{6}" placeholder="#RRGGBB" onChange={e=>onChange({...values,color:e.target.value})}/>
   </div>}
   {zone.reason&&<p className="footnote">{zone.reason}</p>}
  </>}
 </>;
}
