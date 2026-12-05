import {schedulingTools,schedulingInstruction} from './gemini.mjs';

const chatEndpoint='https://api.groq.com/openai/v1/chat/completions';
const sttEndpoint='https://api.groq.com/openai/v1/audio/transcriptions';

function toJsonSchema(node){
  if(!node||typeof node!=='object')return node;
  if(Array.isArray(node))return node.map(toJsonSchema);
  const out={};
  for(const [k,v] of Object.entries(node)){
    out[k]=k==='type'&&typeof v==='string'?v.toLowerCase():toJsonSchema(v);
  }
  return out;
}

const groqTools=schedulingTools.map(tool=>({
  type:'function',
  function:{...tool,parameters:toJsonSchema(tool.parameters)}
}));

const groqInstruction=schedulingInstruction+' Reply in plain spoken sentences without markdown bullets or asterisks, match the caller’s language, including natural Hindi-English mixed speech.';

function normalizeSpeechWav(bytes){
  const pcmStart=44;
  if(bytes.length<pcmStart+8000)return null; // Ignore clips shorter than 250 ms.
  let squared=0,peak=0,samples=(bytes.length-pcmStart)>>1;
  for(let offset=pcmStart;offset+1<bytes.length;offset+=2){
    const sample=bytes.readInt16LE(offset);
    squared+=sample*sample;
    peak=Math.max(peak,Math.abs(sample));
  }
  const rms=Math.sqrt(squared/Math.max(1,samples));
  if(rms<18||peak<120)return null; // Ignore silence / low floor noise to prevent Whisper hallucinations.
  if(peak>=2000)return bytes;
  const gain=Math.min(8,2400/peak);
  const boosted=Buffer.from(bytes);
  for(let offset=pcmStart;offset+1<boosted.length;offset+=2){
    const scaled=Math.round(boosted.readInt16LE(offset)*gain);
    boosted.writeInt16LE(Math.max(-32768,Math.min(32767,scaled)),offset);
  }
  return boosted;
}

export function createGroq({key='',model='openai/gpt-oss-120b',sttModel='whisper-large-v3-turbo',sttLanguage='auto'}={}){
  let checkedUntil=0;

  async function* stream(text,instruction,signal,useTools=false){
    if(!key)throw Error('Set GROQ_API_KEY in .env and restart SlotSwitch.');
    let response;
    try{
      response=await fetch(chatEndpoint,{
        method:'POST',signal:AbortSignal.any([signal,AbortSignal.timeout(45000)]),
        headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
        body:JSON.stringify({
          model,stream:true,
          messages:[{role:'system',content:instruction},{role:'user',content:text}],
          ...(useTools?{tools:groqTools,tool_choice:'auto'}:{})
        })
      });
    }catch{throw Error('Groq did not connect. Check the server network and retry.');}
    if(!response.ok){
      const errBody=await response.json().catch(()=>null);
      if([401,403].includes(response.status))throw Error('Groq rejected the API key or model access. Check GROQ_API_KEY and GROQ_MODEL.');
      if([402,429].includes(response.status))throw Error('Groq quota or rate limit reached. Retry shortly.');
      if(response.status===404)throw Error('Groq model unavailable. Check GROQ_MODEL.');
      throw Error(errBody?.error?.message||'Groq request failed (HTTP '+response.status+').');
    }
    let buffer='';
    for await(const chunk of response.body.pipeThrough(new TextDecoderStream())){
      buffer+=chunk;
      let next;
      while((next=buffer.indexOf('\n'))>=0){
        const line=buffer.slice(0,next).trim();
        buffer=buffer.slice(next+1);
        if(!line.startsWith('data:'))continue;
        const data=line.slice(5).trim();
        if(data==='[DONE]')return;
        const event=JSON.parse(data);
        if(event.error)throw Error(event.error.message||'Groq returned an error during its reply.');
        const delta=event.choices?.[0]?.delta;
        if(delta)yield delta;
      }
    }
  }

  return {
    enabled:Boolean(key),
    async check(signal){
      if(Date.now()<checkedUntil)return;
      for await(const delta of stream('Reply only OK.','Reply only OK.',signal)){
        if(delta.content?.trim()){checkedUntil=Date.now()+5*60*1000;return;}
      }
      throw Error('Groq returned no text. Check GROQ_MODEL access.');
    },
    async transcribe(audio,mime,signal){
      if(!key)throw Error('Set GROQ_API_KEY in .env and restart SlotSwitch.');
      const bytes=Buffer.from(audio,'base64');
      if(bytes.length<46||bytes.length>4*1024*1024||bytes.toString('ascii',0,4)!=='RIFF'||
        bytes.toString('ascii',8,16)!=='WAVEfmt '||bytes.toString('ascii',36,40)!=='data')
        throw Error('Groq voice expects a short WAV recording.');
      const normalized=normalizeSpeechWav(bytes);
      if(!normalized)return '';
      const form=new FormData();
      form.set('file',new Blob([normalized],{type:mime||'audio/wav'}),'turn.wav');
      form.set('model',sttModel);
      if(sttLanguage&&sttLanguage!=='auto')form.set('language',sttLanguage);
      form.set('prompt','Hindi, English, and Hinglish appointment conversations. Preserve the spoken language and names. Appointment, booking, haircut, meeting, reschedule, cancel. कल शाम पाँच बजे, सुबह साढ़े दस, बुक करो, कैंसल मत करना.');
      form.set('response_format','json');
      form.set('temperature','0');
      let response;
      try{
        response=await fetch(sttEndpoint,{
          method:'POST',signal:AbortSignal.any([signal,AbortSignal.timeout(30000)]),
          headers:{Authorization:'Bearer '+key},
          body:form
        });
      }catch{throw Error('Groq speech transcription is unreachable. Check the server network.');}
      if(!response.ok){
        const errBody=await response.json().catch(()=>null);
        if([401,403].includes(response.status))throw Error('Groq refused speech credentials. Check GROQ_API_KEY.');
        if(response.status===429)throw Error('Groq speech rate limit reached. Retry shortly.');
        throw Error(errBody?.error?.message||'Groq transcription failed (HTTP '+response.status+').');
      }
      const data=await response.json().catch(()=>null);
      if(typeof data?.text!=='string')throw Error('Groq returned no usable transcript.');
      return data.text.trim().slice(0,1500);
    },
    async interpret(text,context,signal){
      const calls=new Map();
      let reply='';
      for await(const delta of stream(JSON.stringify({context,caller:text}),groqInstruction,signal,true)){
        if(delta.content)reply+=delta.content;
        for(const item of delta.tool_calls??[]){
          const index=item.index??0;
          const call=calls.get(index)??{name:'',args:''};
          call.name+=item.function?.name??'';
          call.args+=item.function?.arguments??'';
          calls.set(index,call);
        }
      }
      for(const call of calls.values()){
        if(!schedulingTools.some(tool=>tool.name===call.name))continue;
        try{return {name:call.name,args:JSON.parse(call.args)};}catch{continue;}
      }
      const trimmed=reply.trim();
      if(trimmed)return {text:trimmed};
    }
  };
}
