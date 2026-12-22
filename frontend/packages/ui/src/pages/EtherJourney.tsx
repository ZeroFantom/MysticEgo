import {useId, useState} from 'react';
import {ArrowDown, ArrowUpRight, DoorOpen, Gem, Sparkle} from 'lucide-react';
import {useLocale} from '../app/presentation';
import landscape from './media/ether-causeway.webp';
import waystation from './media/ether-waystation.webp';
import './ether-journey.css';

const documents = 'https://github.com/ZeroFantom/MysticEgo/blob/main/docs/';

// An original illustration of a possible choice. It never writes to the player's profile.
const scenes = {
  arrival: {
    title: 'У Башни Маны',
    quote: '«Ну вот, вы снова здесь. И снова меня не узнаёте».',
    story: 'Хозяйка тянется за осколком в вашей ладони. Она обещает вернуть одно воспоминание. За окном гаснет последний портал, и для перехода нужен тот же осколок.',
  },
  memory: {
    title: 'Чужой почерк',
    quote: '«Вы просили отдать это, когда вернётесь».',
    story: 'Осколок тает в её руке. На клочке бумаги чужим почерком выведено «Не входи туда». И вдруг вы вспоминаете, как сами писали эти слова.',
  },
  portal: {
    title: 'По ту сторону',
    quote: '«Ну вот, вы снова здесь…»',
    story: 'Вы бросаете осколок в свет и шагаете следом. Под ногами скрипит знакомая половица. За стойкой стоит та же женщина, на двадцать лет моложе. В этот раз вы помните её имя.',
  },
};

function Waystation() {
  const t = useLocale();
  const [scene,setScene] = useState<keyof typeof scenes>('arrival');
  const current = scenes[scene];
  return <section id="journey" className="ej-chapter" aria-labelledby="ej-scene">
    <div className="ej-spread" data-scene={scene}>
      <figure className="ej-inn">
        <img src={waystation} width={1080} height={720} loading="lazy"
          alt={t('В трактире путник показывает хозяйке сияющий осколок. В окне видна Башня Маны.')}/>
        <span key={scene} className="ej-glint" aria-hidden="true"/>
      </figure>
      <div className="ej-dialogue">
        <p className="ej-kicker"><Sparkle size={15} aria-hidden="true"/> {t('Интерактивный эпизод')}</p>
        <div role="status" aria-atomic="true">
          <div className="ej-result" key={scene}>
            <h2 id="ej-scene">{t(current.title)}</h2>
            <blockquote>{t(current.quote)}</blockquote>
            <p>{t(current.story)}</p>
          </div>
        </div>
        <div className="ej-choices" role="group" aria-label={t('Как вы поступите?')}>
          <button type="button" aria-pressed={scene==='memory'} onClick={()=>setScene(scene==='memory'?'arrival':'memory')}>
            <Gem size={18} aria-hidden="true"/> {t('Отдать осколок')}
          </button>
          <button type="button" aria-pressed={scene==='portal'} onClick={()=>setScene(scene==='portal'?'arrival':'portal')}>
            <DoorOpen size={18} aria-hidden="true"/> {t('Войти в портал')}
          </button>
        </div>
        <p className="ej-caption">{t('Сюжетный эскиз. Можно попробовать оба пути без сохранения в игре.')}</p>
      </div>
    </div>
  </section>;
}

