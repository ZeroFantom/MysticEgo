import {useState} from 'react';
import {QRCodeSVG} from 'qrcode.react';
import {creatorPaymentLink} from './creatorPaymentLink.mjs';

export function CreatorFundingKit(){
 const [raw,setRaw]=useState(''),[label,setLabel]=useState(''),[notice,setNotice]=useState('');
 const url=creatorPaymentLink(raw);
 async function copy(){
  if(!url)return;
  try{await navigator.clipboard.writeText(url);setNotice('Ссылка скопирована.')}
  catch{setNotice('Не удалось скопировать. Выделите ссылку вручную.')}
 }
 return <section className="studio-section" aria-labelledby="creator-funding-title">
  <h2 id="creator-funding-title">Creator Funding · Поддержка авторов</h2>
  <p>Стримеры и VTuber могут подготовить собственный QR-код для поддержки трансляции. Деньги поступают через выбранного провайдера автору, а не MysticEgo.</p>
  <p><a href="https://cloudtips.ru/donations" target="_blank" rel="noopener noreferrer">Создать страницу поддержки в CloudTips</a> · <a href="https://yookassa.ru/platezhi-dlya-samozanyatyh" target="_blank" rel="noopener noreferrer">ЮKassa для самозанятых</a></p>
  <div className="studio-card stack">
   <label>Название цели (необязательно)<input maxLength={80} value={label} onChange={e=>setLabel(e.target.value)} placeholder="Например, новая модель VRM"/></label>
   <label>Публичная ссылка CloudTips<input type="url" maxLength={512} value={raw} onChange={e=>{setRaw(e.target.value);setNotice('')}} placeholder="https://pay.cloudtips.ru/p/…"/></label>
   <p>Вставляйте только публичную ссылку получателя из своего кабинета. Не вводите ключ OBS, банковские реквизиты или API-токены. Данные остаются в этой вкладке и не отправляются на сервер.</p>
   {raw&&!url&&<p role="alert">Нужна прямая HTTPS-ссылка формата pay.cloudtips.ru/p/идентификатор без параметров.</p>}
   {url&&<>
    {label.trim()&&<strong>{label.trim()}</strong>}
    <div style={{background:'#fff',padding:12,width:'fit-content',maxWidth:'100%'}}><QRCodeSVG value={url} size={180} level="M" style={{maxWidth:'100%',height:'auto'}} title="QR-код ссылки поддержки автора"/></div>
    <label>Ссылка для описания трансляции<input readOnly value={url}/></label>
    <button className="studio-button" type="button" onClick={()=>void copy()}>Копировать ссылку</button>
    <a href={url} target="_blank" rel="noopener noreferrer">Проверить страницу получателя ↗</a>
    <p>Перед публикацией убедитесь, что платёжная страница принадлежит вам. Ссылка не подтверждает получение денег. Для OBS используйте официальный виджет из кабинета CloudTips.</p>
   </>}
   <p role="status">{notice}</p>
  </div>
  <p>Безвозмездную поддержку и оплату товаров или услуг учитывайте отдельно. Для платных заказов используйте подходящий договор и чек; налоговый режим определяется по характеру поступления. Этот инструмент не оформляет чеки, не хранит баланс и не принимает платежи.</p>
 </section>
}
