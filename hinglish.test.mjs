import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeHinglish} from './hinglish.mjs';
import {callerSpeech} from './audio.js';
import {createDesk,newSession} from './desk.mjs';
import {createSchedule} from './schedule.mjs';
import {memoryStore} from './store.js';

test('Hindi scripts, fractions, digits, negation and ambiguous dates',()=>{
  for(const text of ['kal shaam paanch baje haircut book karo','कल शाम पाँच बजे haircut बुक करो','कल शाम ५ बजे haircut बुक करो'])
    assert.equal(normalizeHinglish(text).text,'book tomorrow at 5 PM haircut');
  assert.match(normalizeHinglish('kal subah saadhe das baje meeting book karo').text,/10:30 AM/);
  assert.match(normalizeHinglish('kal shaam paune chhe baje meeting book karo').text,/5:45 PM/);
  assert.equal(normalizeHinglish('मेरी appointment कैंसल मत करना').text,'never mind');
  assert.equal(normalizeHinglish('doosra wala').text,'the second one');
  assert.equal(normalizeHinglish('haan confirm kar do').text,'confirm');
  assert.ok(normalizeHinglish('parson meeting book karo').clarify);
  assert.equal(normalizeHinglish('Book Friday at 5 PM').mixed,false);
  assert.equal(callerSpeech('रुको','आपकी appointment कल है'),true);
  assert.equal(callerSpeech('आपकी appointment कल है','आपकी appointment कल है'),false);
});

for(const mode of ['gemini','freemodel','groq']){
  test(mode+' handles mixed-language booking and management through normal commands',async()=>{
    const store=memoryStore();
    const schedule=createSchedule({name:'Test',timeZone:'Asia/Kolkata',
      services:[{id:'haircut',name:'Haircut',durationMinutes:30},{id:'meeting',name:'Meeting',durationMinutes:30}],
      hours:Object.fromEntries(['mon','tue','wed','thu','fri','sat','sun'].map(d=>[d,[['08:00','21:00']]])),staff:[]},
      store,()=>Date.parse('2030-01-01T00:00Z'));
    const provider={enabled:true,interpret(){throw Error('Common Hinglish commands should use scheduling rules');},
      transcribe:async()=> 'कल शाम पाँच बजे haircut बुक करो'};
    const desk=createDesk(schedule,store,provider,undefined,provider,provider);
    const session=newSession();
    const say=text=>desk.command(session,{op:'text',voice:true,autoBook:false,mode,text,id:session.pending?.id});
    try{
      const proposal=mode==='groq'?await desk.command(session,{op:'audio',mode,autoBook:false,audio:'AAAA',mime:'audio/wav'}):
        await say('kal shaam paanch baje haircut book karo');
      assert.equal(proposal.pending.slot.day,'2030-01-02');
      assert.equal(proposal.pending.slot.time,'5:00 PM');
      assert.equal((await say('हाँ confirm कर दो')).outcome,'booked');
      await say('मेरी appointment कैंसल मत करना');
      assert.equal(store.count(),1);
      assert.equal((await say('meri appointment cancel karo')).outcome,'cancelled');
      const ambiguous=await say('kal teen baje meeting book karo');
      assert.match(ambiguous.reply,/AM or PM/);
      const clarified=await say('shaam');
      assert.equal(clarified.pending.slot.time,'3:00 PM');
      assert.equal(store.count(),0);
    }finally{store.close();}
  });
}

for(const mode of ['gemini','freemodel','groq']){
  test(mode+' selects and atomically confirms every Hinglish appointment',async()=>{
    const store=memoryStore();
    const schedule=createSchedule({name:'Desk',timeZone:'Asia/Kolkata',
      services:[{id:'haircut',name:'Haircut',durationMinutes:30},{id:'meeting',name:'Meeting',durationMinutes:30}],
      hours:Object.fromEntries(['mon','tue','wed','thu','fri','sat','sun'].map(d=>[d,[['08:00','21:00']]])),staff:[]},
      store,()=>Date.parse('2030-01-01T00:00Z'));
    let transcript='';
    const provider={enabled:true,transcribe:async()=>transcript,interpret(){throw Error('Unexpected model request');}};
    const desk=createDesk(schedule,store,provider,undefined,provider,provider);
    const session=newSession();
    const say=text=>{
      transcript=text;
      return desk.command(session,mode==='groq'?
        {op:'audio',mode,mime:'audio/wav',audio:'AAAA',id:session.pending?.id}:
        {op:'text',mode,voice:true,text,id:session.pending?.id});
    };
    try{
      for(const phrase of [
        'kal subah das baje meeting aur shaam paanch baje haircut book karo',
        'कल सुबह दस बजे मीटिंग और शाम पाँच बजे हेयरकट बुक करो',
        'kal subah das baje meeting book karo aur kal shaam paanch baje haircut book karo'
      ]){
        const result=await say(phrase);
        assert.deepEqual(result.pending.items.map(b=>[b.serviceId,b.day,b.min]),[
          ['meeting','2030-01-02',600],['haircut','2030-01-02',1020]]);
        assert.equal(store.count(),0);
      }
      const booked=await say('dono book kar do');
      assert.equal(booked.bookings.length,2);
      assert.equal(store.count(),2);
      await say('dono confirm karo');
      assert.equal(store.count(),2);
      const shared=await say('kal shaam chhe baje aur saat baje meeting book karo');
      assert.deepEqual(shared.pending.items.map(b=>[b.serviceId,b.min]),[['meeting',1080],['meeting',1140]]);
      const appended=await say('ek aur kal shaam aath baje haircut book karo');
      assert.equal(appended.pending.items.length,3);
      await say('sabhi confirm kar do');
      assert.equal(store.count(),5);

      const before=store.count();
      const conflict=await say('kal subah das baje meeting aur shaam saadhe paanch baje haircut book karo');
      assert.equal(conflict.pending,null);
      assert.match(conflict.reply,/Appointment 1 .* unavailable/);
      assert.equal(store.count(),before);
      const partial=await say('kal subah gyarah baje meeting aur haircut book karo');
      assert.equal(partial.pending,null);
      assert.match(partial.reply,/appointment 2/i);
      assert.equal(store.count(),before);
    }finally{store.close();}
  });
}
