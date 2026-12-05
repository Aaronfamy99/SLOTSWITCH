import readline from 'node:readline';
import {resolve} from 'node:path';
import {loadBusiness} from './business-config.mjs';
import {sqliteStore} from './store.js';
import {createSchedule} from './schedule.mjs';
import {createMcp} from './mcp.mjs';

const profile=await loadBusiness(process.env.SLOTSWITCH_CONFIG);
const dbPath=process.env.SLOTSWITCH_DB_PATH?.trim()||resolve('data','slotswitch.sqlite');
const store=sqliteStore(dbPath);
const schedule=createSchedule(profile.config,store);
const mcp=createMcp({schedule,store});

const rl=readline.createInterface({input:process.stdin,crlfDelay:Infinity});

rl.on('line',async line=>{
  const trimmed=line.trim();
  if(!trimmed)return;
  let message;
  try{
    message=JSON.parse(trimmed);
  }catch{
    process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Parse error'}})+'\n');
    return;
  }
  try{
    const response=await mcp.handleMessage(message);
    if(response)process.stdout.write(JSON.stringify(response)+'\n');
  }catch(error){
    console.error('[SlotSwitch MCP]',error);
    const id=message&&typeof message==='object'&&!Array.isArray(message)?message.id??null:null;
    if(id!==null)process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,error:{code:-32603,message:'Internal error'}})+'\n');
  }
});

const shutdown=()=>{
  rl.close();
  try{store.close();}catch{}
};
rl.on('close',()=>process.exit(0));
process.on('SIGINT',()=>{shutdown();process.exit(0);});
process.on('SIGTERM',()=>{shutdown();process.exit(0);});
