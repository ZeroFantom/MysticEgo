// Strict public recipient link only: no secret widget URLs, arbitrary redirects or network calls.
export function creatorPaymentLink(raw){
 if(typeof raw!=='string'||raw.length>512)return null;
 const value=raw.trim();
 if(!/^https:\/\/pay\.cloudtips\.ru\/p\/[A-Za-z0-9_-]{1,128}\/?$/.test(value))return null;
 return value.replace(/\/$/,'');
}
