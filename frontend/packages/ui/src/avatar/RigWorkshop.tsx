import {useEffect,useRef,useState} from 'react';
import {Download,RefreshCw,Upload,X} from 'lucide-react';
import {useLocale} from '../app/presentation';
import {AvatarStage} from './AvatarStage';
import {createStarterVrm} from './createStarterVrm';
import {createMotionVrma,type GeneratedMotion} from './createWaveVrma';
import {checkCompanionClip,checkCompanionRig,requiredBones} from './companionRig';
import {projectAvatarLicense,readAvatarGlbJson} from './avatarLicense';

type Palette='scout'|'violet'|'amber';
type Shape='scout'|'mini'|'user';
type MotionChoice=GeneratedMotion|'file';
export type CompanionAnimation={motion:GeneratedMotion; file:File; local?:boolean};
type Choice={model:File; animation:CompanionAnimation};
const names:Record<GeneratedMotion,string>={
  wave:'Приветствие',nod:'Кивок',walk:'Прогулка',sit:'Сесть',perch:'Сесть на край',
  idle:'Ожидание',dance:'Танец',talk:'Разговор',lean:'Опереться',bump:'Отскок',listen:'Слушать'
};

function save(file:File){
  const anchor=document.createElement('a');
  const source=URL.createObjectURL(file);
  anchor.href=source;
  anchor.download=file.name;
  anchor.click();
  window.setTimeout(()=>URL.revokeObjectURL(source),6000);
}

type Preview={
  url:string;
  file:File;
  animation:CompanionAnimation;
  slots:Partial<Record<GeneratedMotion,{url:string;extension:string}>>;
  name:string;
};