// Original vignettes based on the early geography in Universe, sources S1 and S2.
const realms = [
  {
    id: 'upper', label: 'Верхний', title: 'За краем океана',
    place: 'За последней волной начинается чёрная пустыня. Красные трещины в песке ведут к подножию вулканов. На склонах шумят тёмные леса.',
    legend: 'В раннем замысле путь сюда открывается тому, кто прошёл первое большое испытание и решился сменить человеческий облик. Кем вы станете за этой чертой — существом эфира или Хаоса?',
  },
  {
    id: 'middle', label: 'Средний', title: 'Океан Хаоса',
    place: 'Пять континентов разделяет Океан Хаоса. В центре каждого стоит Башня Маны. Она питает целую землю и позволяет за один шаг пересечь океан.',
    legend: 'По одной из легенд, Эфит попытался подчинить себе эфир Башен. Хаос ответил разрывом пространства. Теперь водоворот может унести целый корабль в подземелье.',
  },
  {
    id: 'lower', label: 'Нижний', title: 'Под корнями Башен',
    place: 'Из столицы дорога идёт через феоды к рубежу, который путники прозвали «Начало Конца». Где-то здесь, среди зверей Хаоса, открываются проходы в Нижний мир.',
    legend: 'Пещеры уходят ярус за ярусом в глубину. Чем ниже вы спускаетесь, тем сильнее обитатели и ценнее находки. Хватит ли вам света, чтобы отыскать обратный портал?',
  },
] as const;

function RealmChart({realm}:{realm:typeof realms[number]['id']}) {
  const id = useId();
  return <svg className="ej-chart" viewBox="0 0 560 440" fill="none" stroke="currentColor"
    aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id={id} gradientTransform="rotate(80)">
        <stop stopColor="var(--ej-prism)"/><stop offset="1" stopColor="var(--ej-shade)"/>
      </linearGradient>
      <g id={id+'-tower'} strokeWidth="1.25" strokeLinejoin="round">
        <path d="M-46 6 -29 -6 21 -10 46 2 17 26 4 54 -11 33 -21 38 -34 17Z" fill={`url(#${id})`}/>
        <path d="M-46 6 -14 14 21 9 46 2 M-14 14 4 54 21 9 M-34 17 -14 14 -21 38"/>
        <path d="M-23 4 -14 -7 -12 -36 -7 -26 0 -71 7 -26 13 -40 15 -7 23 3 0 9Z" fill={`url(#${id})`}/>
        <path d="M-7 -26 0 9 7 -26 M0 9V-71"/>
        <ellipse rx="25" ry="5" cy="-34" transform="rotate(-8 0 -34)"/>
        <path stroke="none" fill="currentColor" d="M0 -88 3 -77 14 -74 3 -71 0 -60 -3 -71 -14 -74 -3 -77Z"/>
      </g>
    </defs>
    <g opacity=".4" strokeWidth=".85">
      <circle cx="280" cy="215" r="200"/>
      <circle cx="280" cy="215" r="192" strokeDasharray="1 9"/>
      <ellipse cx="280" cy="220" rx="268" ry="124" transform="rotate(-15 280 220)"/>
      <ellipse cx="280" cy="220" rx="249" ry="110" transform="rotate(13 280 220)"/>
      <path d="M280 0V440 M0 220H560 M280 16 465 270 126 316 280 16"/>
    </g>
    {realm==='middle' && <g>
      <path d="M88 180Q247 206 410 129T280 349Q52 143 465 243T214 140Q208 297 88 180Z" strokeDasharray="3 7"/>
      {[[88,180,.82],[214,140,1.1],[410,129,.64],[465,243,.95],[280,349,1.32]].map(([x,y,scale])=>
        <use key={x} href={'#'+id+'-tower'} transform={`translate(${x} ${y}) scale(${scale})`}/>)}
    </g>}
    {realm==='upper' && <g strokeLinejoin="round">
      <circle cx="280" cy="142" r="77" fill={`url(#${id})`}/>
      <circle cx="280" cy="142" r="90" strokeDasharray="2 7"/>
      <path d="M56 272 168 154 188 197 252 137 310 137 398 218 436 183 508 272 280 389Z" fill={`url(#${id})`}/>
      <path d="M56 272 221 221 252 137 280 152 310 137 332 218 508 272M221 221 170 293 294 242 332 218 409 284 309 341 170 293 56 272M436 183 435 243M168 154 162 236M280 152 294 242"/>
      <path d="M280 360 232 316 311 277 272 231 286 199 265 173 280 152" strokeWidth="3"/>
    </g>}
    {realm==='lower' && <g strokeLinejoin="round">
      {[0,1,2].map(n=><g key={n} transform={`translate(280 ${124+n*94}) scale(${1-n*.16})`}>
        <path d="M-166 0 -105 -28 0 -40 105 -28 166 0 94 77 84 40 56 34 39 62 0 44 -36 66 -55 32 -98 68 -93 42Z" fill={`url(#${id})`}/>
        <path d="M-166 0 -55 32 0 40 84 25 166 0 M-93 42 -121 15 -98 68 M94 77 127 14 84 40"/>
        <ellipse rx="87" ry="17"/>
        <ellipse rx="71" ry="11" strokeDasharray="4 5"/>
        <path d="M0 -62 12 -27 0 4 -12 -27Z" fill="currentColor"/>
      </g>)}
    </g>}
  </svg>;
}

