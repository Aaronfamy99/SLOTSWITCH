import {test} from 'node:test';
import assert from 'node:assert/strict';
import {playbackEcho} from './audio.js';

test('speaker reference rejects delayed, attenuated echo while allowing independent audio',()=>{
  const output=Float32Array.from({length:12000},(_,i)=>Math.sin(i*.082+i*i*.000007)*.4+Math.sin(i*.19)*.25);
  const echo=Int16Array.from(output.slice(7301,7941),value=>value*3800);
  const other=Int16Array.from(echo,(_,i)=>3000*Math.sin(i*.63));
  assert.equal(playbackEcho(echo,output,9600),true);
  assert.equal(playbackEcho(other,output,9600),false);
  assert.equal(playbackEcho(new Int16Array(640),output,9600),false);
});

test('short commands and new speech can interrupt but repeated playback cannot',async()=>{
  const {callerSpeech}=await import('./audio.js');
  const reply='I can book a haircut tomorrow at 3 PM. Say confirm the booking.';
  for(const phrase of ['Stop!', 'Wait.', 'No', 'Actually, make it Friday', 'Book a meeting', '5 PM'])
    assert.equal(callerSpeech(phrase,reply),true,phrase);
  for(const phrase of ['[noise]','book a haircut','confirm the booking','tomorrow at 3 p.m.',reply])
    assert.equal(callerSpeech(phrase,reply),false,phrase);
});

test('reply pronunciation uses Indian English and Hindi voices for mixed replies',async()=>{
  const {replyVoice}=await import('./audio.js');
  const american={name:'English Natural',lang:'en-US',default:true};
  const indian={name:'English India',lang:'en-IN'};
  const hindi={name:'Hindi Natural',lang:'hi-IN'};
  assert.equal(replyVoice([american,indian,hindi],'Your meeting is tomorrow.').voice,indian);
  assert.equal(replyVoice([american,indian,hindi],'आपकी meeting कल है।').voice,hindi);
  assert.equal(replyVoice([american],'आपकी meeting कल है।').lang,'hi-IN');
  assert.equal(replyVoice([],'Your meeting is tomorrow.').lang,'en-IN');
});
