import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {ArrowLeftRight,Armchair,Footprints,Music2,Pause,PersonStanding,Play,Sparkles,Box,Upload,X} from 'lucide-react';
import {useLocale} from '../app/presentation';
import {AvatarStage,type AvatarMotion} from './AvatarStage';
import {createStarterVrm} from './createStarterVrm';
import {readAvatarGlbJson,projectAvatarLicense} from './avatarLicense';
import {pageRails,walkStep,type WalkState} from './webWalk';
import {RigWorkshop,type CompanionAnimation} from './RigWorkshop';
import type {ClipAsset} from './AvatarClips';
import './web-companion.css';

export function WebCompanion({dismissMenu}:{dismissMenu:()=>void}){
  const [active,setActive]=useState(false);
  const t=useLocale();
  return <>
    <button type="button" aria-pressed={active} data-web-companion-toggle
      onClick={()=>{dismissMenu();setActive(!active)}}>
      <Sparkles size={17}/>{t(active?'Убрать компаньона':'Компаньон на странице')}
    </button>
    {active&&createPortal(<Walker close={()=>setActive(false)}/>,document.body)}
  </>;
}

type Mode='auto'|'sit'|'still'|'clip';
const firstStep=():WalkState=>({x:Number.NaN,direction:1,phase:'walk',elapsed:0});

