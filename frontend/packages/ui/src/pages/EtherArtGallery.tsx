import {useLocale} from '../app/presentation';
import {etherPortraits} from '../art/ether/catalog';
import shore from '../art/ether/gallery/costume-shore.webp';
import gloam from '../art/ether/gallery/costume-gloam.webp';
import dawn from '../art/ether/gallery/costume-dawn.webp';
import ether from '../art/ether/gallery/glyph-ether.webp';
import moon from '../art/ether/gallery/glyph-moon.webp';
import orbit from '../art/ether/gallery/glyph-orbit.webp';
import silk from '../art/ether/gallery/glyph-silk.webp';

const costumes = [
  {src:shore,title:'Плащ Берега'},
  {src:gloam,title:'Одеяние Сумерек'},
  {src:dawn,title:'Мантия Рассвета'},
];
const glyphs = [
  {src:ether,title:'Эфир'},
  {src:moon,title:'Луна'},
  {src:orbit,title:'Орбита'},
  {src:silk,title:'Ткань'},
];

export function EtherArtGallery(){
  const t=useLocale();
  return <section id="ether-art" className="studio-section landing-band ether-art" aria-labelledby="ether-art-title">
    <div className="studio-section-heading">
      <h2 id="ether-art-title">{t('Грани эфира')}</h2>
      <p>{t('Портреты для профиля, эскизы костюмов и знаки мира Ether and Chaos.')}</p>
    </div>
    <h3>{t('Портреты')}</h3>
    <div className="ether-art-grid ether-art-portraits">
      {etherPortraits.map(portrait=><figure key={portrait.path}>
        <img src={portrait.src} alt="" width={320} height={320} loading="lazy" decoding="async"/>
        <figcaption>{t(portrait.title)}</figcaption>
      </figure>)}
    </div>
    <h3>{t('Эскизы костюмов')}</h3>
    <div className="ether-art-grid ether-art-costumes">
      {costumes.map(costume=><figure key={costume.title}>
        <img src={costume.src} alt="" width={448} height={448} loading="lazy" decoding="async"/>
        <figcaption>{t(costume.title)}</figcaption>
      </figure>)}
    </div>
    <h3>{t('Знаки мира')}</h3>
    <ul className="ether-art-glyphs">
      {glyphs.map(glyph=><li key={glyph.title}>
        <img src={glyph.src} alt="" width={36} height={36} loading="lazy" decoding="async"/>
        <span>{t(glyph.title)}</span>
      </li>)}
    </ul>
  </section>;
}
