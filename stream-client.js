function openBrowserStt(signal,events,SpeechRecognition){
  let rec=null,closed=false,muted=false,starting=true,networkErrors=0;
  let pendingFinal='',lastInterim='',finishTimer=null,restartTimer=null;
  const ready=Promise.withResolvers();
  ready.promise.catch(()=>{});
  function stopRecognition(){
    clearTimeout(restartTimer);restartTimer=null;
    if(!rec)return;
    const old=rec;rec=null;
    old.onstart=old.onresult=old.onspeechstart=old.onerror=old.onend=null;
    try{old.abort();}catch{}
  }
  function close(){
    if(closed)return;
    closed=true;
    clearTimeout(finishTimer);finishTimer=null;
    stopRecognition();
  }
  function fail(message){
    if(closed)return;
    close();
    if(starting){starting=false;ready.reject(Error(message));}
    else events.error(message);
  }
  function flushFinal(text){
    pendingFinal='';lastInterim='';
    clearTimeout(finishTimer);finishTimer=null;
    if(text)events.receive({event:'final',text});
  }
  function startRecognition(){
    if(closed||muted||rec)return;
    const instance=new SpeechRecognition();
    rec=instance;
    instance.continuous=true;
    instance.interimResults=true;
    instance.lang='hi-IN'; // Fallback recognition for Hindi-English mixed calls.
    let consumed=0;
    instance.onstart=()=>{
      if(rec!==instance)return;
      networkErrors=0;
      if(starting){starting=false;ready.resolve();}
    };
    instance.onspeechstart=()=>{
      if(rec===instance&&!closed&&!muted)events.receive({event:'speech'});
    };
    instance.onresult=event=>{
      if(rec!==instance||closed||muted)return;
      let interim='',finalized='';
      for(let i=consumed;i<event.results.length;i++){
        const result=event.results[i];
        const transcript=result[0]?.transcript?.trim()??'';
        if(result.isFinal){
          consumed=i+1;
          if(transcript)finalized+=(finalized?' ':'')+transcript;
        }else if(transcript){
          interim+=(interim?' ':'')+transcript;
        }
      }
      if(finalized)pendingFinal=(pendingFinal?pendingFinal+' ':'')+finalized;
      lastInterim=interim;
      const combined=[pendingFinal,lastInterim].filter(Boolean).join(' ').trim();
      if(combined)events.receive({event:'partial',text:combined});
      if(finalized&&!lastInterim)flushFinal(pendingFinal.trim());
    };
    instance.onerror=event=>{
      if(rec!==instance||closed)return;
      if(event.error==='no-speech'||event.error==='aborted')return;
      if(['not-allowed','service-not-allowed','audio-capture'].includes(event.error)){
        fail('Browser speech recognition could not access the microphone.');
        return;
      }
      if(event.error==='network'&&!starting&&++networkErrors<=2)return;
      fail(event.error==='network'?
        'Browser speech recognition could not reach its speech service.':
        'Browser speech recognition failed ('+event.error+').');
    };
    instance.onend=()=>{
      if(rec!==instance)return;
      rec=null;
      if(!closed&&!muted)restartTimer=setTimeout(startRecognition,150);
    };
    try{instance.start();}
    catch{fail('Could not start browser speech recognition.');}
  }
  const abort=()=>fail('Voice setup cancelled.');
  signal.addEventListener('abort',abort,{once:true});
  startRecognition();
  return ready.promise.then(()=>({
    capturesMicrophone:true,
    close,
    cleanTurn:()=>{
      if(closed)return;
      stopRecognition();
      muted=false;pendingFinal='';lastInterim='';
      clearTimeout(finishTimer);finishTimer=null;
      startRecognition();
    },
    finish:()=>{
      if(closed||muted)return;
      const text=[pendingFinal,lastInterim].filter(Boolean).join(' ').trim();
      if(text){
        stopRecognition();
        flushFinal(text);
        if(!closed&&!muted)restartTimer=setTimeout(startRecognition,150);
      }else if(!finishTimer){
        finishTimer=setTimeout(()=>{
          finishTimer=null;
          const delayed=[pendingFinal,lastInterim].filter(Boolean).join(' ').trim();
          if(delayed)flushFinal(delayed);
          else events.receive({event:'unheard',text:'No complete question was heard. Try again or choose Type instead.'});
        },1500);
      }
    },
    mute:value=>{
      if(closed)return;
      muted=Boolean(value);
      if(muted){
        pendingFinal='';lastInterim='';
        clearTimeout(finishTimer);finishTimer=null;
        stopRecognition();
      }else{
        startRecognition();
      }
    },
    send:()=>{}
  })).finally(()=>signal.removeEventListener('abort',abort));
}

