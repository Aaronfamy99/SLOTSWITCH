export const schedulingTools = [
  ['business_info','Answer an owner-configured FAQ, price, hours, or business information question',
    {topic:{type:'STRING'}},['topic']],
  ['find_slots','Find real openings. Use an ISO local date and an optional earliest local minute, service ID, staff ID, or exact local minute.',
    {day:{type:'STRING'},serviceId:{type:'STRING'},staffId:{type:'STRING'},after:{type:'INTEGER'},before:{type:'INTEGER'},at:{type:'INTEGER'}},['day']],
  ['request_action','Select an offered slot, begin management verification, or request a cancellation proposal. This tool cannot commit.',
    {action:{type:'STRING',enum:['select','manage','cancel']},slotId:{type:'STRING'}},['action']]
].map(([name,description,properties,required])=>({name,description,parameters:{type:'OBJECT',properties,required}}));

export const schedulingInstruction='Use the scheduling tools for appointments, openings, prices, business hours, and configured FAQs. Dates use the business time zone. Resolve weekdays on or after today, use offered IDs for ordinal choices, interpret morning as before noon, and use the verified appointment service for moves. When multiple services exist, leave serviceId unset unless the caller requests one or already selected one. Route prices with topic price, hours with hours, and FAQs with the exact configured question. Never confirm bookings or invent appointment slots or business policies. Understand English, Hindi in Devanagari, and Romanized Hinglish, including language switches within a sentence. Reply in the language the caller uses, with concise natural Hinglish for mixed requests. For spoken replies, write Hindi words in Devanagari and English words in Latin script, for example: आपकी meeting कल शाम पाँच बजे है. Avoid Romanized Hindi in replies because it is mispronounced by English speech engines. Preserve the original spelling of names. Use full words instead of chat abbreviations. Preserve names and service IDs. Interpret kal as tomorrow only for an explicitly future request. Ask for an exact date for ambiguous kal or parson; ask AM or PM for an ambiguous hour. Understand subah (morning), dopahar (afternoon), shaam (evening), saadhe (half past), sawa (quarter past), paune (quarter to), and Hindi weekdays. Respect negation such as cancel mat karna or cancel nahi karna. Never act on a negated request or assume confirmation from polite filler. Examples: kal shaam paanch baje haircut book karo means request a haircut tomorrow at 17:00; doosra wala means the second offered choice. For general or unrelated questions outside scheduling and business info, answer directly, accurately, and concisely in plain spoken sentences. OUTPUT SCRIPT REQUIREMENT: Every Hindi word in your answer MUST use Devanagari, even if the caller uses Roman letters or requests Hinglish. Only actual English words and proper names may use Latin letters. Write नमस्ते, मैं, आपकी, मदद, कर सकता हूँ, कल, बजे; never Namaste, main, aapki, madad, kar sakta hoon, kal, baje. Example Hinglish answer: नमस्ते! मैं आपकी appointment book करने में मदद कर सकता हूँ। कौन सी service चाहिए?';

function pcmToWav(pcm,sampleRate=24000,channels=1,bitsPerSample=16){
  const header=Buffer.alloc(44);
  const byteRate=sampleRate*channels*(bitsPerSample/8);
  const blockAlign=channels*(bitsPerSample/8);
  header.write('RIFF',0,'ascii');
  header.writeUInt32LE(36+pcm.length,4);
  header.write('WAVE',8,'ascii');
  header.write('fmt ',12,'ascii');
  header.writeUInt32LE(16,16);
  header.writeUInt16LE(1,20);
  header.writeUInt16LE(channels,22);
  header.writeUInt32LE(sampleRate,24);
  header.writeUInt32LE(byteRate,28);
  header.writeUInt16LE(blockAlign,32);
  header.writeUInt16LE(bitsPerSample,34);
  header.write('data',36,'ascii');
  header.writeUInt32LE(pcm.length,40);
  return Buffer.concat([header,pcm]);
}

