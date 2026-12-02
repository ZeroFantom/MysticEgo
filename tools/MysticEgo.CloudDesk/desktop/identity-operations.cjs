// No renderer-supplied URL, account token, topology token or workload key.
function identityOperationsUrl(packaged,value){
 if(packaged||typeof value!=='string'||value.length>100)return null;
 try{
  const url=new URL(value);
  if(url.protocol!=='https:'||!['localhost','127.0.0.1'].includes(url.hostname)||url.username||url.password||
   url.pathname!=='/'||url.search||url.hash||!(value===url.origin||value===url.origin+'/'))return null;
  return url.origin+'/infrastructure/capacity';
 }catch{return null}
}
module.exports={identityOperationsUrl};
