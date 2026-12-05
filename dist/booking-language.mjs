import {shift,days,validDay} from './schedule.mjs';

const weekday=/\b(?:today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{4}-\d{2}-\d{2})\b/i;
const numberWords=['','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve'];
const clock=/\b(after|before|at|from)\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?::([0-5]\d))?(?:\s*(a\.?m\.?|p\.?m\.?))?\b|\b(\d{1,2})(?::([0-5]\d))?\s*(a\.?m\.?|p\.?m\.?)\b/i;

function dateFrom(text,today){
  const months='january february march april may june july august september october november december'.split(' ');
  const cleaned=text.toLowerCase().replace(/(\d+)(?:st|nd|rd|th)\b/g,'$1').replace(/\b(\d{1,2}) (?:of )?([a-z]+)\b/g,(all,n,m)=>months.includes(m)?m+' '+n:all);
  const date=/\b([a-z]+) (\d{1,2})\b(?:,? (\d{4}))?/g;
  for(const [,month,d,y] of cleaned.matchAll(date)){
    const m=months.indexOf(month)+1;
    if(!m)continue;
    const suffix='-'+String(m).padStart(2,'0')+'-'+d.padStart(2,'0');
    const year=Number(today.slice(0,4));
    return (y??(year+Number(year+suffix<today)))+suffix;
  }
  const found=weekday.exec(text);
  if(!found)return;
  const value=found[0].toLowerCase();
  if(validDay(value))return value;
  if(value==='today')return today;
  if(value==='tomorrow')return shift(today,1);
  const index=days.indexOf(value.slice(0,3));
  if(index<0)return;
  const ahead=(index-new Date(today+'T12:00Z').getUTCDay()+7)%7;
  return shift(today,ahead||(/\bnext\s+$/i.test(text.slice(0,found.index))?7:0));
}
function timeFrom(text){
  const spoken=text.replace(/\b([ap])\s*\.?\s*m\b\.?/gi,'$1m');
  const match=clock.exec(spoken);
  if(!match){
    if(/\bmorning\b/i.test(text))return {before:720};
    if(/\bafternoon\b/i.test(text))return {after:720,before:1020};
    if(/\bevening\b/i.test(text))return {after:1020};
    return {};
  }
  const [,direction,firstHour,firstMinute,firstPeriod,secondHour,secondMinute,secondPeriod]=match;
  const value=firstHour??secondHour;
  const period=firstPeriod??secondPeriod;
  let hour=/^\d+$/.test(value)?Number(value):numberWords.indexOf(value.toLowerCase());
  if(hour<0||hour>23||(period&&(hour<1||hour>12)))return null;
  if(period)hour=hour%12+(/^p/i.test(period)?12:0);
  else if(hour>=1&&hour<=12){
    if(/\bmorning\b/i.test(text))hour%=12;
    else if(/\b(afternoon|evening)\b/i.test(text)||(direction==='after'&&hour<=7))hour=hour%12+12;
    else return null;
  }
  const minute=hour*60+Number(firstMinute??secondMinute??0);
  return {[direction==='after'||direction==='from'?'after':direction==='before'?'before':'at']:minute};
}

function normalizeTime(text){
  return text.replace(/\b([ap])\.?\s*m\b\.?/gi,'$1m').replace(/\bnoon\b/gi,'12 PM')
    .replace(/\b(half|quarter) past (\d{1,2}|[a-z]+)\b/gi,(_,amount,hour)=>hour+(amount.toLowerCase()==='half'?':30':':15'))
    .replace(/\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve) (fifteen|thirty|forty[ -]five)\b/gi,(_,h,m)=>h+':'+({'fifteen':15,'thirty':30,'forty five':45})[m.toLowerCase().replace('-',' ')])
    .replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?=(?::\d\d)?\s*[ap]\.?m)/gi,word=>numberWords.indexOf(word.toLowerCase()));
}

