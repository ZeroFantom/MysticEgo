import {useLocale} from '../app/presentation';
import {ArrowDown, ArrowUpRight, Calculator, ChevronDown, Github, Mail, QrCode, Sparkle} from 'lucide-react';
import {CreatorFundingKit} from './CreatorFundingKit';
import {StudioEconomics} from './StudioEconomics';
import office from './media/studio-office.webp';
import './project-funding.css';

const repository = 'https://github.com/ZeroFantom/MysticEgo';
const contact = 'mailto:zero.dark.lie@gmail.com?subject=';

const stages = [
  {
    title: 'Один клуб',
    description: 'Засечём, сколько занимает установка и восстановление рабочей станции. Повторим операции через CloudDesk и сравним время по журналам.',
  },
  {
    title: 'Две площадки',
    description: 'Арендуем серверы и проверим разграничение доступа, откат обновлений и связь ПК с телефоном после обрыва сети. Посчитаем расходы на трафик и обслуживание.',
  },
  {
    title: 'Общий игровой мир',
    description: 'По отдельной смете подготовим задание для двух игроков. После перезапуска мира оба должны увидеть последствия своего выбора.',
  },
];

export function ProjectFunding() {
  const t = useLocale();
  return <div className="project-funding">
    <header className="funding-cover">
      <img src={office} width={1672} height={941} alt={t('Рабочее место разработчика MysticEgo с видом на вечерний город')}/>
      <div className="funding-intro">
        <p className="funding-marker"><Sparkle size={16} aria-hidden="true"/>MysticEgo Studio</p>
        <h1>{t('Финансы')} <span>{t('и партнёрство')}</span></h1>
        <p>{t('Ищем компьютерный клуб для пилота MysticEgo. Вместе проверим, сколько времени администратор может сэкономить на обслуживании игровых станций.')}</p>
        <div className="funding-actions">
          <a className="funding-action" href="#model"><Calculator size={18} aria-hidden="true"/>{t('Рассчитать пилот')}</a>
          <a href="#partners">{t('Инвесторам и партнёрам')} <ArrowDown size={17} aria-hidden="true"/></a>
        </div>
      </div>
      <small>{t('Концепт студии · ИИ-визуализация')}</small>
    </header>

    <section className="funding-plan" aria-labelledby="funding-plan-title">
      <div>
        <h2 id="funding-plan-title">{t('На что нужны средства')}</h2>
        <p>{t('На работу разработчика, аренду стенда и испытания на реальном оборудовании. Путь команды от панели до станции уже можно проследить в исходном коде и сверить с журналом проверок.')}</p>
        <div className="funding-actions">
          <a href={repository+'/releases'}><Github size={17} aria-hidden="true"/>{t('Сборки для проверки')}</a>
          <a href={repository+'/actions'}>{t('Протоколы CI')} <ArrowUpRight size={17} aria-hidden="true"/></a>
        </div>
      </div>
      <ol aria-label={t('Этапы финансирования')}>
        {stages.map(({title,description},i)=><li key={title}>
          <span aria-hidden="true">0{i+1}</span>
          <div><h3>{t(title)}</h3><p>{t(description)}</p></div>
        </li>)}
      </ol>
    </section>

    <StudioEconomics/>

    <section id="partners" className="funding-partners" aria-labelledby="funding-partners-title">
      <div>
        <h2 id="funding-partners-title">{t('Инвесторам и партнёрам')}</h2>
        <p>{t('Предложите площадку, оборудование или задачу для пилота. Укажите число станций и опишите результат, по которому вы оцените работу.')}</p>
        <div className="funding-actions">
          <a className="funding-action" href={contact+encodeURIComponent(t('MysticEgo — запрос на пилот'))}><Mail size={18} aria-hidden="true"/>{t('Обсудить пилот')}</a>
          <a href={contact+encodeURIComponent(t('MysticEgo — партнёрское предложение'))}>{t('Предложить партнёрство')} <ArrowUpRight size={17} aria-hidden="true"/></a>
        </div>
      </div>
      <div>
        <h3>{t('Условия и риски')}</h3>
        <p>{t('До вложений согласуем предмет финансирования, права на результат и коммерческую лицензию. Для каждого этапа определим ответственного, предел расходов и условия остановки.')}</p>
        <p>{t('Основные риски — зависимость от одного разработчика, стоимость медиатрафика и сложность подключения оборудования. Фактические продажи, оценка компании и доходность здесь не опубликованы.')}</p>
        <details>
          <summary>{t('Как оплатить работу')} <ChevronDown size={18} aria-hidden="true"/></summary>
          <p>{t('Онлайн-оплата на сайте пока закрыта. Автор согласует с заказчиком объём работы, срок и стоимость. Для самозанятого без ИП предусмотрены оплата по реквизитам и чек по правилам НПД.')}</p>
          <p>{t('Для интернет-эквайринга Т-Бизнеса потребуется статус ИП и расчётный счёт. После сверки поступлений владелец сможет распределять средства по этапам и подтверждать платежи поставщикам.')}</p>
          <a href={repository+'/blob/main/docs/project-funding.md'}>{t('Порядок расчётов')} <ArrowUpRight size={17} aria-hidden="true"/></a>
        </details>
      </div>
    </section>

    <details className="funding-creators">
      <summary><QrCode size={21} aria-hidden="true"/>{t('Подготовить QR-код для поддержки стрима')} <ChevronDown size={20} aria-hidden="true"/></summary>
      <CreatorFundingKit/>
    </details>
  </div>;
}
