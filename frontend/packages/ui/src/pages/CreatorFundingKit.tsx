import {useLocale} from '../app/presentation';
import {useState} from 'react';
import {QRCodeSVG} from 'qrcode.react';
import {creatorPaymentLink} from './creatorPaymentLink.mjs';

export function CreatorFundingKit(){
 const t = useLocale();
 const [raw,setRaw]=useState(''),[label,setLabel]=useState(''),[notice,setNotice]=useState('');
 const url=creatorPaymentLink(raw);
 async function copy(){
  if(!url)return;
  try{await navigator.clipboard.writeText(url);setNotice('Ссылка скопирована.')}
  catch{setNotice('Не удалось скопировать. Выделите ссылку вручную.')}
 }
 return <section className="studio-section" aria-labelledby="creator-funding-title">
  <h2 id="creator-funding-title">{t('Creator Funding · Поддержка авторов')}</h2>
  <p>{t('Стримеры и VTuber могут подготовить собственный QR-код для поддержки трансляции. Деньги поступают через выбранного провайдера автору, а не MysticEgo.')}</p>
  <p><a href="https://cloudtips.ru/donations" target="_blank" rel="noopener noreferrer">{t('Создать страницу поддержки в CloudTips')}</a> · <a href="https://yookassa.ru/platezhi-dlya-samozanyatyh" target="_blank" rel="noopener noreferrer">{t('ЮKassa для самозанятых')}</a></p>
  <div className="studio-card stack">
   <label>{t('Название цели (необязательно)')}<input maxLength={80} value={label} onChange={e=>setLabel(e.target.value)} placeholder={t('Например, новая модель VRM')}/></label>
   <label>{t('Публичная ссылка CloudTips')}<input type="url" maxLength={512} value={raw} onChange={e=>{setRaw(e.target.value);setNotice('')}} placeholder="https://pay.cloudtips.ru/p/…"/></label>
   <p>{t('Вставляйте только публичную ссылку получателя из своего кабинета. Не вводите ключ OBS, банковские реквизиты или API-токены. Данные остаются в этой вкладке и не отправляются на сервер.')}</p>
   {raw&&!url&&<p role="alert">{t('Нужна прямая HTTPS-ссылка формата pay.cloudtips.ru/p/идентификатор без параметров.')}</p>}
   {url&&<>
    {label.trim()&&<strong>{label.trim()}</strong>}
    <div style={{background:'#fff',padding:12,width:'fit-content',maxWidth:'100%'}}><QRCodeSVG value={url} size={180} level="M" style={{maxWidth:'100%',height:'auto'}} title={t('QR-код ссылки поддержки автора')}/></div>
    <label>{t('Ссылка для описания трансляции')}<input readOnly value={url}/></label>
    <button className="studio-button" type="button" onClick={()=>void copy()}>{t('Копировать ссылку')}</button>
    <a href={url} target="_blank" rel="noopener noreferrer">{t('Проверить страницу получателя ↗')}</a>
    <p>{t('Перед публикацией убедитесь, что платёжная страница принадлежит вам. Ссылка не подтверждает получение денег. Для OBS используйте официальный виджет из кабинета CloudTips.')}</p>
   </>}
   <p role="status">{notice && t(notice)}</p>
  </div>
  <p>{t('Безвозмездную поддержку и оплату товаров или услуг учитывайте отдельно. Для платных заказов используйте подходящий договор и чек. Налоговый режим зависит от характера поступления. Этот инструмент не оформляет чеки, не хранит баланс и не принимает платежи.')}</p>
 </section>
}
