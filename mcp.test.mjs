import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {memoryStore} from './store.js';
import {createSchedule} from './schedule.mjs';
import {createMcp} from './mcp.mjs';

const day='2030-01-04';
function fixture(){
  const store=memoryStore();
  const schedule=createSchedule({
    name:'Test Clinic',
    timeZone:'America/New_York',
    services:[{id:'consult',name:'Consultation',durationMinutes:30,price:'$50'}],
    hours:{fri:[['17:00','19:00']],sat:[['09:00','11:00']]},
    faqs:{'Do you have parking?':'Free parking is behind the building.'}
  },store,()=>Date.parse('2030-01-01T00:00Z'));
  const mcp=createMcp({schedule,store});
  const call=(method,params,id=1)=>mcp.handleMessage({jsonrpc:'2.0',id,method,params});
  return {mcp,store,call};
}

test('MCP initialize, capabilities, notifications, resources, and prompts',async()=>{
  const {mcp,call}=fixture();
  const init=await call('initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'qa',version:'1.0'}});
  assert.equal(init.result.protocolVersion,'2025-03-26');
  assert.equal(init.result.serverInfo.name,'slotswitch');
  assert.equal(await mcp.handleMessage({jsonrpc:'2.0',method:'notifications/initialized'}),null);
  assert.deepEqual((await call('ping',{})).result,{});

  const tools=(await call('tools/list')).result.tools;
  assert(tools.some(t=>t.name==='book_appointment'));
  const resources=(await call('resources/list')).result.resources;
  assert.equal(resources.length,2);
  const biz=await call('resources/read',{uri:'slotswitch://business'});
  assert.match(biz.result.contents[0].text,/Test Clinic/);
  const prompts=(await call('prompts/list')).result.prompts;
  assert.equal(prompts[0].name,'receptionist_assistant');
  const prompt=await call('prompts/get',{name:'receptionist_assistant',arguments:{goal:'Book Friday'}});
  assert.match(prompt.result.messages[0].content.text,/Test Clinic/);
});

test('MCP tools support find, book, conflict guard, list, reschedule, and cancel',async()=>{
  const {call,store}=fixture();

  const info=await call('tools/call',{name:'get_business_info',arguments:{topic:'Do you have parking?'}});
  assert.equal(info.result.structuredContent.answer,'Free parking is behind the building.');

  const found=await call('tools/call',{name:'find_slots',arguments:{day,after:'17:30'}});
  const slots=found.result.structuredContent.slots;
  assert(slots.length>0);
  assert.equal(slots[0].time,'5:30 PM');

  const booked=await call('tools/call',{name:'book_appointment',arguments:{slotId:slots[0].id,title:'Checkup'}});
  const ref=booked.result.structuredContent.booking.ref;
  assert.equal(booked.result.structuredContent.status,'booked');
  assert.equal(store.count(),1);

  const conflict=await call('tools/call',{name:'book_appointment',arguments:{slotId:slots[0].id}});
  assert.equal(conflict.result.isError,true);

  const listed=await call('tools/call',{name:'list_appointments',arguments:{}});
  assert.equal(listed.result.structuredContent.count,1);
  assert.equal(listed.result.structuredContent.appointments[0].ref,ref);

  const moved=await call('tools/call',{name:'reschedule_appointment',arguments:{ref,day:'2030-01-05',time:'9:00 AM'}});
  assert.equal(moved.result.structuredContent.status,'rescheduled');
  assert.equal(moved.result.structuredContent.booking.day,'2030-01-05');

  const cancelled=await call('tools/call',{name:'cancel_appointment',arguments:{ref}});
  assert.equal(cancelled.result.structuredContent.status,'cancelled');
  assert.equal(store.count(),0);
});

test('MCP stdio entrypoint handles JSON-RPC over stdin/stdout',async()=>{
  const child=spawn(process.execPath,['mcp-server.mjs'],{
    env:{...process.env,SLOTSWITCH_DB_PATH:':memory:'},
    stdio:['pipe','pipe','pipe']
  });
  let out='';
  child.stdout.on('data',d=>{out+=d;});
  child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-03-26'}})+'\n');
  child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:2,method:'tools/list'})+'\n');
  child.stdin.end();
  const [code]=await new Promise(resolve=>child.once('close',(c)=>resolve([c])));
  assert.equal(code,0);
  const lines=out.trim().split(/\r?\n/).map(line=>JSON.parse(line));
  assert.equal(lines.length,2);
  assert.equal(lines[0].result.serverInfo.name,'slotswitch');
  assert(lines[1].result.tools.length>=7);
});
