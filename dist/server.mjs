import http from 'node:http';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {sqliteStore} from './store.js';
import {resolve} from 'node:path';
import {createSchedule} from './schedule.mjs';
import {createDesk,newSession} from './desk.mjs';
import {createGemini} from './gemini.mjs';
import {createFreeModel} from './freemodel.mjs';
import {createGroq} from './groq.mjs';
import {createElevenLabs} from './elevenlabs.mjs';
import {createLocal} from './local.mjs';
import {loadBusiness} from './business-config.mjs';
import {createStt} from './stream-stt.mjs';
import {createMcp} from './mcp.mjs';
import {shift} from './schedule.mjs';

const profile=await loadBusiness(process.env.SLOTSWITCH_CONFIG);
const config=profile.config;
const dbPath=process.env.SLOTSWITCH_DB_PATH?.trim()||resolve('data','slotswitch.sqlite');
const store=sqliteStore(dbPath);
const schedule=createSchedule(config,store);
const setting=name=>process.env[name]?.trim()||undefined;
const gemini=createGemini({key:setting('GEMINI_API_KEY'),model:setting('GEMINI_MODEL'),
  ttsModel:setting('GEMINI_TTS_MODEL'),voice:setting('GEMINI_TTS_VOICE')});
const local=createLocal({ollama:setting('OLLAMA_BASE_URL'),model:setting('OLLAMA_MODEL'),
  whisper:setting('WHISPER_BASE_URL'),piper:setting('PIPER_BASE_URL')});
const freemodel=createFreeModel({key:setting('FREEMODEL_API_KEY'),model:setting('FREEMODEL_MODEL')});
const groq=createGroq({key:setting('GROQ_API_KEY'),model:setting('GROQ_MODEL'),sttModel:setting('GROQ_STT_MODEL'),sttLanguage:setting('GROQ_STT_LANGUAGE')});
const elevenlabs=createElevenLabs({key:setting('ELEVENLABS_API_KEY'),voiceId:setting('ELEVENLABS_VOICE_ID'),modelId:setting('ELEVENLABS_MODEL_ID')});
const cloudProvider=mode=>mode==='freemodel'?freemodel:mode==='groq'?groq:gemini;
const desk=createDesk(schedule,store,gemini,local,freemodel,groq);
const stt=createStt({key:setting('DEEPGRAM_API_KEY'),url:setting('DEEPGRAM_STT_URL')});
const mcp=createMcp({schedule,store});
const sessions=new Map();
const lifetime=12*60*60*1000;
setInterval(()=>{
  for (const [id,session] of sessions) if (Date.now()-session.activity>lifetime) sessions.delete(id);
},60000).unref();
const assets={'/':['index1.html','text/html'],'/index.html':['index.html','text/html'],'/landing.js':['landing.js','text/javascript'],'/style.css':['style.css','text/css'],
  '/favicon.ico':['favicon.ico','image/vnd.microsoft.icon'],
  '/app.js':['app.js','text/javascript'],'/hinglish.mjs':['hinglish.mjs','text/javascript'],'/audio.js':['audio.js','text/javascript'],
  '/capture-worklet.js':['capture-worklet.js','text/javascript'],
  '/stream-client.js':['stream-client.js','text/javascript'],'/stream-client.js':['stream-client.js','text/javascript']};
