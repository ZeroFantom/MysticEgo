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
  return <div className="project-funding">
    <header className="funding-cover">
      <img src={office} width={1672} height={941} alt="Рабочее место разработчика MysticEgo с видом на вечерний город"/>
      <div className="funding-intro">
        <p className="funding-marker"><Sparkle size={16} aria-hidden="true"/>MysticEgo Studio</p>
        <h1>Финансы <span>и партнёрство</span></h1>
        <p>Ищем компьютерный клуб для пилота MysticEgo. Вместе проверим, сколько времени администратор может сэкономить на обслуживании игровых станций.</p>
        <div className="funding-actions">
          <a className="funding-action" href="#model"><Calculator size={18} aria-hidden="true"/>Рассчитать пилот</a>
          <a href="#partners">Инвесторам и партнёрам <ArrowDown size={17} aria-hidden="true"/></a>
        </div>
      </div>
      <small>Концепт студии · ИИ-визуализация</small>
    </header>

    <section className="funding-plan" aria-labelledby="funding-plan-title">
      <div>
        <h2 id="funding-plan-title">На что нужны средства</h2>
        <p>На работу разработчика, аренду стенда и испытания на реальном оборудовании. Путь команды от панели до станции уже можно проследить в исходном коде и сверить с журналом проверок.</p>
        <div className="funding-actions">
          <a href={repository+'/releases'}><Github size={17} aria-hidden="true"/>Сборки для проверки</a>
          <a href={repository+'/actions'}>Протоколы CI <ArrowUpRight size={17} aria-hidden="true"/></a>
        </div>
      </div>
      <ol aria-label="Этапы финансирования">
        {stages.map(({title,description},i)=><li key={title}>
          <span aria-hidden="true">0{i+1}</span>
          <div><h3>{title}</h3><p>{description}</p></div>
        </li>)}
      </ol>
    </section>

    <StudioEconomics/>

    <section id="partners" className="funding-partners" aria-labelledby="funding-partners-title">
      <div>
        <h2 id="funding-partners-title">Инвесторам и партнёрам</h2>
        <p>Предложите площадку, оборудование или задачу для пилота. Укажите число станций и опишите результат, по которому вы оцените работу.</p>
        <div className="funding-actions">
          <a className="funding-action" href={contact+encodeURIComponent('MysticEgo — запрос на пилот')}><Mail size={18} aria-hidden="true"/>Обсудить пилот</a>
          <a href={contact+encodeURIComponent('MysticEgo — партнёрское предложение')}>Предложить партнёрство <ArrowUpRight size={17} aria-hidden="true"/></a>
        </div>
      </div>
      <div>
        <h3>Условия и риски</h3>
        <p>До вложений согласуем предмет финансирования, права на результат и коммерческую лицензию. Для каждого этапа определим ответственного, предел расходов и условия остановки.</p>
        <p>Основные риски — зависимость от одного разработчика, стоимость медиатрафика и сложность подключения оборудования. Фактические продажи, оценка компании и доходность здесь не опубликованы.</p>
        <details>
          <summary>Как оплатить работу <ChevronDown size={18} aria-hidden="true"/></summary>
          <p>Онлайн-оплата на сайте пока закрыта. Автор согласует с заказчиком объём работы, срок и стоимость. Для самозанятого без ИП предусмотрены оплата по реквизитам и чек по правилам НПД.</p>
          <p>Для интернет-эквайринга Т-Бизнеса потребуется статус ИП и расчётный счёт. После сверки поступлений владелец сможет распределять средства по этапам и подтверждать платежи поставщикам.</p>
          <a href={repository+'/blob/main/docs/project-funding.md'}>Порядок расчётов <ArrowUpRight size={17} aria-hidden="true"/></a>
        </details>
      </div>
    </section>

    <details className="funding-creators">
      <summary><QrCode size={21} aria-hidden="true"/>Подготовить QR-код для поддержки стрима <ChevronDown size={20} aria-hidden="true"/></summary>
      <CreatorFundingKit/>
    </details>
  </div>;
}