export function createGemini({key='',model='gemini-3.5-flash-lite',ttsModel='gemini-2.5-flash-preview-tts',voice='Alnilam'}={}) {
  let checkedUntil=0;
  async function* stream(text,instruction,signal,useTools=false) {
    if(!key)throw Error('Set GEMINI_API_KEY in .env and restart SlotSwitch.');
    let response;
    try {
      response=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(model)+':streamGenerateContent?alt=sse',{
        method:'POST',signal:AbortSignal.any([signal,AbortSignal.timeout(25000)]),
        headers:{'content-type':'application/json','x-goog-api-key':key},
        body:JSON.stringify({systemInstruction:{parts:[{text:instruction}]},contents:[{role:'user',parts:[{text}]}],
          ...(useTools?{tools:[{functionDeclarations:schedulingTools}],toolConfig:{functionCallingConfig:{mode:'AUTO'}}}:{})})
      });
    }catch{throw Error('Gemini text is unreachable. Check the server connection and retry.');}
    if(!response.ok){
      const details=await response.json().catch(()=>null);
      if(response.status===402||/free tier is not available|set up billing|billing (?:is )?(?:disabled|required)/i.test(details?.error?.message??''))
        throw Error('Gemini text needs billing on this Google AI project. Enable billing or use a key with generation access.');
      if(response.status===429)throw Error('Gemini text quota reached. Check Google AI Studio quota.');
      if(response.status===404)throw Error('Gemini text model unavailable. Check GEMINI_MODEL.');
      throw Error('Gemini text request failed (HTTP '+response.status+'). Check the API key and model access.');
    }
    let buffer='';
    for await(const chunk of response.body.pipeThrough(new TextDecoderStream())){
      buffer+=chunk;
      let next;
      while((next=buffer.indexOf('\n'))>=0){
        const line=buffer.slice(0,next).trim();buffer=buffer.slice(next+1);
        if(!line.startsWith('data: '))continue;
        const event=JSON.parse(line.slice(6));
        if(event.error)throw Error('The Gemini text stream ended with a provider error.');
        yield* (event.candidates?.[0]?.content?.parts??[]).filter(part=>!part.thought);
      }
    }
  }
  return {
    enabled:Boolean(key),
    async check(signal){
      if(Date.now()<checkedUntil)return;
      for await(const part of stream('Reply with OK.','Return only OK.',signal)){
        if(part.text?.trim()){checkedUntil=Date.now()+5*60*1000;return;}
      }
      throw Error('Gemini text returned no response. Check model access.');
    },
    async interpret(text,context,signal){
      let reply='';
      for await(const part of stream(JSON.stringify({context,caller:text}),schedulingInstruction,signal,true)){
        if(part.functionCall)return part.functionCall;
        if(part.text)reply+=part.text;
      }
      const trimmed=reply.trim();
      if(trimmed)return {text:trimmed};
    },
    async synthesize(text,signal){
      if(!key)throw Error('Set GEMINI_API_KEY in .env and restart SlotSwitch.');
      let response;
      try{
        response=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(ttsModel)+':generateContent',{
          method:'POST',signal:AbortSignal.any([signal,AbortSignal.timeout(25000)]),
          headers:{'content-type':'application/json','x-goog-api-key':key},
          body:JSON.stringify({
            contents:[{role:'user',parts:[{text:'Read only the text below aloud. Use clear conversational Indian English for English words and natural Hindi pronunciation for Devanagari words. Switch languages smoothly within a sentence. Pronounce appointment times, dates and names carefully at a steady natural pace. Do not translate, answer, add words, or read these instructions:\n'+String(text??'').slice(0,1200)}]}],
            generationConfig:{responseModalities:['AUDIO'],speechConfig:{voiceConfig:{prebuiltVoiceConfig:{voiceName:voice}}}}
          })
        });
      }catch{throw Error('Gemini TTS is unreachable. Check the server connection and retry.');}
      if(!response.ok){
        const details=await response.json().catch(()=>null);
        if(response.status===429)throw Error('Gemini TTS quota reached.');
        throw Error(details?.error?.message||'Gemini TTS failed (HTTP '+response.status+').');
      }
      const data=await response.json().catch(()=>null);
      const inline=data?.candidates?.[0]?.content?.parts?.find(part=>part.inlineData?.data)?.inlineData;
      if(!inline?.data)throw Error('Gemini TTS returned no audio.');
      const audio=Buffer.from(inline.data,'base64');
      if(/wav/i.test(inline.mimeType??''))return audio;
      const rateMatch=/rate=(\d+)/i.exec(inline.mimeType??'');
      return pcmToWav(audio,rateMatch?Number(rateMatch[1]):24000);
    }
  };
}
