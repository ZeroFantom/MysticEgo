import {useRef,useState} from 'react';
import {inspectAvatarLicense,type AvatarLicenseInfo} from './avatarLicense';
const labels:Record<string,string>={onlyAuthor:'Только автор',OnlyAuthor:'Только автор',onlySeparatelyLicensedPerson:'Отдельно уполномоченные лица',ExplicitlyLicensedPerson:'Отдельно уполномоченные лица',everyone:'Любой пользователь',Everyone:'Любой пользователь',personalNonProfit:'Личное некоммерческое',personalProfit:'Личное коммерческое',corporation:'Включая корпоративное',Allow:'Разрешено',Disallow:'Запрещено',prohibited:'Запрещено',allowModification:'Изменение',allowModificationRedistribution:'Изменение и распространение изменённой модели',required:'Требуется',unnecessary:'Не требуется'};
const display=(value:string|undefined)=>value?(labels[value]??value):'Не установлено';
const yesNo=(value:boolean|undefined)=>value===undefined?'Не установлено':value?'Разрешено':'Запрещено';
export function AvatarLicenseInspector(){
 const [info,setInfo]=useState<AvatarLicenseInfo>(),[filename,setFilename]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const sequence=useRef(0);
 async function inspect(file:File|undefined){
  const current=++sequence.current;
  setInfo(undefined);setError('');setFilename(file?.name??'');setBusy(!!file);
  if(!file)return;
  try{const value=await inspectAvatarLicense(file);if(sequence.current===current)setInfo(value)}
  catch(e){if(sequence.current===current)setError('Не удалось прочитать метаданные VRM: '+String(e))}
  finally{if(sequence.current===current)setBusy(false)}
 }
 return <details className="avatar-generator">
  <summary>Проверить лицензию VRM перед импортом</summary>
  <p className="footnote">Файл проверяется локально. Он не загружается на сервер или внешний сервис. Метаданные не доказывают наличие прав и не заменяют условия автора, VRoid Hub или другого источника.</p>
  <label>Файл VRM / GLB<input type="file" accept=".vrm,.glb" onChange={e=>{const file=e.target.files?.[0];e.target.value='';void inspect(file)}}/></label>
  {busy&&<p role="status">Чтение метаданных…</p>}
  {error&&<p role="alert">{error}</p>}
  {info&&<div className="stack" aria-live="polite">
   <p><strong>{info.name??filename}</strong> · {info.format}</p>
   <p>Авторы: {info.authors.join(', ')||'Не указаны'}</p>
   <dl>
    <dt>Использование аватара</dt><dd>{display(info.avatarPermission)}</dd>
    <dt>Коммерческое использование</dt><dd>{display(info.commercialUsage)}</dd>
    <dt>Изменение модели</dt><dd>{display(info.modification)}</dd>
    <dt>Распространение оригинала</dt><dd>{yesNo(info.redistribution)}</dd>
    <dt>Указание авторства</dt><dd>{display(info.credit)}</dd>
    {info.legacyLicense&&<><dt>Лицензия VRM 0.x</dt><dd>{info.legacyLicense}</dd></>}
    <dt>Лицензия</dt><dd>{info.licenseUrl??'Не указана'}</dd>
    {info.otherLicenseUrl&&<><dt>Дополнительные условия</dt><dd>{info.otherLicenseUrl}</dd></>}
   </dl>
   {info.warnings.length>0&&<div role="note"><strong>Требуется проверка условий.</strong>{info.warnings.map(w=><p key={w}>{w}</p>)}</div>}
   <p className="footnote">Не считайте отсутствие запрета разрешением на передачу модели другой студии, улучшение внешним AI, обучение или коммерческий стриминг.</p>
  </div>}
 </details>;
}
