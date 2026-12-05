import {normalizeHinglish} from './hinglish.mjs';
import {randomUUID} from 'node:crypto';
import {shift,validDay} from './schedule.mjs';
import {bookingChoice,optionIndex,requestedSlot,spokenBooking} from './booking-language.mjs';

const publicBooking = ({revision,...booking}) => booking;
const dateLabel=day=>new Date(day+'T12:00Z').toLocaleDateString('en-US',{timeZone:'UTC',weekday:'long',month:'long',day:'numeric'});
const line = slot => dateLabel(slot.day)+' at '+slot.time+(slot.staff?' with '+slot.staff:'')+' for '+slot.service;
const secretPattern = /[a-f0-9]{64}/i;
const generalReply="I can help with appointments, availability, and business hours. What would you like to schedule?";
const directCancellation=/^cancel (?:the|my|this) (?:booking|appointment)(?:,? please)?$/i;
function confirmationFor(text,action){
  const words=text.toLowerCase().trim().replace(/[.!?]+$/,'').replace(/[, ]+please$/,'').replace(/^yes[, ]+(?=\w)/,'');
  if(action==='book'&&/^(?:book it|save it|confirm that|go ahead and book it|yes book it|sounds good)$/.test(words))return 'book';
  if(/^(yes|confirm|confirm it|go ahead|do it|that works)$/.test(words))return action??'any';
  if(/^confirm (?:all|both|the|my|these|all the|both the)? ?(?:bookings?|appointments?)?$/.test(words))return 'book';
  if(/^confirm (?:the )?(move|change|reschedule)$/.test(words))return 'move';
  if(/^confirm (?:the )?cancellation$/.test(words)||
      (action==='cancel'&&(directCancellation.test(words)||/^cancel it$/.test(words))))return 'cancel';
  return null;
}

export function newSession(owner=randomUUID()) {
  return {owner,voiceDraft:null,held:[],offers:new Map(),pending:null,original:null,serviceId:null,sequence:0,last:null,controller:null,managementRequest:null};
}