export function RigWorkshop({current,currentClip,apply,cancel,reduced}:{
  current?:File;currentClip?:File;apply:(value:Choice)=>void;cancel:()=>void;reduced:boolean;
}){
  const t=useLocale();
  const dialog=useRef<HTMLDialogElement>(null),fileInput=useRef<HTMLInputElement>(null);
  const clipInput=useRef<HTMLInputElement>(null);
  const [localClip,setLocalClip]=useState(currentClip);
  const [user,setUser]=useState(current);
  const [shape,setShape]=useState<Shape>(current?'user':'scout');
  const [palette,setPalette]=useState<Palette>('violet');
  const [motion,setMotion]=useState<MotionChoice>(currentClip?'file':'wave');
  const [tempo,setTempo]=useState(1);
  const [preview,setPreview]=useState<Preview>();
  const [bound,setBound]=useState<number>(),[repeat,setRepeat]=useState(0),[error,setError]=useState('');
  useEffect(()=>{
    const element=dialog.current!;
    element.showModal();
    return ()=>element.close();
  },[]);
  useEffect(()=>{
    let live=true;
    const sources:string[]=[];
    setError('');setPreview(undefined);setBound(undefined);setRepeat(0);
    void (async()=>{
      const file=shape==='user'?user:await createStarterVrm(palette,shape);
      if(!file||!file.name.toLowerCase().endsWith('.vrm')||file.size>24*1024*1024)throw Error();
      const json=await readAvatarGlbJson(file);
      const info=projectAvatarLicense(json);
      if(info.format==='unknown'||checkCompanionRig(json)!==requiredBones)throw Error();
      let animation:CompanionAnimation;
      if(motion==='file'){
        try{
          if(!localClip||!localClip.name.toLowerCase().endsWith('.vrma')||localClip.size>24*1024*1024)throw Error();
          checkCompanionClip(await readAvatarGlbJson(localClip));
          // Use a neutral pose for any joints omitted by the external clip.
          animation={motion:'idle',file:localClip,local:true};
        }catch{
          if(live)setError('Выберите VRMA 1.0 до 24 МиБ со скелетной анимацией и без внешних ссылок.');
          return;
        }
      }else animation={motion,file:createMotionVrma(motion,tempo)};
      if(!live)return;
      const url=URL.createObjectURL(file),clipUrl=URL.createObjectURL(animation.file);
      sources.push(url,clipUrl);
      setPreview({url,file,name:info.name??info.format,animation,
        slots:{[animation.motion]:{url:clipUrl,extension:'.vrma'}}});
    })().catch(()=>{if(live)setError('Выберите VRM до 24 МиБ с целым гуманоидным скелетом и без внешних ссылок.')});
    return ()=>{live=false;sources.forEach(source=>URL.revokeObjectURL(source))};
  },[shape,palette,motion,tempo,user,localClip]);

  const ready=!!preview&&bound!==undefined&&bound>0;
  return <dialog className="rig-studio" ref={dialog} aria-labelledby="rig-title"
    onCancel={event=>{event.preventDefault();cancel()}}>
    <header>
      <h2 id="rig-title">{t('Мастерская VRM')}</h2>
      <button type="button" onClick={cancel} aria-label={t('Закрыть')}><X/></button>
    </header>
    <div className="rig-columns">
      <section className="rig-stage">
        {preview&&<AvatarStage key={preview.url} mime=".vrm" url={preview.url} motion={preview.animation.motion}
          animations={preview.slots} play={repeat} onRigBound={setBound}/>}
        <div role="status">{error?t(error):t(!preview?'Подготовка модели…':bound===0?'Не удалось воспроизвести клип на этой модели.':!ready?'Проверка скелета и клипа…':preview.name)}
          {ready&&<small>{requiredBones} {t('обязательных костей')} · {t('В клипе')} {bound}</small>}
        </div>
      </section>
      <section className="rig-settings">
        <label>{t('Модель')}
          <select value={shape} onChange={event=>setShape(event.target.value as Shape)}>
            <option value="scout">Scout</option><option value="mini">Scout Mini</option>
            {user&&<option value="user">{t('Моя VRM')}</option>}
          </select>
        </label>
        <button type="button" onClick={()=>fileInput.current?.click()}><Upload/>{t('Открыть локальную VRM')}</button>
        <input hidden ref={fileInput} type="file" accept=".vrm" onChange={event=>{
          const file=event.target.files?.[0];event.target.value='';
          if(file){setUser(file);setShape('user')}
        }}/>
        {shape!=='user'&&<label>{t('Палитра')}
          <select value={palette} onChange={event=>setPalette(event.target.value as Palette)}>
            <option value="violet">{t('Сирень')}</option><option value="scout">{t('Мята')}</option>
            <option value="amber">{t('Янтарь')}</option>
          </select>
        </label>}
        <label>{t('Движение')}
          <select value={motion} onChange={event=>setMotion(event.target.value as MotionChoice)}>
            {localClip&&<option value="file">{localClip.name}</option>}
            {Object.entries(names).map(([key,title])=><option key={key} value={key}>{t(title)}</option>)}
          </select>
        </label>
        <button type="button" onClick={()=>clipInput.current?.click()}><Upload/>{t('Открыть локальную VRMA')}</button>
        <input hidden ref={clipInput} type="file" accept=".vrma" onChange={event=>{
          const file=event.target.files?.[0];event.target.value='';
          if(file){setLocalClip(file);setMotion('file')}
        }}/>
        {motion==='file'?<small>{t('Первое движение из файла. Модель и клип остаются на устройстве.')}</small>:
        <label>{t('Темп')}
          <select value={tempo} onChange={event=>setTempo(Number(event.target.value))}>
            {[.5,.75,1,1.25,1.5,2].map(speed=><option key={speed} value={speed}>{speed}×</option>)}
          </select>
        </label>}
        {reduced?<small>{t('Движение ограничено в системе')}</small>:
          <button type="button" disabled={!ready} onClick={()=>setRepeat(value=>value+1)}><RefreshCw/>{t('Повторить')}</button>}
        {(shape!=='user'||motion!=='file')&&<div className="rig-files">
          {shape!=='user'&&<button type="button" disabled={!ready} onClick={()=>preview&&save(preview.file)}><Download/>VRM</button>}
          {motion!=='file'&&<button type="button" disabled={!ready} onClick={()=>preview&&save(preview.animation.file)}><Download/>VRMA</button>}
        </div>}
        <small>{t(shape==='user'?'Используйте свою модель согласно её лицензии. Исходный файл сохраняется без изменений.':
          'Scout · DarkLie:Zero. Только для личного некоммерческого использования с указанием автора.')}</small>
        <button className="rig-apply" type="button" disabled={!ready} onClick={()=>{
          if(preview&&ready)apply({model:preview.file,animation:preview.animation});
        }}>{t('Применить на странице')}</button>
      </section>
    </div>
  </dialog>;
}