function Atlas() {
  const t = useLocale();
  const [realm,setRealm]=useState<typeof realms[number]>(realms[1]);
  return <section className="ej-myth" aria-labelledby="ej-atlas" data-realm={realm.id}>
    <div className="ej-spread">
      <div>
        <h2 className="ej-kicker" id="ej-atlas"><Sparkle size={15} aria-hidden="true"/> {t('Три мира в ранних эскизах')}</h2>
        <div className="ej-realms" role="group" aria-label={t('Выберите мир')}>
          {realms.map(item=><button type="button" key={item.id} aria-pressed={realm===item}
              onClick={()=>setRealm(item)}>{t(item.label)}</button>)}
        </div>
        <div role="status" aria-atomic="true">
          <div className="ej-result" key={realm.id}>
            <h3>{t(realm.title)}</h3>
            <p>{t(realm.place)}</p>
            <p>{t(realm.legend)}</p>
          </div>
        </div>
      </div>
      <RealmChart key={realm.id} realm={realm.id}/>
    </div>
  </section>;
}

export function EtherJourney() {
  const t = useLocale();
  return <article className="ether-journey">
    <header className="world-cover ej-sky">
      <img src={landscape} alt={t('Путник с фонарём стоит на краю разрушенного моста. Над городом парят острова, в небе затмение.')}/>
      <div className="ej-intro">
        <p className="ej-kicker"><Sparkle size={16} aria-hidden="true"/> {t('Ролевая игра в разработке')}</p>
        <h1 lang="en"><span>Ether</span> <span><i>and</i> Chaos</span></h1>
        <p className="ej-lede">{t('Вы впервые в этом городе. Почему же хозяйка постоялого двора помнит вас уже третью жизнь?')}</p>
        <a href="#journey" className="ej-entry">{t('Сыграть эпизод')} <ArrowDown size={18} aria-hidden="true"/></a>
      </div>
    </header>
    <Waystation/>
    <Atlas/>
    <section className="ej-prototype" aria-labelledby="ej-play">
      <div className="ej-spread">
        <div>
          <p className="ej-kicker"><Sparkle size={15} aria-hidden="true"/> {t('Что есть в прототипе')}</p>
          <h2 id="ej-play">{t('Путешествие души')}</h2>
        </div>
        <div>
          <p>{t('Пока вы ищете дорогу, житель, у которого вы взяли задание, может уйти с площади. У каждого свой распорядок дня, и от времени встречи зависит, застанете ли вы его на месте.')}</p>
          <p>{t('На сервере с включённым игровым миром откройте «Путешествие души» в Audit. Там можно читать летопись, следить за вкладом отряда и, если у вас есть доступ, брать и завершать задания.')}</p>
        </div>
        <div className="ej-links">
          <a href={documents+'releases/beta7-r3.2.45.md'}>{t('Возможности прототипа')} <ArrowUpRight size={16} aria-hidden="true"/></a>
          <a href={documents+'spiritual-connection.md'}>{t('Правила духовной связи')} <ArrowUpRight size={16} aria-hidden="true"/></a>
        </div>
      </div>
    </section>
  </article>;
}