function Walker({close}:{close:()=>void}){
  const t=useLocale();
  const figure=useRef<HTMLDivElement>(null),controls=useRef<HTMLElement>(null);
  const modelInput=useRef<HTMLInputElement>(null),songInput=useRef<HTMLInputElement>(null),player=useRef<HTMLAudioElement>(null);
  const step=useRef(firstStep());
  const [model,setModel]=useState<File>(),[url,setUrl]=useState(''),[song,setSong]=useState<File>();
  const [workshop,setWorkshop]=useState(false),[animation,setAnimation]=useState<CompanionAnimation>();
  const [slots,setSlots]=useState<Partial<Record<AvatarMotion,ClipAsset>>>();
  useEffect(()=>{
    if(!animation){setSlots(undefined);return}
    const url=URL.createObjectURL(animation.file);
    setSlots({[animation.motion]:{url,extension:'.vrma'}});
    return ()=>URL.revokeObjectURL(url);
  },[animation]);
  const [error,setError]=useState('');
  const [mode,setMode]=useState<Mode>('auto'),[motion,setMotion]=useState<AvatarMotion>('idle');
  const [music,setMusic]=useState(false),[side,setSide]=useState(false);
  const [ready,setReady]=useState(false),[visible,setVisible]=useState(!document.hidden);
  const [reduced,setReduced]=useState(()=>matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(()=>{
    const media=matchMedia('(prefers-reduced-motion: reduce)');
    const update=()=>setReduced(media.matches);
    const visibility=()=>{
      if(document.hidden)player.current?.pause();
      setVisible(!document.hidden);
    };
    media.addEventListener('change',update);
    document.addEventListener('visibilitychange',visibility);
    controls.current?.querySelector('button')?.focus({preventScroll:true});
    return ()=>{
      media.removeEventListener('change',update);
      document.removeEventListener('visibilitychange',visibility);
    };
  },[]);
  useEffect(()=>{
    let live=true,source='';
    setUrl('');setReady(false);setError('');
    void (async()=>{
      if(model&&(!model.name.toLowerCase().endsWith('.vrm')||model.size>24*1024*1024||
        projectAvatarLicense(await readAvatarGlbJson(model)).format==='unknown'))throw Error();
      const file=model??await createStarterVrm('violet');
      if(live){source=URL.createObjectURL(file);setUrl(source)}
    })().catch(()=>{if(live)setError('Выберите модель VRM до 24 МиБ.')});
    return ()=>{live=false;if(source)URL.revokeObjectURL(source)};
  },[model]);
  useEffect(()=>{
    const audio=player.current;
    if(!song||!audio)return;
    const source=URL.createObjectURL(song);
    setMusic(false);
    audio.src=source;
    void audio.play().catch(()=>{if(audio.getAttribute('src')===source)setMusic(false)});
    return ()=>{audio.pause();audio.removeAttribute('src');audio.load();URL.revokeObjectURL(source)};
  },[song]);
  useLayoutEffect(()=>{
    if(!visible||workshop||!figure.current||!controls.current)return;
    const stage=figure.current,panel=controls.current;
    let frame=0,last=0,height=0,limit=0;
    let rail:ReturnType<typeof pageRails>[number]|undefined;
    const moving=ready&&mode==='auto'&&!reduced&&!music;
    function layout(){
      const w=stage.offsetWidth,h=stage.offsetHeight;
      const bar=panel.getBoundingClientRect();
      const dockedAbove=bar.top<24;
      const view={left:8,right:document.documentElement.clientWidth-8,
        top:Math.max(8,document.querySelector('.topbar')?.getBoundingClientRect().bottom??0,dockedAbove?bar.bottom+6:0),
        bottom:dockedAbove?window.innerHeight-8:bar.top-6};
      height=h;limit=view.bottom-h;
      // Read only box coordinates of panel edges. No field contents or page text.
      const edges=Array.from(document.querySelectorAll('main .panel,main .global-site-card,main .card'))
        .slice(0,40).map(node=>node.getBoundingClientRect());
      const rails=pageRails(view,w,h,edges);
      rail=rails.find(item=>step.current.x>=item.left&&step.current.x<=item.right)??rails[0];
      stage.style.visibility=rail?'visible':'hidden';
      if(!rail)return;
      const {left,right}=rail;
      step.current.x=Number.isFinite(step.current.x)?Math.min(right,Math.max(left,step.current.x)):left+(right-left)*.62;
      draw();
    }
    function draw(){
      if(!rail)return;
      const next=!ready?'idle':mode==='clip'&&animation&&!reduced?animation.motion:mode==='sit'?'perch':mode==='still'||reduced?'idle':music?'dance':step.current.phase;
      const lift=next==='perch'||next==='sit'?height*.27:0;
      const top=Math.min(limit,rail.top+lift);
      stage.style.transform='translate3d('+step.current.x+'px,'+top+'px,0)';
      stage.style.setProperty('--face',String(step.current.direction));
      if(stage.dataset.motion!==next){stage.dataset.motion=next;setMotion(next)}
    }
    function tick(time:number){
      if(rail&&last){step.current=walkStep(step.current,rail,(time-last)/1000);draw()}
      last=time;frame=requestAnimationFrame(tick);
    }
    layout();
    const observer=new ResizeObserver(layout);
    observer.observe(panel);
    observer.observe(document.querySelector('main')??document.body);
    window.addEventListener('resize',layout);
    window.addEventListener('scroll',layout,true);
    if(moving)frame=requestAnimationFrame(tick);
    return ()=>{
      cancelAnimationFrame(frame);observer.disconnect();
      window.removeEventListener('resize',layout);
      window.removeEventListener('scroll',layout,true);
    };
  },[visible,ready,mode,music,reduced,side,workshop,animation]);
  const choose=(next:Mode)=>{
    step.current={...step.current,phase:'walk',elapsed:0};
    setMode(next);
  };
  function hide(){
    close();document.querySelector<HTMLButtonElement>('.account-trigger')?.focus({preventScroll:true});
  }
  return <>
    <div ref={figure} aria-hidden="true" className="web-walker">
      {visible&&!workshop&&url&&<AvatarStage key={url+String(reduced)} url={url} mime=".vrm" motion={motion} animations={animation?.local&&mode!=='clip'?undefined:slots} onReady={()=>setReady(true)}/>}
    </div>
    <aside ref={controls} className="web-walker-tools" data-left={side} aria-label={t('Компаньон на странице')}
      onKeyDown={event=>{if(event.key==='Escape')hide()}}>
      <div>
        <button type="button" disabled={reduced} title={t('Прогулка')} aria-label={t('Прогулка')} aria-pressed={mode==='auto'&&!reduced} onClick={()=>choose('auto')}><Footprints/></button>
        <button type="button" title={t('Сесть на край')} aria-label={t('Сесть на край')} aria-pressed={mode==='sit'} onClick={()=>choose('sit')}><Armchair/></button>
        <button type="button" title={t('Стоять')} aria-label={t('Стоять')} aria-pressed={mode==='still'} onClick={()=>choose('still')}><PersonStanding/></button>
        <button type="button" title={t('Выбрать музыку')} aria-label={t('Выбрать музыку')} onClick={()=>songInput.current?.click()}><Music2/></button>
        {song&&<button type="button" title={t(music?'Пауза':'Воспроизвести')} aria-label={t(music?'Пауза':'Воспроизвести')}
          onClick={()=>{if(music)player.current?.pause();else void player.current?.play().catch(()=>setError('Не удалось включить музыку.'))}}>{music?<Pause/>:<Play/>}</button>}
        <button type="button" title={t('Открыть локальную VRM')} aria-label={t('Открыть локальную VRM')} onClick={()=>modelInput.current?.click()}><Upload/></button>
        <button type="button" title={t('Мастерская VRM')} aria-label={t('Мастерская VRM')} aria-haspopup="dialog"
          onClick={()=>{player.current?.pause();setWorkshop(true)}}><Box/></button>
        <button type="button" title={t('Переместить панель')} aria-label={t('Переместить панель')} onClick={()=>setSide(v=>!v)}><ArrowLeftRight/></button>
        <button type="button" title={t('Убрать компаньона')} aria-label={t('Убрать компаньона')} onClick={hide}><X/></button>
      </div>
      <input hidden ref={modelInput} type="file" accept=".vrm" onChange={event=>{
        const file=event.target.files?.[0];event.target.value='';if(file){setAnimation(undefined);choose('auto');setModel(file)}
      }}/>
      <input hidden ref={songInput} type="file" accept="audio/*" onChange={event=>{
        const file=event.target.files?.[0];event.target.value='';if(file){setError('');setSong(file)}
      }}/>
      <audio hidden ref={player} onPlaying={()=>setMusic(true)} onWaiting={()=>setMusic(false)}
        onPause={()=>setMusic(false)} onEnded={()=>setMusic(false)} onError={()=>setError('Не удалось включить музыку.')}/>
      <small role="status">{t(error||(reduced?'Движение ограничено в системе':music&&mode==='auto'?'Танец под музыку':'VRM и музыка остаются на устройстве'))}</small>
    </aside>
    {workshop&&<RigWorkshop current={model} currentClip={animation?.local?animation.file:undefined} reduced={reduced} cancel={()=>setWorkshop(false)}
      apply={({model:next,animation:clip})=>{
        setModel(next);setAnimation(clip);setWorkshop(false);choose('clip');
      }}/>}
  </>;
}
