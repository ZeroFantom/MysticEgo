// Timeweb reports floating IPs independently of the VPS list. A failed poll
// retains its previous data in usePoll, so do not reuse an old zero.
export function floatingIpStatus(poll,now){
  const {total,unbound}=poll.data?.floatingIps??{};
  if(poll.error||!poll.at||now-poll.at>=45000||
    !Number.isSafeInteger(total)||!Number.isSafeInteger(unbound)||unbound<0||unbound>total){
    return {warning:true,message:'Не удалось проверить все публичные IP в Timeweb. Даже после удаления VPS возможны списания за адреса. Проверьте раздел публичных IP в панели Timeweb.'};
  }
  const counts=`Публичные IP Timeweb · всего ${total} · без привязки ${unbound}.`;
  return {warning:unbound>0,message:unbound>0
    ?counts+' За непривязанные адреса могут продолжаться списания даже после удаления VPS. Проверьте адреса в панели Timeweb.'
    :counts};
}