export function requestedSlot(text,schedule,offeredDay){
  text=normalizeTime(text);
  const moving=/\b(reschedule|move|change)\b/i.test(text);
  const target=moving?(/\b(?:to|for)\s+(.+)$/i.exec(text)?.[1]??text):text;
  if(!moving&&!offeredDay&& !/\b(available|availability|opening|times|find|book|appointment|slot|schedule|add|cancel)\b/i.test(text))return null;
  const day=dateFrom(target,schedule.today())??(clock.test(target)?offeredDay:null);
  if(!day)return null;
  const times=timeFrom(target);
  if(!times)return {clarify:'What time did you mean? Please include AM or PM.'};
  const named=items=>items.find(item=>text.toLowerCase().includes(item.name.toLowerCase()))?.id;
  const services=schedule.business.services;
  let serviceId=named(services);
  let title;
  if(!moving && services.some(s=>s.id==='personal')){
    const task=/^(?:please )?(?:add|schedule|create|book)(?: me)? (?:a |an |my |another )?(?:schedule for |appointment for )?(.+?)\s+(?:on |for |at )?(?:today|tomorrow|\w+day|\d{4}-\d\d-\d\d|\w+ \d{1,2}\b|\d{1,2}(?:st|nd|rd|th)? \w+)/i.exec(text.trim());
    if(task && !weekday.test(task[1]) && !/^(?:appointment|schedule|slot|time|the|available|me|it|this|the first|the last|\d.*)$/i.test(task[1])){
      title=task[1].trim().slice(0,80);
      serviceId??='personal';
    }
  }
  return {day,...times,title,serviceId,staffId:named(schedule.business.staff)};
}

export function optionIndex(text,count){
  const numbered=/^(?:option |number |slot )?([1-4]|one|two|three|four)$/.exec(text);
  if(numbered)return (Number(numbered[1])||numberWords.indexOf(numbered[1]))-1;
  const match=/^(?:i(?:'ll| will) take |(?:book|take|choose) )?(?:the )?(first|second|third|fourth|earlier|later|last)(?: one| option| slot)?$/i.exec(text);
  if(!match)return null;
  const option=match[1].toLowerCase();
  if(['last','later'].includes(option))return count-1;
  return Math.max(0,['first','second','third','fourth'].indexOf(option));
}


// Match only explicit details of an existing appointment. Unrecognized words
// must never broaden a cancellation to the only booking on the account.
export function bookingChoice(input,mine,today){
  let text=input.toLowerCase().replace(/[?,!]/g,' ').replace(/\s+/g,' ').trim();
  const numbered=/^(?:the )?(?:option |number |appointment |booking )?([1-9]\d?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)$/.exec(text);
  const ordinal=numbered?(Number(numbered[1])||numberWords.indexOf(numbered[1]))-1:
    optionIndex(text.replace(/^my /,'the ').replace(/\b(appointment|booking)\b/g,'one'),mine.length);
  if(ordinal!==null)return {matches:mine[ordinal]?[mine[ordinal]]:[],specific:true};
  const names=[...new Set(mine.map(b=>b.service.toLowerCase()))].sort((a,b)=>b.length-a.length);
  const name=names.find(n=>(' '+text+' ').includes(' '+n+' '));
  if(name)text=(' '+text+' ').replace(' '+name+' ',' ').trim();
  text=text.replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?=\s*[ap]\.?m)/g,word=>numberWords.indexOf(word))
    .replace(/\b([ap])\.?\s*m\.?\b/g,'$1m')
    .replace(/\b(?:my|the|a|an|this|that|it|one|booking|appointment|schedule|slot|please|for|on|with|scheduled|which|is)\b/g,' ').replace(/\s+/g,' ').trim();
  const day=dateFrom(text,today);
  const time=timeFrom(text);
  if(!time)return {clarify:'Please include AM or PM so I can identify the appointment.'};
  const rest=text.replace(weekday,' ').replace(clock,' ')
    .replace(/\b(?:january|february|march|april|may|june|july|august|september|october|november|december) \d{1,2}(?:st|nd|rd|th)?(?: \d{4})?\b/,' ')
    .replace(/\b(?:morning|afternoon|evening|in|next)\b/g,' ').trim();
  if(rest || (!day&&time.at===undefined&&time.before===undefined&&time.after===undefined&&!name&&text))
    return {clarify:'Which appointment? Say its number, name, or date and time.'};
  const matches=mine.filter(b=>(!name||b.service.toLowerCase()===name)&&(!day||b.day===day)&&
    (time.at===undefined||b.min===time.at)&&(time.after===undefined||b.min>=time.after)&&
    (time.before===undefined||b.min<time.before));
  return {matches,specific:Boolean(text||name)};
}

