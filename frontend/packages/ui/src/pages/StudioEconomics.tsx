import {useLocale, usePresentation} from '../app/presentation';
import {useState} from 'react';

const assumptions = [
  {key: 'investment', label: 'Стартовые вложения, ₽', value: 600_000, step: 10_000, max: 50_000_000},
  {key: 'sites', label: 'Платящих площадок', value: 12, step: 1, max: 1_000},
  {key: 'price', label: 'Выручка с площадки в месяц, ₽', value: 14_000, step: 500, max: 500_000},
  {key: 'variable', label: 'Расходы на площадку в месяц, ₽', value: 3_000, step: 500, max: 500_000},
  {key: 'reserve', label: 'Резерв на налоги и комиссии, % выручки', value: 8, step: 1, max: 100},
  {key: 'fixed', label: 'Постоянные расходы в месяц, ₽', value: 80_000, step: 1_000, max: 5_000_000},
] as const;

type InputKey = typeof assumptions[number]['key'];
const example: Record<InputKey, number> = {
  investment: assumptions[0].value,
  sites: assumptions[1].value,
  price: assumptions[2].value,
  variable: assumptions[3].value,
  reserve: assumptions[4].value,
  fixed: assumptions[5].value,
};
const months = [0, 3, 6, 9, 12, 18, 24];

export function StudioEconomics() {
  const t = useLocale();
  const {value:{language}} = usePresentation();
  const currency = new Intl.NumberFormat(language, {style:'currency', currency:'RUB', maximumFractionDigits:0});
  const duration = new Intl.NumberFormat(language, {style:'unit', unit:'month', unitDisplay:'short'});
  const [values, setValues] = useState(example);
  const {investment, sites, price, variable, fixed, reserve} = values;
  const revenue = sites * price;
  const monthlyReserve = Math.round(revenue * reserve / 100);
  const monthlyCash = revenue - sites * variable - fixed - monthlyReserve;
  const payback = investment === 0 ? 0 : monthlyCash > 0 ? Math.ceil(investment / monthlyCash) : null;
  const rows = months.map(month => ({month, total: monthlyCash * month - investment}));
  const scale = Math.max(1, ...rows.map(row => Math.abs(row.total)));

  return <section id="model" className="studio-section economics" aria-labelledby="economics-title">
    <div className="studio-section-heading">
      <h2 id="economics-title">{t('Экономика пилота')}</h2>
      <p>{t('Редактируемый сценарий. Исходные цифры условные и не отражают выручку, цены или бюджет MysticEgo.')}</p>
    </div>
    <div className="economics-layout">
      <fieldset>
        <legend>{t('Допущения')}</legend>
        {assumptions.map(({key, label, step, max}) => <label key={key}>
          <span>{t(label)}</span>
          <input type="number" min="0" max={max} step={step} value={values[key]}
            onChange={event => {
              const amount = event.target.valueAsNumber;
              setValues(previous => ({...previous, [key]: Number.isFinite(amount) ? Math.min(max, Math.max(0, Math.floor(amount))) : 0}));
            }}/>
        </label>)}
        <button type="button" className="studio-button" onClick={() => setValues(example)}>{t('Сбросить пример')}</button>
      </fieldset>
      <div className="economics-results">
        <dl className="economics-metrics" aria-live="polite">
          <div><dt>{t('Выручка в месяц')}</dt><dd>{currency.format(revenue)}</dd></div>
          <div><dt>{t('Резерв в месяц')}</dt><dd>{currency.format(monthlyReserve)}</dd></div>
          <div><dt>{t('Остаток за месяц')}</dt><dd>{currency.format(monthlyCash)}</dd></div>
          <div><dt>{t('Окупаемость пилота')}</dt><dd>{payback === null ? t('Не окупается') : duration.format(payback)}</dd></div>
        </dl>
        <figure>
          <figcaption>{t('Накопленный денежный поток')}</figcaption>
          {rows.map(({month, total}) => <div className="economics-row" key={month}>
            <span>{duration.format(month)}</span>
            <span className="economics-track" aria-hidden="true">
              <span className="loss" style={{transform: 'scaleX(' + Math.max(0, -total) / scale + ')'}}/>
              <span className="gain" style={{transform: 'scaleX(' + Math.max(0, total) / scale + ')'}}/>
            </span>
            <span>{currency.format(total)}</span>
          </div>)}
        </figure>
      </div>
    </div>
    <p className="studio-note">{t('Модель предполагает постоянное число площадок с первого месяца. Процент резерва задаёт пользователь. Для примера заложено 8% на налоги и банковские расходы. Фактические ставки и комиссии зависят от договора и статуса заказчика. Сезонность и рост продаж модель не учитывает. Срок окупаемости округлён вверх до полного месяца.')}</p>
  </section>;
}
