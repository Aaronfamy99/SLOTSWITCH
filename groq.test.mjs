import {test} from 'node:test';
import assert from 'node:assert/strict';
import {memoryStore} from './store.js';
import {createSchedule} from './schedule.mjs';
import {createDesk,newSession} from './desk.mjs';
import {createGroq} from './groq.mjs';
import {createElevenLabs} from './elevenlabs.mjs';

const day='2030-01-04';
function fixture(groq){
  const store=memoryStore();
  const schedule=createSchedule({
    name:'Groq Desk',
    timeZone:'America/New_York',
    services:[{id:'service',name:'Consultation',durationMinutes:30,price:'$45'}],
    hours:{fri:[['17:00','18:30']]}
  },store,()=>Date.parse('2030-01-01T00:00Z'));
  return {desk:createDesk(schedule,store,{enabled:false},{enabled:false},{enabled:false},groq),store};
}

test('desk routes audio and text requests through Groq provider',async()=>{
  const seen=[];
  const groq={
    enabled:true,
    async transcribe(audio,mime){
      seen.push({op:'transcribe',mime,bytes:audio.length});
      return 'What is the capital of Japan?';
    },
    async interpret(text){
      seen.push({op:'interpret',text});
      return {text:'The capital of Japan is Tokyo.'};
    }
  };
  const {desk}=fixture(groq);
  const caller=newSession();
  const wavHeader=Buffer.alloc(44);
  const voiceResult=await desk.command(caller,{op:'audio',mode:'groq',mime:'audio/wav',audio:wavHeader.toString('base64')});
  assert.equal(voiceResult.reply,'The capital of Japan is Tokyo.');
  assert.equal(voiceResult.transcript,'What is the capital of Japan?');
  assert.equal(seen[0].op,'transcribe');
  assert.equal(seen[1].op,'interpret');

  await desk.command(caller,{op:'search',day,serviceId:'service'});
  const bookingResult=await desk.command(caller,{op:'text',mode:'groq',text:'How much is that?'});
  assert.equal(bookingResult.reply,'$45');
});

test('createGroq validates configuration and WAV header before network calls',async()=>{
  const groq=createGroq({key:''});
  assert.equal(groq.enabled,false);
  await assert.rejects(()=>groq.check(AbortSignal.timeout(1000)),/GROQ_API_KEY/);
  const keyed=createGroq({key:'test-key'});
  assert.equal(keyed.enabled,true);
  await assert.rejects(()=>keyed.transcribe(Buffer.from('not-wav').toString('base64'),'audio/wav',AbortSignal.timeout(1000)),/WAV/);
  const silentPcm=Buffer.alloc(16000*2);
  const silentWav=Buffer.alloc(44+silentPcm.length);
  silentWav.write('RIFF',0,'ascii');silentWav.writeUInt32LE(36+silentPcm.length,4);silentWav.write('WAVE',8,'ascii');
  silentWav.write('fmt ',12,'ascii');silentWav.writeUInt32LE(16,16);silentWav.writeUInt16LE(1,20);silentWav.writeUInt16LE(1,22);
  silentWav.writeUInt32LE(16000,24);silentWav.writeUInt32LE(32000,28);silentWav.writeUInt16LE(2,32);silentWav.writeUInt16LE(16,34);
  silentWav.write('data',36,'ascii');silentWav.writeUInt32LE(silentPcm.length,40);
  assert.equal(await keyed.transcribe(silentWav.toString('base64'),'audio/wav',AbortSignal.timeout(1000)),'');
});

test('createElevenLabs validates key and voiceId configuration',async()=>{
  const disabled=createElevenLabs({key:''});
  assert.equal(disabled.enabled,false);
  await assert.rejects(()=>disabled.synthesize('Hello',AbortSignal.timeout(1000)),/ELEVENLABS_API_KEY/);
  const noVoice=createElevenLabs({key:'sk_test',voiceId:''});
  assert.equal(noVoice.enabled,false);
  await assert.rejects(()=>noVoice.synthesize('Hello',AbortSignal.timeout(1000)),/ELEVENLABS_VOICE_ID/);
});

test('recorded speech uses the same automatic booking flow as streamed speech',async()=>{
  const {desk,store}=fixture({enabled:true,transcribe:async()=> 'Make a consultation appointment Friday at 5 PM.'});
  const session=newSession();
  const result=await desk.command(session,{op:'audio',mode:'groq',mime:'audio/wav',audio:Buffer.alloc(44).toString('base64')});
  assert.equal(result.outcome,'booked');
  assert.equal(store.mine(session.owner).length,1);
});

test('Groq multilingual transcription leaves language detection automatic',async(t)=>{
  const original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original;});
  let form;
  globalThis.fetch=async(url,options)=>{
    form=options.body;
    return new Response(JSON.stringify({text:'कल शाम पाँच बजे meeting book करो'}),{headers:{'Content-Type':'application/json'}});
  };
  const wav=Buffer.alloc(44+16000);
  wav.write('RIFF');wav.write('WAVEfmt ',8);wav.write('data',36);
  for(let i=44;i<wav.length;i+=2)wav.writeInt16LE(1500,i);
  const provider=createGroq({key:'test'});
  const result=await provider.transcribe(wav.toString('base64'),'audio/wav',new AbortController().signal);
  assert.equal(form.has('language'),false);
  assert.match(form.get('prompt'),/Hinglish/);
  assert.equal(result,'कल शाम पाँच बजे meeting book करो');
});