export function spokenBooking(command,schedule,draft){
  const text=normalizeTime(command).toLowerCase()
    .replace(/[, ]+please$/,'').replace(/,/g,'').replace(/\s+/g,' ').trim();
  const start=/^(?:add|make|set up|create|schedule|book|arrange|reserve)(?: me)?\s+/.exec(text);
  if(!start&&!draft)return;
  if(!start&&/^(?:am|pm)$/.test(text)&&!draft?.unclear)return;
  if(/\b(?:weekly|daily|every|another|available|earliest|next opening|first|last|before|after|from|between|instead|options?|or|and|except|don't|not|cancel|reschedule|move)\b/.test(text))return;
  const rest=text.slice(start?.[0].length??0).replace(/^(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)$/,'at $1');
  const day=dateFrom(rest,schedule.today());
  const times=timeFrom(rest);
  const services=schedule.business.services;
  const subject=rest.replace(/^(?:am|pm)$/,'').replace(/\b(?:on |for )?(?:next )?(?:today|tomorrow|\w+day|\d{4}-\d\d-\d\d)\b/g,' ')
    .replace(/\b(?:on |for )?(?:january|february|march|april|may|june|july|august|september|october|november|december) \d{1,2}(?:st|nd|rd|th)?(?: \d{4})?\b/,' ')
    .replace(clock,' ').replace(/\b(?:in the )?(?:morning|afternoon|evening)\b/g,' ')
    .replace(/\s+/g,' ').trim()
    .replace(/^(?:(?:a|an|my|new|appointment|booking|schedule|slot|for|called|named|the|at|on) )+/,'')
    .replace(/^(?:appointment|booking|schedule|slot|for|at|on)$/,'')
    .replace(/ (?:appointment|booking|for|at|on)$/,'').trim();
  const service=services.find(s=>s.name.toLowerCase()===subject);
  if(!start&&!service&&!day&&times?.at===undefined&&times!==null&&!/^(am|pm)$/.test(text))return;
  if(subject&&!service&&(!start||/\b(?:next|this|week|month|please|time|openings?|times|today|tomorrow)\b|\d/.test(subject)))return;
  const custom=subject&&!service&&services.find(s=>s.id==='personal');
  if(subject&&!service&&!custom)return;
  const fields=start?{}:{...draft};
  if(day)fields.day=day;
  if(service||custom){
    fields.serviceId=(service||custom).id;
    fields.title=custom?subject.replace(/^with /,'Appointment with ').slice(0,80):undefined;
  }
  if(times===null){
    delete fields.at;
    fields.unclear=clock.exec(rest)?.[0];
  }else if(times.at!==undefined){
    fields.at=times.at;
    delete fields.unclear;
  }else if(fields.unclear&&/^(am|pm)$/.test(text)){
    fields.at=timeFrom(fields.unclear+' '+text)?.at;
    delete fields.unclear;
  }
  if(!fields.serviceId&&services.length===1)fields.serviceId=services[0].id;
  const exact=Boolean(start&&service&&day&&rest.match(new RegExp(weekday.source,'gi'))?.length===1&&times?.at!==undefined&&
    /^(?:add|book|schedule|create|make|reserve|arrange|set up) (?:me )?(?:(?:a|an|my|new|appointment|for) )*[\p{L} -]+ (?:today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday) (?:at )?\d{1,2}(?::\d\d)?\s*[ap]m$/u.test(text));
  return {fields,exact};
}
