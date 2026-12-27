import {useEffect,useRef,useState} from 'react';
import {useLocale} from '../../app/presentation';
import {parseMouthCues,type MouthCue} from './lipSync';
import type {useAvatarVoice} from './useAvatarVoice';

const invalidCues='Проверьте файл Rhubarb JSON и порядок меток времени.';
const invalidAudio='Выберите аудиозапись до 24 МиБ в поддерживаемом браузером формате.';
type Props={
  voice:Pick<ReturnType<typeof useAvatarVoice>,'follow'|'release'>;
  onPlay:()=>void;
};

function Player({file,cues,voice,onPlay}:Props & {file:File;cues:readonly MouthCue[]}) {
  const ref=useRef<HTMLAudioElement>(null);
  const [failed,setFailed]=useState(false);
  const t=useLocale();
  const release=voice.release;
  useEffect(()=>{
    const player=ref.current!;
    const url=URL.createObjectURL(file);
    setFailed(false);
    player.src=url;
    return ()=>{
      release(player);
      player.pause();
      player.removeAttribute('src');
      player.load();
      URL.revokeObjectURL(url);
    };
  },[file,cues,release]);
  return <>
    <audio ref={ref} controls preload="metadata" style={{width:'100%'}} aria-label={t('Запись для синхронизации губ')}
      onError={()=>setFailed(true)}
      onPlaying={event=>{voice.follow(event.currentTarget,cues);onPlay()}}/>
    {failed&&<p role="alert">{t(invalidAudio)}</p>}
  </>;
}

export function RecordingPreview(props:Props) {
  const t=useLocale();
  const [file,setFile]=useState<File>();
  const [cues,setCues]=useState<MouthCue[]>();
  const [error,setError]=useState(false);
  const request=useRef(0);
  useEffect(()=>()=>{request.current++},[]);
  async function loadCues(input?:File) {
    const id=++request.current;
    setCues(undefined);
    setError(false);
    if (!input) return;
    try {
      if (input.size>2*1024*1024) throw Error('size');
      const text=await input.text();
      if (id===request.current) setCues(parseMouthCues(JSON.parse(text)));
    } catch { if (id===request.current) setError(true); }
  }
  const valid=file && file.size>0 && file.size<=24*1024*1024 && file.type.startsWith('audio/');
  return <details onToggle={event=>{if (!event.currentTarget.open) event.currentTarget.querySelector('audio')?.pause()}}>
    <summary>{t('Синхронизация губ по записи')}</summary>
    <div className="stack">
      <small>{t('Выберите звук и метки Rhubarb для той же записи. Оба файла остаются на устройстве.')}</small>
      <label>{t('Аудиозапись')}<input type="file" accept="audio/*" onChange={event=>setFile(event.target.files?.[0])}/></label>
      <label>{t('Метки Rhubarb JSON')}<input type="file" accept=".json,application/json" onChange={event=>void loadCues(event.target.files?.[0])}/></label>
      {file&&!valid&&<p role="alert">{t(invalidAudio)}</p>}
      {error&&<p role="alert">{t(invalidCues)}</p>}
      {file&&valid&&cues&&<Player {...props} file={file} cues={cues}/>}
    </div>
  </details>;
}