export async function openStt(signal,events,mode){
  if(!window.RTCPeerConnection)throw Error('This browser does not support WebRTC voice.');
  const SpeechRecognition=window.SpeechRecognition||window.webkitSpeechRecognition;
  const peer=new RTCPeerConnection({iceServers:[]});
  const channel=peer.createDataChannel('slotswitch-pcm',{ordered:true,maxRetransmits:1});
  const ready=Promise.withResolvers();
  // Startup can fail before negotiation reaches the ready wait.
  ready.promise.catch(()=>{});
  let started=false,closed=false;
  const close=()=>{if(closed)return;closed=true;channel.close();peer.close();};
  const fail=message=>{
    if(closed)return;
    close();
    if(started)events.error(message);
    else ready.reject(Error(message));
  };
  const abort=()=>fail('Voice setup cancelled.');
  signal.addEventListener('abort',abort,{once:true});
  const timeout=setTimeout(()=>fail('Voice setup timed out. Retry voice.'),58000);
  channel.binaryType='arraybuffer';
  channel.onmessage=({data})=>{
    let message;
    try{message=JSON.parse(data);}catch{return;}
    if(message.event==='ready'){started=true;ready.resolve();}
    if(message.event==='error')fail(message.text);
    if(started&&!closed&&['speech','partial','final','unheard'].includes(message.event))events.receive(message);
  };
  channel.onclose=()=>fail('The streaming speech connection dropped. Retry voice.');
  peer.onconnectionstatechange=()=>{
    if(['failed','closed','disconnected'].includes(peer.connectionState))fail('WebRTC disconnected. Retry voice.');
  };
  try{
    await peer.setLocalDescription(await peer.createOffer());
    await new Promise(resolve=>{
      const complete=()=>{peer.removeEventListener('icecandidate',ice);signal.removeEventListener('abort',complete);clearTimeout(wait);resolve();};
      const ice=event=>{if(!event.candidate)complete();};
      const wait=setTimeout(complete,1800);
      peer.addEventListener('icecandidate',ice);
      signal.addEventListener('abort',complete,{once:true});
      if(peer.iceGatheringState==='complete')complete();
    });
    if(closed)await ready.promise;
    const response=await fetch('/api/voice/connect',{method:'POST',signal,headers:{'Content-Type':'application/json'},
      body:JSON.stringify({type:'offer',sdp:peer.localDescription.sdp,mode,browserSpeechFallback:Boolean(SpeechRecognition)})});
    const answer=await response.json().catch(()=>null);
    if(!response.ok||!answer)throw Error(answer?.error||'Could not reach the SlotSwitch voice backend.');
    if(answer.fallback==='browser'&&SpeechRecognition){
      console.warn('[SlotSwitch voice] Deepgram unavailable ('+(answer.reason||'connection failed')+'). Using browser speech recognition.');
      channel.onclose=null;
      peer.onconnectionstatechange=null;
      close();
      return await openBrowserStt(signal,events,SpeechRecognition);
    }
    await peer.setRemoteDescription(answer);
    await ready.promise;
    return {
      close,
      cleanTurn:()=>{if(channel.readyState==='open')channel.send('clean-turn');},
      finish:()=>{if(channel.readyState==='open')channel.send('finish');},
      mute:value=>{if(channel.readyState==='open')channel.send(value?'mute':'unmute');},
      send:frame=>{if(channel.readyState==='open'&&channel.bufferedAmount<16000)channel.send(frame.buffer);}
    };
  }catch(error){close();throw error;}
  finally{clearTimeout(timeout);signal.removeEventListener('abort',abort);}
}

