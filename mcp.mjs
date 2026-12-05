import {days,shift,validDay} from './schedule.mjs';

const SUPPORTED_VERSIONS=['2025-03-26','2024-11-05'];

function rpcResult(id,result){
  return {jsonrpc:'2.0',id,result};
}

function rpcError(id,code,message,data){
  return {jsonrpc:'2.0',id,error:data===undefined?{code,message}:{code,message,data}};
}

function toolSuccess(payload){
  return {
    content:[{type:'text',text:JSON.stringify(payload,null,2)}],
    structuredContent:payload
  };
}

function toolFailure(message,details){
  const payload=details?{error:message,...details}:{error:message};
  return {
    content:[{type:'text',text:JSON.stringify(payload,null,2)}],
    structuredContent:payload,
    isError:true
  };
}

function parseMinute(value){
  if(value===undefined||value===null||value==='')return undefined;
  if(Number.isInteger(value)&&value>=0&&value<1440)return value;
  if(typeof value!=='string')return NaN;
  const trimmed=value.trim();
  if(/^\d+$/.test(trimmed)){
    const num=Number(trimmed);
    return num>=0&&num<1440?num:NaN;
  }
  const h24=/^([01]?\d|2[0-3]):([0-5]\d)$/.exec(trimmed);
  if(h24)return Number(h24[1])*60+Number(h24[2]);
  const h12=/^(\d{1,2})(?::([0-5]\d))?\s*([ap]\.?m\.?)$/i.exec(trimmed);
  if(!h12)return NaN;
  let hour=Number(h12[1]);
  const min=Number(h12[2]??0);
  if(hour<1||hour>12)return NaN;
  const isPm=/^p/i.test(h12[3]);
  hour=(hour%12)+(isPm?12:0);
  return hour*60+min;
}

const TOOLS=[
  {
    name:'get_business_info',
    description:'Get business profile details including name, time zone, services, prices, opening hours, staff, and FAQs.',
    inputSchema:{
      type:'object',
      properties:{
        topic:{type:'string',description:'Optional specific topic: "hours", "price", "name", or an FAQ question.'}
      },
      additionalProperties:false
    }
  },
  {
    name:'find_slots',
    description:'Find available appointment start times for a date and optional service, staff, or time window.',
    inputSchema:{
      type:'object',
      properties:{
        day:{type:'string',description:'Date as YYYY-MM-DD, "today", "tomorrow", or a weekday name (e.g. "friday").'},
        serviceId:{type:'string',description:'Optional service ID (defaults to first configured service if omitted).'},
        staffId:{type:'string',description:'Optional staff member ID.'},
        after:{type:['string','integer'],description:'Optional earliest local time (e.g. "17:00", "5:00 PM", or minute 0-1439).'},
        before:{type:['string','integer'],description:'Optional latest local time (exclusive).'},
        at:{type:['string','integer'],description:'Optional exact local start time.'}
      },
      required:['day'],
      additionalProperties:false
    }
  },
  {
    name:'next_available',
    description:'Find the earliest available appointment opening within the next 31 days.',
    inputSchema:{
      type:'object',
      properties:{
        serviceId:{type:'string',description:'Optional service ID.'}
      },
      additionalProperties:false
    }
  },
  {
    name:'book_appointment',
    description:'Book an available appointment slot in the SQLite schedule store.',
    inputSchema:{
      type:'object',
      properties:{
        slotId:{type:'string',description:'Exact slot ID returned by find_slots or next_available.'},
        day:{type:'string',description:'Date if slotId is not provided (YYYY-MM-DD, "today", "tomorrow", or weekday).'},
        time:{type:['string','integer'],description:'Start time if slotId is not provided (e.g. "5:00 PM" or "17:00").'},
        serviceId:{type:'string',description:'Optional service ID.'},
        staffId:{type:'string',description:'Optional staff member ID.'},
        title:{type:'string',description:'Optional custom appointment label/title (max 80 chars).'},
        owner:{type:'string',description:'Optional caller/owner identifier (defaults to "mcp").'}
      },
      additionalProperties:false
    }
  },
  {
    name:'list_appointments',
    description:'List appointments booked for an owner identifier (defaults to "mcp").',
    inputSchema:{
      type:'object',
      properties:{
        owner:{type:'string',description:'Owner identifier (defaults to "mcp").'},
        includePast:{type:'boolean',description:'Include past appointments (defaults to false).'}
      },
      additionalProperties:false
    }
  },
  {
    name:'reschedule_appointment',
    description:'Move an existing appointment (by ref) to a new available slot atomically.',
    inputSchema:{
      type:'object',
      properties:{
        ref:{type:'string',description:'Appointment ref returned by book_appointment or list_appointments.'},
        slotId:{type:'string',description:'New slot ID returned by find_slots.'},
        day:{type:'string',description:'New date if slotId is not provided.'},
        time:{type:['string','integer'],description:'New start time if slotId is not provided.'},
        serviceId:{type:'string',description:'Optional service ID (defaults to existing appointment service).'},
        staffId:{type:'string',description:'Optional staff member ID.'},
        owner:{type:'string',description:'Owner identifier (defaults to "mcp").'}
      },
      required:['ref'],
      additionalProperties:false
    }
  },
  {
    name:'cancel_appointment',
    description:'Cancel an existing appointment by its ref.',
    inputSchema:{
      type:'object',
      properties:{
        ref:{type:'string',description:'Appointment ref to cancel.'},
        owner:{type:'string',description:'Owner identifier (defaults to "mcp").'}
      },
      required:['ref'],
      additionalProperties:false
    }
  }
];

