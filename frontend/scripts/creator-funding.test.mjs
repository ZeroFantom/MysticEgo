import test from 'node:test';
import assert from 'node:assert/strict';
import {creatorPaymentLink} from '../packages/ui/src/pages/creatorPaymentLink.mjs';
test('accepts only a direct public recipient link',()=>{
 assert.equal(creatorPaymentLink(' https://pay.cloudtips.ru/p/0ac8d7f7 '),'https://pay.cloudtips.ru/p/0ac8d7f7');
 for(const bad of ['http://pay.cloudtips.ru/p/id','https://pay.cloudtips.ru.evil.test/p/id','https://pay.cloudtips.ru@evil.test/p/id','https://stream.cloudtips.ru/s/secret','https://pay.cloudtips.ru/p/id?token=secret','https://pay.cloudtips.ru/p/id#secret','https://pay.cloudtips.ru/p/../id','javascript:alert(1)','https://pay.cloudtips.ru:443/p/id','https://pay.cloudtips.ru/p/%2f','',null]) assert.equal(creatorPaymentLink(bad),null,String(bad));
});
