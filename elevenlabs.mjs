const endpoint='https://api.elevenlabs.io/v1/text-to-speech/';

export function createElevenLabs({key='',voiceId='EXAVITQu4vr4xnSDxMaL',modelId='eleven_flash_v2_5'}={}){
  return {
    enabled:Boolean(key&&voiceId),
    async synthesize(text,signal){
      if(!key)throw Error('Set ELEVENLABS_API_KEY in .env and restart SlotSwitch.');
      if(!voiceId)throw Error('Set ELEVENLABS_VOICE_ID in .env and restart SlotSwitch.');
      let response;
      try{
        response=await fetch(endpoint+encodeURIComponent(voiceId),{
          method:'POST',
          signal:AbortSignal.any([signal,AbortSignal.timeout(25000)]),
          headers:{'xi-api-key':key,'Content-Type':'application/json',Accept:'audio/mpeg'},
          body:JSON.stringify({text:String(text??'').slice(0,1200),model_id:modelId})
        });
      }catch{throw Error('ElevenLabs TTS is unreachable. Check the server network.');}
      if(!response.ok){
        const details=await response.json().catch(()=>null);
        const msg=details?.detail?.message||details?.error?.message||'ElevenLabs TTS failed (HTTP '+response.status+').';
        throw Error(msg);
      }
      const audio=Buffer.from(await response.arrayBuffer());
      if(!audio.length)throw Error('ElevenLabs TTS returned empty audio.');
      return {audio,contentType:response.headers.get('content-type')||'audio/mpeg'};
    }
  };
}