export function createMcp({schedule,store,defaultOwner='mcp'}){
  function resolveDay(input){
    if(typeof input!=='string')return null;
    const norm=input.trim().toLowerCase();
    const today=schedule.today();
    if(norm==='today')return today;
    if(norm==='tomorrow')return shift(today,1);
    if(validDay(norm))return norm;
    const idx=days.findIndex(d=>norm.startsWith(d));
    if(idx>=0){
      const todayDow=new Date(today+'T12:00Z').getUTCDay();
      return shift(today,(idx-todayDow+7)%7);
    }
    return null;
  }

  function dayFromTimestamp(timestamp){
    const tz=schedule.business.timeZone||'UTC';
    return new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).format(timestamp);
  }

  function resolveServiceId(serviceId){
    if(serviceId!==undefined){
      return schedule.service(serviceId)?.id??null;
    }
    return schedule.business.services[0]?.id??null;
  }

  function resolveSlot({slotId,day,time,serviceId,staffId,except}){
    if(!schedule.configured)return {error:'Schedule is not configured.'};
    if(typeof slotId==='string'&&slotId.trim()){
      const parts=slotId.trim().split('/');
      const inferredService=parts[0];
      const stamp=Number(parts[2]);
      if(!Number.isFinite(stamp))return {error:'Invalid slotId format.'};
      const inferredDay=dayFromTimestamp(stamp);
      const candidates=schedule.slots({day:inferredDay,serviceId:serviceId??inferredService,staffId,except});
      const match=candidates.find(s=>s.id===slotId.trim());
      return match?{slot:match}:{error:'That slot is no longer available.'};
    }
    const resolvedDay=resolveDay(day);
    if(!resolvedDay)return {error:'Provide a valid slotId or day (YYYY-MM-DD, today, tomorrow, or weekday).'};
    const at=parseMinute(time);
    if(at===undefined||Number.isNaN(at))return {error:'Provide a valid time (e.g. "17:00" or "5:00 PM").'};
    const resolvedService=resolveServiceId(serviceId);
    if(!resolvedService)return {error:'Unknown serviceId.'};
    const matches=schedule.slots({day:resolvedDay,serviceId:resolvedService,staffId,except}).filter(s=>s.min===at);
    if(!matches.length)return {error:'No opening is available at that date and time.'};
    return {slot:matches[0]};
  }

  function ownerName(args){
    return typeof args?.owner==='string'&&args.owner.trim()?args.owner.trim():defaultOwner;
  }

  function callTool(name,rawArgs={}){
    if(rawArgs!==null&&(typeof rawArgs!=='object'||Array.isArray(rawArgs)))
      return toolFailure('Tool arguments must be a JSON object.');
    const args=rawArgs??{};

    if(name==='get_business_info'){
      const b=schedule.business;
      const topic=typeof args.topic==='string'?args.topic.trim().toLowerCase():'';
      if(!topic)return toolSuccess({configured:schedule.configured,missing:schedule.missing,today:schedule.today(),...b});
      if(topic==='hours')return toolSuccess({hours:b.hours});
      if(topic==='name'||topic==='business')return toolSuccess({name:b.name});
      if(topic==='price')return toolSuccess({services:b.services.map(({id,name:svcName,price})=>({id,name:svcName,price:price??null}))});
      const faq=Object.entries(b.faqs).find(([q])=>q.toLowerCase()===topic);
      if(faq)return toolSuccess({question:faq[0],answer:faq[1]});
      return toolFailure('Requested business topic was not found.',{availableFaqs:Object.keys(b.faqs)});
    }

    if(name==='find_slots'){
      if(!schedule.configured)return toolFailure('Schedule is not configured.',{missing:schedule.missing});
      const day=resolveDay(args.day);
      if(!day)return toolFailure('Invalid day. Use YYYY-MM-DD, "today", "tomorrow", or a weekday name.');
      const serviceId=resolveServiceId(args.serviceId);
      if(!serviceId)return toolFailure('Unknown serviceId.',{services:schedule.business.services.map(s=>s.id)});
      if(args.staffId!==undefined&&!schedule.business.staff.some(s=>s.id===args.staffId))
        return toolFailure('Unknown staffId.');
      const after=parseMinute(args.after);
      const before=parseMinute(args.before);
      const at=parseMinute(args.at);
      if([after,before,at].some(v=>Number.isNaN(v)))return toolFailure('Invalid time filter.');
      const slots=schedule.slots({day,serviceId,after:after??0,staffId:args.staffId})
        .filter(s=>(before===undefined||s.min<before)&&(at===undefined||s.min===at));
      return toolSuccess({day,serviceId,timeZone:schedule.business.timeZone,count:slots.length,slots});
    }

    if(name==='next_available'){
      if(!schedule.configured)return toolFailure('Schedule is not configured.');
      const serviceId=resolveServiceId(args.serviceId);
      if(!serviceId)return toolFailure('Unknown serviceId.');
      const today=schedule.today();
      for(let offset=0;offset<31;offset++){
        const day=shift(today,offset);
        const slots=schedule.slots({day,serviceId});
        if(slots.length)return toolSuccess({day,serviceId,slot:slots[0],totalOpeningsOnDay:slots.length});
      }
      return toolSuccess({serviceId,slot:null,message:'No openings in the next 31 days.'});
    }

    if(name==='book_appointment'){
      const found=resolveSlot(args);
      if(found.error)return toolFailure(found.error);
      let slot=found.slot;
      const title=typeof args.title==='string'?args.title.trim().slice(0,80):'';
      if(title)slot={...slot,title,service:title};
      const result=store.commit({action:'book',slot,owner:ownerName(args)});
      if(result.status!=='booked')return toolFailure('That slot was just taken. Please pick another time.',{status:result.status});
      const {revision,...booking}=result.booking;
      return toolSuccess({status:'booked',booking});
    }

    if(name==='list_appointments'){
      const now=schedule.now();
      const appointments=store.mine(ownerName(args))
        .filter(b=>args.includePast||b.start>now)
        .map(({revision,...booking})=>booking);
      return toolSuccess({count:appointments.length,appointments});
    }

    if(name==='reschedule_appointment'){
      if(typeof args.ref!=='string'||!args.ref.trim())return toolFailure('Appointment ref is required.');
      const owner=ownerName(args);
      const original=store.mine(owner).find(b=>b.ref===args.ref.trim());
      if(!original)return toolFailure('Appointment not found for this owner.');
      const found=resolveSlot({...args,serviceId:args.serviceId??original.serviceId,except:original.ref});
      if(found.error)return toolFailure(found.error);
      const slot=original.title&&found.slot.serviceId===original.serviceId
        ?{...found.slot,title:original.title,service:original.title}
        :found.slot;
      const result=store.commit({action:'move',slot,original,owner});
      if(result.status!=='rescheduled')return toolFailure('Could not reschedule appointment.',{status:result.status});
      const {revision,...booking}=result.booking;
      return toolSuccess({status:'rescheduled',booking});
    }

    if(name==='cancel_appointment'){
      if(typeof args.ref!=='string'||!args.ref.trim())return toolFailure('Appointment ref is required.');
      const owner=ownerName(args);
      const original=store.mine(owner).find(b=>b.ref===args.ref.trim());
      if(!original)return toolFailure('Appointment not found for this owner.');
      const result=store.commit({action:'cancel',original,owner});
      if(result.status!=='cancelled')return toolFailure('Could not cancel appointment.',{status:result.status});
      const {revision,...booking}=result.booking;
      return toolSuccess({status:'cancelled',booking});
    }

    return null;
  }

  function readResource(uri){
    if(uri==='slotswitch://business'){
      return {
        contents:[{
          uri,
          mimeType:'application/json',
          text:JSON.stringify({configured:schedule.configured,today:schedule.today(),...schedule.business},null,2)
        }]
      };
    }
    if(uri==='slotswitch://appointments'){
      const appointments=store.mine(defaultOwner)
        .filter(b=>b.start>schedule.now())
        .map(({revision,...booking})=>booking);
      return {
        contents:[{
          uri,
          mimeType:'application/json',
          text:JSON.stringify({totalInDatabase:store.count(),mcpUpcomingCount:appointments.length,appointments},null,2)
        }]
      };
    }
    return null;
  }

  async function handleOne(message){
    if(!message||typeof message!=='object'||Array.isArray(message)||message.jsonrpc!=='2.0'||typeof message.method!=='string')
      return rpcError(message?.id??null,-32600,'Invalid Request');

    const {id,method,params}=message;
    const isNotification=id===undefined||id===null;

    if(method==='notifications/initialized'||method==='notifications/cancelled')
      return null;

    if(isNotification)return null;

    if(method==='initialize'){
      const requested=params?.protocolVersion;
      const protocolVersion=SUPPORTED_VERSIONS.includes(requested)?requested:SUPPORTED_VERSIONS[0];
      return rpcResult(id,{
        protocolVersion,
        capabilities:{
          tools:{listChanged:false},
          resources:{subscribe:false,listChanged:false},
          prompts:{listChanged:false}
        },
        serverInfo:{name:'slotswitch',version:'1.0.0'},
        instructions:'Use get_business_info, find_slots, next_available, book_appointment, list_appointments, reschedule_appointment, and cancel_appointment to manage SlotSwitch appointments.'
      });
    }

    if(method==='ping')return rpcResult(id,{});

    if(method==='tools/list')return rpcResult(id,{tools:TOOLS});

    if(method==='tools/call'){
      const toolName=params?.name;
      if(typeof toolName!=='string')return rpcError(id,-32602,'Invalid params: tool name is required.');
      const output=callTool(toolName,params?.arguments);
      if(!output)return rpcError(id,-32602,'Unknown tool: '+toolName);
      return rpcResult(id,output);
    }

    if(method==='resources/list'){
      return rpcResult(id,{
        resources:[
          {uri:'slotswitch://business',name:'Business Configuration',description:'Current SlotSwitch business profile, services, hours, staff, and FAQs.',mimeType:'application/json'},
          {uri:'slotswitch://appointments',name:'Upcoming Appointments',description:'Upcoming MCP-managed appointments and database booking count.',mimeType:'application/json'}
        ]
      });
    }

    if(method==='resources/read'){
      const uri=params?.uri;
      if(typeof uri!=='string')return rpcError(id,-32602,'Invalid params: resource uri is required.');
      const resource=readResource(uri);
      if(!resource)return rpcError(id,-32002,'Resource not found: '+uri);
      return rpcResult(id,resource);
    }

    if(method==='prompts/list'){
      return rpcResult(id,{
        prompts:[
          {
            name:'receptionist_assistant',
            description:'Guide an AI assistant to handle appointment scheduling with SlotSwitch MCP tools.',
            arguments:[{name:'goal',description:'Optional caller goal or request.',required:false}]
          }
        ]
      });
    }

    if(method==='prompts/get'){
      if(params?.name!=='receptionist_assistant')return rpcError(id,-32602,'Unknown prompt: '+String(params?.name??''));
      const goal=typeof params?.arguments?.goal==='string'&&params.arguments.goal.trim()
        ?params.arguments.goal.trim()
        :'Help the caller check availability or manage an appointment.';
      return rpcResult(id,{
        description:'SlotSwitch receptionist workflow',
        messages:[
          {
            role:'user',
            content:{
              type:'text',
              text:`You are the SlotSwitch receptionist for ${schedule.business.name||'this business'} (${schedule.business.timeZone||'local time'}). Always verify availability with find_slots or next_available before calling book_appointment or reschedule_appointment. Caller request: ${goal}`
            }
          }
        ]
      });
    }

    return rpcError(id,-32601,'Method not found: '+method);
  }

  async function handleMessage(payload){
    if(Array.isArray(payload)){
      if(!payload.length)return rpcError(null,-32600,'Invalid Request');
      const responses=(await Promise.all(payload.map(handleOne))).filter(Boolean);
      return responses.length?responses:null;
    }
    return handleOne(payload);
  }

  return {handleMessage,tools:TOOLS};
}