function json(res,status,data) {
  res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(data));
}
function getSession(req,res) {
  let id=/(?:^|;\s*)slotswitch=([a-f0-9-]{36})(?:;|$)/.exec(req.headers.cookie??'')?.[1];
  if (!sessions.has(id)) {
    id??=randomUUID();
    sessions.set(id,newSession(id));
    res.setHeader('Set-Cookie','slotswitch='+id+'; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict'+
      (req.socket.encrypted||process.env.SLOTSWITCH_SECURE_COOKIE==='1'?'; Secure':''));
  }
  const session=sessions.get(id);
  session.activity=Date.now();
  return session;
}
const server=http.createServer(async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  try {
    if(req.method==='GET' && req.url==='/api/config') {
      const today=schedule.today();
      const serviceId=schedule.business.services[0]?.id;
      const firstOpening=profile.starter&&serviceId?
        Array.from({length:14},(_,i)=>shift(today,i)).find(day=>schedule.slots({day,serviceId}).length):null;
      return json(res,200,{...schedule.business,configured:schedule.configured,starter:!!profile.starter,
        configurationError:profile.error,initialDay:firstOpening??today,
        missing:schedule.missing,today,total:store.count(),gemini:gemini.enabled,freemodel:freemodel.enabled,groq:groq.enabled,elevenlabs:elevenlabs.enabled});
    }
    const url=new URL(req.url,'http://localhost');
    if(req.method==='POST' && ['/api/desk','/api/voice/speak','/api/voice/connect'].includes(url.pathname)) {
      if(req.headers['sec-fetch-site']==='cross-site' || req.headers['content-type']!=='application/json')
        return json(res,403,{error:'Use the same-origin JSON API.'});
      const chunks=[];
      let bytes=0;
      for await (const chunk of req) {
        bytes+=chunk.length;
        if(bytes>4*1024*1024) {
          json(res,413,{error:'Recording too large. Try a shorter request.'});
          return;
        }
        chunks.push(chunk);
      }
      let body;
      try {body=JSON.parse(Buffer.concat(chunks));} catch {return json(res,400,{error:'Invalid JSON.'});}
      if(!body || typeof body!=='object' || Array.isArray(body)) return json(res,400,{error:'Invalid request.'});
      const session=getSession(req,res);
      const controller=new AbortController();
      res.once('close',()=>controller.abort());
      if(url.pathname==='/api/voice/connect'){
        if(body.type!=='offer'||typeof body.sdp!=='string'||body.sdp.length>24000)
          return json(res,400,{error:'Invalid WebRTC offer.'});
        try{
          if(!setting('DEEPGRAM_API_KEY'))throw Error('Set DEEPGRAM_API_KEY in .env for streaming transcription and restart SlotSwitch.');
          if(!cloudProvider(body.mode).enabled)
            throw Error('Set '+(body.mode==='freemodel'?'FREEMODEL_API_KEY':body.mode==='groq'?'GROQ_API_KEY':'GEMINI_API_KEY')+' in .env and restart SlotSwitch.');
          const answer=await stt.connect(body,controller.signal);
          return json(res,200,answer);
        }catch(error){
          if(!controller.signal.aborted){
            console.error('[SlotSwitch voice/connect]',error.message);
            if(body.browserSpeechFallback && setting('DEEPGRAM_API_KEY') && cloudProvider(body.mode).enabled)
              return json(res,200,{fallback:'browser',reason:error.message});
            return json(res,503,{error:error.message});
          }
          return;
        }
      }
      if(url.pathname==='/api/voice/speak'){
        const reply=session.voiceReply;
        if(!reply || !['local','gemini','groq','freemodel'].includes(reply.mode) || body.id!==reply.id)return json(res,409,{error:'That voice reply was superseded.'});
        try {
          let payload,contentType='audio/wav';
          if(reply.mode==='local')payload=await local.synthesize(reply.text,controller.signal);
          else if(reply.mode==='gemini')payload=await gemini.synthesize(reply.text,controller.signal);
          else {({audio:payload,contentType}=await elevenlabs.synthesize(reply.text,controller.signal));}
          if(session.voiceReply!==reply)return json(res,409,{error:'That voice reply was superseded.'});
          return res.writeHead(200,{'Content-Type':contentType,'Cache-Control':'no-store'}).end(payload);
        } catch(error) {
          if(!controller.signal.aborted){
            console.error('[SlotSwitch voice/speak]',error.message);
            return json(res,503,{error:error.message});
          }
          return;
        }
      }
      if(body.op==='detectSpeech'&&['local','groq'].includes(body.mode)){
        if(typeof body.audio!=='string'||body.audio.length>64000)return json(res,400,{error:'Invalid recording'});
        try{
          const text=await (body.mode==='groq'?groq:local).transcribe(body.audio,'audio/wav',controller.signal);
          return json(res,200,{text});
        }catch{return json(res,503,{text:''});}
      }
      const result=await desk.command(session,body,controller.signal);
      if(controller.signal.aborted)return;
      if((body.mode==='local'||(body.mode==='gemini'&&gemini.enabled)||((body.mode==='groq'||(body.mode==='freemodel'&&body.elevenlabs===true))&&elevenlabs.enabled)) && (body.op==='audio'||body.voice===true) && result?.reply && !result.manual){
        session.voiceReply={id:randomUUID(),mode:body.mode,text:result.reply};
        result.voiceReplyId=session.voiceReply.id;
      }
      return json(res,result?200:409,result?{...result,total:store.count()}:{superseded:true});
    }
    if(req.method==='POST' && ['/api/voice/check','/api/local/check'].includes(url.pathname)) {
      if(req.headers['sec-fetch-site']==='cross-site' || req.headers['content-type']!=='application/json')
        return json(res,403,{error:'Use the same-origin JSON API.'});
      req.resume();
      const controller=new AbortController();
      res.once('close',()=>controller.abort());
      try {
        if(url.pathname==='/api/local/check')await local.checkText(controller.signal);
        else await (url.searchParams.get('mode')==='local'?local:cloudProvider(url.searchParams.get('mode'))).check(controller.signal);
        return json(res,200,{ready:true});
      } catch(error) {
        if (!controller.signal.aborted) {
          console.error('[SlotSwitch voice/check]',error.message);
          return json(res,503,{error:error.message});
        }
        return;
      }
    }
    if(url.pathname==='/mcp') {
      if(req.method==='GET')return res.writeHead(405,{Allow:'POST','Content-Type':'application/json'}).end(JSON.stringify({error:'Use POST for MCP JSON-RPC requests.'}));
      if(req.method==='POST') {
        if(req.headers['sec-fetch-site']==='cross-site' || !(req.headers['content-type']??'').toLowerCase().startsWith('application/json'))
          return json(res,403,{error:'Use the same-origin JSON API.'});
        const chunks=[];
        let bytes=0;
        for await (const chunk of req) {
          bytes+=chunk.length;
          if(bytes>1024*1024)return json(res,413,{error:'MCP request too large.'});
          chunks.push(chunk);
        }
        let body;
        try{body=JSON.parse(Buffer.concat(chunks));}
        catch{return json(res,400,{jsonrpc:'2.0',id:null,error:{code:-32700,message:'Parse error'}});}
        const response=await mcp.handleMessage(body);
        if(!response)return res.writeHead(202,{'Cache-Control':'no-store'}).end();
        return json(res,200,response);
      }
    }
    if(req.method==='GET' && url.pathname==='/index1.html')return res.writeHead(302,{Location:'/'}).end();
    if(req.method==='GET' && Object.hasOwn(assets,url.pathname)) {
      const [file,type]=assets[url.pathname];
      const standardPolicy="default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
      const policy=file==='index1.html'
        ? standardPolicy+"; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:"
        : standardPolicy;
      res.writeHead(200,{'Content-Type':type.startsWith('text/') ? type+'; charset=utf-8' : type,'Cache-Control':'no-store',
        'Content-Security-Policy':policy})
        .end(await readFile(new URL(file,import.meta.url)));
      return;
    }
    json(res,404,{error:'Not found.'});
  } catch {
    if(!res.headersSent) json(res,500,{error:'The server could not complete this request. Try again.'});
    else res.end();
  }
});
server.listen(Number(process.env.PORT ?? 4186),process.env.HOST ?? '127.0.0.1',()=>{
  console.log('SlotSwitch listening on port '+server.address().port);
});

