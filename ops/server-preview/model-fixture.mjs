// Test protocol only. No inference and no outside connections.
import {createServer} from 'node:http';
import {createInterface} from 'node:readline';
import {isDeepStrictEqual} from 'node:util';

const input=createInterface({input:process.stdin});
const [desktop,first,mobile,second]=JSON.parse((await input[Symbol.asyncIterator]().next()).value);
const model='preview-test';
const server=createServer(async(req,res)=>{
  function reply(body){
    res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(body));
  }
  if(req.method==='GET' && req.url==='/api/v1/models'){
    return reply({models:[{type:'llm',key:model,loaded_instances:[{id:model}]}]});
  }
  if(req.method!=='POST' || req.url!=='/v1/chat/completions')return res.writeHead(404).end();
  try{
    let data='';
    req.setEncoding('utf8');
    for await(const chunk of req){
      data+=chunk;
      if(data.length>65536)return res.writeHead(413).end();
    }
    const request=JSON.parse(data);
    if(request.model!==model || request.tools || request.messages[0].role!=='system')
      return res.writeHead(400).end();
    const turns=request.messages.slice(1).map(m=>[m.role,m.content]);
    const one=[['user',desktop]];
    const two=[...one,['assistant',first],['user',mobile]];
    const content=isDeepStrictEqual(turns,one)?first:isDeepStrictEqual(turns,two)?second:null;
    if(!content)return res.writeHead(400).end();
    if(!request.messages[0].content.includes('[[avatar:'))return res.writeHead(400).end();
    const cue=content===first?'wave:happy':'nod:neutral';
    reply({choices:[{message:{role:'assistant',content:content+'\n[[avatar:'+cue+']]'}}]});
  }catch{res.writeHead(400).end()}
});
server.listen(1234,'127.0.0.1',()=>console.log('ready'));
input.on('close',()=>{server.close();server.closeAllConnections()});