export function createDesk(schedule,store,gemini,local,freemodel,groq) {
  function view(session) {
    const proposal=session.pending;
    return {
      held:session.held,
      pending:proposal && {items:proposal.items,id:proposal.id,action:proposal.action,slot:proposal.slot,
        current:proposal.original && publicBooking(proposal.original)},
      verified:session.original && publicBooking(session.original),serviceId:session.serviceId
    };
  }
  const response = (session,reply,extra={}) => ({reply,...view(session),...extra});
  function search(session,args) {
    if (!schedule.configured) return response(session,'Schedule not configured.');
    if (!validDay(args.day) || (args.staffId !== undefined && !schedule.business.staff.some(s=>s.id===args.staffId) &&
        !(schedule.business.staff.length===0 && args.staffId==='business'))
      || ['at','after','before'].some(key=>args[key]!==undefined && (!Number.isInteger(args[key]) || args[key]<0 || args[key]>1439)))
      return response(session,'Choose a valid date, time, and staff member.');
    const id=args.serviceId ?? session.original?.serviceId ?? session.serviceId ??
      (schedule.business.services.length===1 ? schedule.business.services[0].id : null);
    if (!schedule.service(id)) {
      session.offers.clear();
      session.pending=null;
      return response(session,'Which service would you like? '+schedule.business.services.map(s=>s.name).join(', ')+'.',{slots:[],day:args.day});
    }
    session.managementRequest=null;
    session.serviceId=id;
    session.pending=null;
    const all=schedule.slots({...args,serviceId:id,except:session.original?.ref});
    let slots=all.filter(slot=>(args.at===undefined||slot.min===args.at)&&(args.before===undefined||slot.min<args.before));
    const title=args.title??(session.original?.title && id===session.original.serviceId?session.original.title:null);
    if(session.held.length)slots=slots.filter(slot=>!session.held.some(item=>
      item.staffId===slot.staffId&&item.start<slot.end&&slot.start<item.end));
    if(args.near!==undefined)slots.sort((a,b)=>Math.abs(a.min-args.near)-Math.abs(b.min-args.near)||a.start-b.start);
    if(title)slots=slots.map(slot=>({...slot,title,service:title}));
    session.offers=new Map(slots.map(slot=>[slot.id,slot]));
    return response(session,slots.length ? 'Available '+dateLabel(args.day)+': '+slots.slice(0,4).map(s=>s.time+(s.staff?' with '+s.staff:'')).join(', ')+
      (slots.length>4?'. More times are in the appointment book.':'.') : 'No openings match that request.',
      {slots,day:args.day,fullyBooked:!slots.length && schedule.slots({day:args.day,serviceId:id,after:args.after,staffId:args.staffId,ignoreBookings:true}).some(slot=>(args.at===undefined||slot.min===args.at)&&(args.before===undefined||slot.min<args.before))});
  }
  function propose(session,slot,action) {
    if (action!=='book' && !session.original) return response(session,'Say “my appointments” to choose a booking.',{manage:true});
    const existing=session.pending;
    if (existing?.action===action && existing.slot?.id===slot?.id && existing.slot?.title===slot?.title) return response(session,readback(existing));
    const items=action==='book'?[...session.held,slot]:undefined;
    if(items && session.held.some(other=>other.staffId===slot.staffId && other.start<slot.end && slot.start<other.end))
      return response(session,'That overlaps another selection. Choose a different time.');
    session.pending={id:randomUUID(),action,slot,items,original:session.original};
    return response(session,readback(session.pending),{day:slot?.day});
  }
  function addAnother(session,id){
    if(session.pending?.action!=='book'||session.pending.id!==id)return response(session,'Choose a time first.');
    session.held=session.pending.items;
    const slot=session.pending.slot;
    const options=search(session,{day:slot.day,serviceId:slot.serviceId});
    return {...options,reply:'Added to your selection. What else would you like to book?'};
  }
  function planGroup(session,requests,adding=false){
    const held=adding&&session.pending?.action==='book'?session.pending.items:session.held;
    const draft={...session,held,original:null,managementRequest:null,pending:null,offers:new Map()};
    let result;
    for(const [index,request] of requests.entries()){
      if(!validDay(request?.day)||request.at===undefined)return response(session,'Please include a day and time with AM or PM for appointment '+(index+1)+'.');
      result=requestedOptions(draft,request);
      if(!draft.pending||draft.pending.slot.day!==request.day||draft.pending.slot.min!==request.at){
        return response(session,'Appointment '+(index+1)+' on '+dateLabel(request.day)+' is unavailable. Nothing was booked. Choose a different time.');
      }
      draft.held=draft.pending.items;
    }
    draft.held=draft.held.slice(0,-1);
    Object.assign(session,draft);
    return {...result,held:session.held};
  }
  function series(first,count,interval){
    return Array.from({length:count},(_,i)=>({...first,day:shift(first.day,i*interval)}));
  }
  function readback(proposal) {
    if(proposal.items?.length>1)return proposal.items.map(line).join('. ')+'. Say “confirm all” to book all '+proposal.items.length+'.';
    if (proposal.action==='cancel') return 'Cancel '+line(proposal.original)+'? Say “cancel the booking” to confirm.';
    return (proposal.action==='move'?'Move your appointment to ':'Book ')+line(proposal.slot)+'? Say “'+
      (proposal.action==='move'?'confirm the move':'confirm the booking')+'” to save.';
  }
  function confirm(session,id) {
    if (!id || id!==session.pending?.id) return response(session,'That proposal has already been handled or replaced.');
    const proposal=session.pending;
    const stillOffered=!proposal.slot || (proposal.items??[proposal.slot]).every(item=>
      schedule.slots({day:item.day,serviceId:item.serviceId,except:proposal.original?.ref}).some(slot=>slot.id===item.id));
    let result;
    try {result=stillOffered ? store.commit({...proposal,owner:session.owner}) : {status:'conflict'};}
    catch {return response(session,'The booking could not be saved. The proposal is still open. Try confirming again.');}
    session.pending=null;
    session.held=[];
    if (result.status==='conflict') {
      const alternatives=search(session,{day:proposal.slot.day,serviceId:proposal.slot.serviceId});
      if(proposal.items?.length>1)return {...alternatives,outcome:'conflict',reply:'A selected time is unavailable. None of the appointments were saved. Please select again.'};
      return {...alternatives,outcome:'conflict',reply:'That time was just taken. '+
        (proposal.original?'Your original appointment is still booked. ':'')+alternatives.reply};
    }
    if (result.status==='stale') {
      session.original=null;
      return response(session,'That booking changed in another session. Ask for your appointments again.',{manage:true});
    }
    const booking=publicBooking(result.booking);
    session.last={booking:result.booking,outcome:result.status};
    session.original=null;
    session.offers.clear();
    const available=search(session,{day:booking.day,serviceId:booking.serviceId});
    if(result.bookings)return response(session,'Booked '+result.bookings.length+' appointments. '+result.bookings.map(line).join('. '),
      {outcome:'booked',booking,bookings:result.bookings.map(publicBooking),day:booking.day,slots:available.slots});
    return response(session,result.status[0].toUpperCase()+result.status.slice(1)+'. '+line(booking)+'.',
      {outcome:result.status,booking,day:booking.day,slots:available.slots,fullyBooked:available.fullyBooked});
  }
  function info(session,topic) {
    const b=schedule.business;
    if (typeof topic !== 'string') return response(session,'That information is unavailable.');
    const key=topic.toLowerCase();
    if (key==='price') return response(session,schedule.service(session.pending?.slot?.serviceId ?? session.serviceId)?.price ??
      'A price for the selected service has not been provided.');
    if (key==='hours') return response(session,Object.entries(b.hours).filter(([,ranges])=>ranges.length)
      .map(([day,ranges])=>day.toUpperCase()+' '+ranges.map(x=>x.join('–')).join(', ')).join(' · ') || 'Business hours have not been provided.');
    if (key==='name' || key==='business') return response(session,b.name || 'The business name has not been provided.');
    return response(session,Object.entries(b.faqs).find(([question])=>question.toLowerCase()===key)?.[1] ??
      'That information is unavailable. Choose a time in the appointment book or use Manage booking.');
  }
  function select(session,id,name) {
    let slot=session.offers.get(id);
    const title=typeof name==='string'?name.trim().slice(0,80):'';
    if(slot&&title&&!session.original)slot={...slot,title,service:title};
    if (!slot) return response(session,'Choose a time currently offered in the appointment book.');
    return propose(session,slot,session.original?'move':'book');
  }
  function requestedOptions(session,args){
    if(args.clarify)return response(session,args.clarify);
    const result=search(session,args);
    if(args.at!==undefined && result.slots?.length===0 && session.serviceId && validDay(args.day)){
      const {at,...broader}=args;
      const alternatives=search(session,{...broader,near:at});
      if(alternatives.slots?.length)return {...alternatives,reply:'That time is unavailable. Here are the closest openings. '+alternatives.reply};
      return result;
    }
    if(result.slots?.length===1)
      return {...result,...select(session,result.slots[0].id)};
    return result;
  }
  function voiceBooking(session,{fields,exact},autoBook){
    session.managementRequest=session.original=session.pending=null;
    session.voiceDraft=fields;
    if(!fields.day||!fields.serviceId||fields.unclear)session.offers.clear();
    if(fields.unclear)return response(session,'Did you mean AM or PM?');
    if(!fields.serviceId)return response(session,'What would you like to book? For example, '+schedule.business.services.slice(0,3).map(s=>s.name).join(', ')+'.');
    if(!fields.day)return response(session,fields.at===undefined?'What day and time would you like?':'Which day would you like?');
    if(fields.at===undefined){
      const options=search(session,fields);
      return options.slots?.length?{...options,reply:'What time would you like? '+options.reply}:options;
    }
    session.voiceDraft=null;
    const result=requestedOptions(session,fields);
    if(autoBook&&exact&&result.pending?.items?.length===1&&result.pending.slot.min===fields.at&&result.pending.slot.day===fields.day){
      return confirm(session,result.pending.id);
    }
    return result;
  }
  function manage(session,action,target,choice,filter){
    session.held=[];
    const current=store.mine(session.owner).filter(b=>b.start>schedule.now());
    const mine=filter??current;
    session.pending=session.original=session.managementRequest=null;
    if(!mine.length)return response(session,'No upcoming appointments were booked in this browser.');
    if(choice&&!current.some(b=>b.revision===choice.revision))return response(session,'That appointment changed. Ask for your appointments again.');
    if(!choice&&mine.length>1){
      session.managementRequest={action,target,mine};
      return response(session,(action==='cancel'?'Which appointment should I cancel? Your choice cancels it immediately. ':'Which appointment? ')+mine.slice(0,4).map((b,i)=>(i+1)+'. '+line(b)).join('. ')+'. Say the number or choose below.',{choices:mine.map(publicBooking)});
    }
    const booking=choice??mine[0];
    session.original=booking;
    session.serviceId=booking.serviceId;
    if(action==='cancel') {
      const proposal=propose(session,null,'cancel');
      return confirm(session,proposal.pending.id);
    }
    if(action==='move'&&target){
      const destination=requestedSlot('Move to '+target,schedule,booking.day);
      if(destination)return requestedOptions(session,{...destination,serviceId:booking.serviceId});
      return response(session,'What new day and time would you like?');
    }
    const available=search(session,{day:booking.day,serviceId:booking.serviceId});
    return {...available,reply:'Your appointment is '+line(booking)+'. Say a new date and time to move it, or “cancel my appointment.”'};
  }
  function resolveBooking(session,action,description,target){
    const request=session.managementRequest;
    const mine=request?.mine??store.mine(session.owner).filter(b=>b.start>schedule.now());
    if(!mine.length)return manage(session,action);
    const {matches,clarify,specific}=bookingChoice(description,mine,schedule.today());
    const retry=reply=>{
      session.pending=session.original=null;
      session.held=[];
      session.managementRequest={action,target,mine};
      return response(session,reply,{choices:mine.map(publicBooking)});
    };
    if(clarify)return retry(clarify+' '+(action==='cancel'?'Choosing an appointment cancels it.':''));
    if(request&&!specific&&action==='cancel'&&matches.length===1)return retry('Say the appointment number or time to cancel it.');
    if(!matches.length)return retry('No matching appointment. '+(action==='cancel'?'Say its number to cancel it, or say never mind.':'Say its number or say never mind.'));
    if(!specific&&session.original&&!request)return manage(session,action,target,session.original);
    if(matches.length===1)return manage(session,action,target,matches[0]);
    return manage(session,action,target,null,matches);
  }
  function nextOpening(session){
    const serviceId=session.original?.serviceId??session.serviceId??schedule.business.services[0]?.id;
    for(let offset=0;offset<31;offset++){
      const day=shift(schedule.today(),offset);
      const slot=schedule.slots({day,serviceId}).find(candidate=>!session.held.some(item=>
        item.staffId===candidate.staffId&&item.start<candidate.end&&candidate.start<item.end));
      if(slot)return requestedOptions(session,{day,serviceId,at:slot.min,staffId:slot.staffId});
    }
    return response(session,'No openings in the next 31 days.');
  }
  async function command(session,body,connection) {
    const {op}=body;
    const voice=op==='audio'||(op==='text'&&body.voice===true);
    const provider=body.mode==='local'?local:body.mode==='freemodel'?freemodel:body.mode==='groq'?groq:gemini;
    if (session.interpreting && (op==='confirm' || (op==='text' &&
        (confirmationFor(String(body.text),session.pending?.action)||directCancellation.test(String(body.text).trim().replace(/[.!?]+$/,''))))))
      return response(session,'A correction is being processed. Review the current proposal before confirming.');
    session.interpreting=false;
    const version=++session.sequence;
    session.controller?.abort();
    const controller=new AbortController();
    session.controller=controller;
    const signal=connection?AbortSignal.any([controller.signal,connection]):controller.signal;
    const stale=()=>session.sequence!==version||signal.aborted;
    if (op==='end') {
      Object.assign(session,newSession(session.owner),{sequence:version});
      return response(session,'');
    }
    if (op==='interrupt') {session.voiceReply=null;return response(session,'');}
    if (op==='view') {
      if (session.original && !store.isCurrent(session.original)) {
        session.pending=session.original=null;
        session.offers.clear();
      }
      const last=session.last;
      const receipt=last && (last.outcome==='cancelled' || store.isCurrent(last.booking)) ? last : null;
      return response(session,'',{booking:receipt && publicBooking(receipt.booking),
        outcome:receipt?.outcome,slots:[...session.offers.values()]});
    }
    if(!['text','audio'].includes(op))session.voiceDraft=null;
    if(op==='manage')return manage(session,'list');
    if(op==='chooseBooking'){
      const request=session.managementRequest;
      const item=request?.mine.find(b=>b.ref===body.ref);
      return item?manage(session,request.action,request.target,item):response(session,'Ask for your appointments again.');
    }
    if(['search','select'].includes(op))session.managementRequest=null;
    if(op==='discard'){
      session.pending=session.managementRequest=session.original=null;
      session.held=[];
      const options=search(session,{day:body.day,serviceId:session.serviceId});
      return {...options,reply:'Selection cleared. Your appointments are unchanged.'};
    }
    if(op==='another')return addAnother(session,body.id);
    if(op==='newBooking'){
      session.managementRequest=null;
      session.held=[];
      session.original=null;
      return search(session,body);
    }
    if (op==='search') return search(session,body);
    if(op==='removeItem'){
      const proposal=session.pending;
      if(proposal?.action!=='book'||proposal.id!==body.id||proposal.items.length<2||
          !Number.isInteger(body.index)||!proposal.items[body.index])return response(session,'Review the current selection.');
      const remaining=proposal.items.filter((_,i)=>i!==body.index);
      const slot=remaining.pop();
      session.held=remaining;
      const options=search(session,{day:slot.day,serviceId:slot.serviceId});
      return {...options,...propose(session,slot,'book')};
    }
    if(op==='select'&&body.interval){
      const slot=session.offers.get(body.id);
      if(!slot||session.original||![1,7].includes(body.interval)||!Number.isInteger(body.count)||body.count<2||body.count>8)
        return response(session,'Choose an available time and two to eight appointments.');
      const title=typeof body.title==='string'?body.title.trim().slice(0,80):'';
      return planGroup(session,series({day:slot.day,serviceId:slot.serviceId,staffId:slot.staffId,at:slot.min,title},body.count,body.interval));
    }
    if (op==='select') return select(session,body.id,body.title);
    if (op==='confirm') return confirm(session,body.id);
    if (op==='cancel') return propose(session,null,'cancel');
    if (!['text','audio'].includes(op)) return response(session,'Unknown request.');
    const observed=session.pending?.id;
    let interpretingVoice=false;
    let text=typeof body.text==='string'?body.text.trim().slice(0,1500):'';
    try {
      if (op==='audio') {
        session.interpreting=true;
        if (!['audio/wav'].includes(body.mime) ||
          typeof body.audio!=='string' || !/^[A-Za-z0-9+/]+=*$/.test(body.audio))
          return response(session,'The recording format is unsupported.',{manual:true});
        if(body.mode==='local'&&local?.enabled)text=await local.transcribe(body.audio,body.mime,signal);
        else if(body.mode==='groq'&&groq?.enabled)text=await groq.transcribe(body.audio,body.mime,signal);
        else return response(session,'Use streaming transcription for cloud voice.',{manual:true});
      }
      if (stale()) return null;
      if (!text || /^\[(?:silence|blank_audio|music|noise)\]$/i.test(text)) return response(session,'I didn’t hear a request. Try again.');
      if (secretPattern.test(text)) return response(session,'Please leave private codes out of the conversation.',{manage:true});
      let result;
      const language=normalizeHinglish(text);
      if(language.clarify)return {...response(session,language.clarify),transcript:text};
      const normalized=language.text.toLowerCase().replace(/[?.!]+$/,'').replace(/’/g,"'").replace(/\s+/g,' ');
      const command=normalized.replace(/^(?:(?:wait|hold on|actually|okay|ok|hey|yes|please|can you|could you|would you|help me|i (?:want|need|would like) to|i'd like to|i wanna|i would love to|i'd love to|i want you to|go ahead and)[, ]+)+/,'')
        .replace(/^(?:i need|i want|i'd like|i would like) (?:an? )?(.+)$/, (original,subject)=>{
          const recognized=/^(?:new )?(?:appointment|booking)\b/.test(subject)||
            schedule.business.services.some(service=>(subject+' ').startsWith(service.name.toLowerCase()+' '));
          return recognized?'book '+subject:original;
        });
      const cancellation=/^(cancel|delete|remove|call off)\b/.test(command);
      const moving=/^(reschedule|re-schedule|move|shift|change|postpone)\b/.test(command);
      const offeredDay=[...session.offers.values()][0]?.day;
      const generalQuestion=voice&&!moving&&!cancellation&&!/\b(?:book|appointment|booking|schedule|add|create|available|openings?|slots?|hours|price|cost|service|availability|make|reserve)\b/.test(command)&&
        /^(?:who|what|where|why|how|tell me|explain|write|is there|will it|do you know)\b/.test(command);
      const desired=generalQuestion?null:requestedSlot(language.text,schedule,offeredDay??session.original?.day);
      const spokenOffers=[...session.offers.keys()].slice(0,4);
      const ordinal=session.voiceDraft&&/^(?:[1-9]|one|two|three|four)$/.test(normalized)&&!session.voiceDraft.day?null:optionIndex(normalized,spokenOffers.length);
      const faq=Object.keys(schedule.business.faqs).find(q=>q.toLowerCase().replace(/[?.!]+$/,'')===normalized);
      const confirming=confirmationFor(language.text,session.pending?.action);
      const repeat=/\b(daily|every day|weekly|every week) for ([2-8]|two|three|four|five|six|seven|eight) (days?|weeks?)\b/i.exec(normalized);
      const interval=repeat?.[1].includes('week')?7:1;
      const count=repeat&&(Number(repeat[2])||['','','two','three','four','five','six','seven','eight'].indexOf(repeat[2]));
      const parts=language.parts??(voice?command:language.text).split(/(?:,\s*(?:and\s+)?|\s+(?:and(?: then)?|then|also)\s+)(?=(?:(?:book|add|schedule)\s+)?[^,]{0,60}\b(?:at\s+(?:\d|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)|\d{1,2}(?::\d\d)?\s*[ap]\.?m))/i);
      const booking=(voice||language.mixed)&&!generalQuestion&&!confirming&&!cancellation&&!moving&&!faq&&ordinal===null&&parts.length===1&&
        spokenBooking(command,schedule,session.voiceDraft);
      if(booking){
        const explicit=/\b(?:add|book|create|make|set up|arrange|reserve|schedule)\b/.test(normalized);
        result=voiceBooking(session,booking,voice&&body.autoBook!==false&&explicit);
      }else if(voice&&/^(?:hi|hello|hey|hello there|good morning|good afternoon|good evening)$/.test(normalized)){
        result=response(session,'Hello! What would you like to schedule?');
      }else if(generalQuestion&&!faq&&session.managementRequest){
        result=response(session,generalReply,{choices:session.managementRequest.mine.map(publicBooking)});
      }else if(/^(?:add|book|schedule|create) (?:an? |another )?appointment$/.test(normalized)&&!session.pending){
        session.original=null;
        session.held=[];
        const options=search(session,{day:offeredDay??schedule.today(),serviceId:session.serviceId});
        result={...options,reply:'Which appointment, day and time would you like? For example, a meeting tomorrow at 3 PM.'};
      }else if(/^(?:add|book|schedule) another(?: appointment| booking)?$/.test(normalized)){
        result=addAnother(session,body.id);
      }else if(/\b(?:weekly|every week|daily|every day)\b/.test(normalized)&&!moving&&!cancellation){
        if(!count||repeat[3].startsWith('week')!==(interval===7)||!validDay(desired?.day)||desired.at===undefined||parts.length>1){
          result=response(session,'Choose one start time and two to eight days or weeks. Try “Book Friday at 3 PM weekly for four weeks.”');
        }else result=planGroup(session,series(desired,count,interval));
      }else if(parts.length>1&&!moving&&!cancellation&&/\b(book|add|schedule|create)\b/i.test(language.text)){
        let day=offeredDay;
        const requests=parts.map(part=>{
          const request=requestedSlot(/^(book|add|schedule|create)\b/i.test(part)?part:'Book '+part,schedule,day);
          if(request?.day)day=request.day;
          return request;
        });
        const namedServices=[...new Set(requests.map(request=>request?.serviceId).filter(Boolean))];
        let serviceId=namedServices.length===1?namedServices[0]:session.serviceId;
        for(const request of requests){
          if(!request)continue;
          serviceId=request.serviceId??serviceId;
          request.serviceId=serviceId;
        }
        result=planGroup(session,requests,language.adding);
      }else if(/^(?:(?:add|create|book|schedule) )?(?:a )?new appointment$/.test(normalized)){
        session.held=[];
        session.original=null;
        const options=search(session,{day:offeredDay??schedule.today(),serviceId:session.serviceId});
        result={...options,reply:'What would you like to book, and for which day and time?'};
      }else if(confirming&&/^confirm (?:both|all)/.test(normalized)&&!(session.pending?.items?.length>1)){
        result=response(session,'Select at least two appointments before confirming a group.');
      }else if (confirming) {
        if(!session.pending){
          result=response(session,session.last?'That proposal has already been handled or replaced.':
            'Choose an available time first. Say the time you want or say “the first one.”');
        }else if(body.id!==observed||confirming!==session.pending.action){
          result=response(session,'Please confirm the action shown in the appointment proposal.');
        }else result=confirm(session,observed);
      } else if (/^(?:no|never mind|do not confirm|don[’']t (?:cancel|confirm)|keep (?:my|the) appointment|cancel (?:the )?(?:change|move|reschedule))$/.test(normalized)) {
        session.pending=session.voiceDraft=null;
        session.held=[];
        session.managementRequest=session.original=null;
        result=response(session,'I left your appointments as they were.');
      } else if (faq || /price|how much|cost/.test(normalized)) result=info(session,faq??'price');
      else if (/hours|when.*open/.test(normalized)) result=info(session,'hours');
      else if(/^(?:show |list |read |what are |when is |what is |show me )?my (?:upcoming |next )?(?:appointments?|bookings?|schedule)$/.test(normalized)){
        result=manage(session,'list');
      } else if(/^(?:do not|don't|never) (?:cancel|delete|move|reschedule)\b/.test(command)){
        session.managementRequest=null;
        session.pending=null;
        result=response(session,'I left your appointments as they were.');
      } else if(session.voiceDraft&&/^(?:cancel|cancel it|stop|forget it)$/.test(command)){
        session.voiceDraft=null;
        result=response(session,'I cleared the draft.');
      } else if(command==='cancel'&&session.pending?.action==='move'){
        session.pending=session.original=null;
        result=response(session,'I discarded the move. Your original appointment is still booked.');
      } else if(cancellation&&/^(?:cancel|delete|remove)(?: it)?$/.test(command)&&session.pending?.action==='book'){
        session.pending=null;
        session.held=[];
        result=response(session,'I cleared the draft.');
      } else if(cancellation||moving){
        const details=command.replace(/^(?:call off|\S+)\s*/,'').replace(/[, ]+please$/,'');
        if(cancellation){
          if(!details&&!session.original){
            result=manage(session,'list');
            if(result.verified)result=propose(session,null,'cancel');
            else if(result.choices)result=manage(session,'cancel');
          }
          else result=resolveBooking(session,'cancel',details);
        }else{
          const split=/^(.*?)\bto\s+(.+)$/.exec(details)??/^(.*?)\bfor\s+(.+)$/.exec(details);
          const source=split?split[1].replace(/\bfrom\s+/,''):details;
          const target=split?.[2]??(desired?details:null);
          result=resolveBooking(session,'move',split||!target?source:'',target);
        }
      } else if(session.managementRequest&&!/^(?:add|create|book|schedule|find)\b/.test(command)){
        const request=session.managementRequest;
        result=resolveBooking(session,request.action,command,request.target);
      } else if(/\b(?:next available|earliest|soonest|next opening)\b/.test(normalized)&&!desired){
        result=nextOpening(session);
      } else if(/\b(?:add|create|book|schedule)\b/.test(normalized)&&desired&&!moving){
        session.original=null;
        if(session.pending?.action==='book'&&/^(?:add|book|schedule) another\b/.test(command)){
          session.held=session.pending.items;
        }
        result=requestedOptions(session,desired);
      } else if(ordinal!==null){
        result=select(session,spokenOffers[ordinal]);
      } else if(desired){
        result=requestedOptions(session,desired);
      } else if (!provider?.enabled) {
        result=voice?response(session,generalReply):response(session,'Try a date and time, or say “next available appointment.”',{manual:true});
      } else {
        session.interpreting=true;
        interpretingVoice=voice;
        const modelSignal=voice?AbortSignal.any([signal,AbortSignal.timeout(7000)]):signal;
        const call=await provider.interpret(text,{today:schedule.today(),timeZone:schedule.business.timeZone,
          callerLanguage:language.mixed?'Hindi-English mixed (Hinglish)':'English or caller language',
          services:schedule.business.services.map(({id,name})=>({id,name})),staff:schedule.business.staff.map(({id,name})=>({id,name})),
          serviceId:session.serviceId,original:session.original ? {serviceId:session.original.serviceId} : null,
          faqQuestions:Object.keys(schedule.business.faqs),slots:[...session.offers.values()].slice(0,12).map(({id,time,staff,day})=>({id,time,staff,day}))},modelSignal);
        if (stale()) return null;
        const args=call?.args;
        if(generalQuestion&&args&&call.name!=='business_info')result=response(session,generalReply);
        else if (args && typeof args==='object' && !Array.isArray(args)) {
          if (call.name==='find_slots') {
            result=requestedOptions(session,{day:args.day,after:args.after,before:args.before,at:args.at,staffId:args.staffId,serviceId:args.serviceId});
          }
          if (call.name==='business_info') result=info(session,args.topic);
          if (call.name==='request_action') {
            if (args.action==='select') result=select(session,args.slotId);
            if (args.action==='cancel') result=session.original?propose(session,null,'cancel'):manage(session,'list');
            if (args.action==='manage') result=manage(session,'list');
          }
        } else if (typeof call?.text==='string' && call.text.trim()) {
          result=response(session,call.text.trim());
        }
        result ??=response(session,generalReply);
        if(provider.phrase)result.reply=provider.phrase(result.reply,call?.opener);
      }
      if(result.pending||result.outcome||session.managementRequest)session.voiceDraft=null;
      if(!result.reply?.trim())result.reply=generalReply;
      return {...result,transcript:text};
    } catch(error) {
      if (stale()) return null;
      if(interpretingVoice)return response(session,generalReply,{transcript:text});
      return response(session,error.message+' You can still ask for the next opening.',{manual:true,
        transcript:secretPattern.test(text)?undefined:text});
    } finally {
      if (session.sequence===version) session.interpreting=false;
    }
  }
  return {command};
}

