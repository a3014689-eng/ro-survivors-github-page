// The native engine reports movement and hits, as in cooperative battles.
// Only this ledger resolves HP, eliminations, ownership and the hourly winner.
import {existsSync,readFileSync,writeFileSync,renameSync} from "node:fs";
import {CENTER,HOUR,METAL_HP,PVP_RATIO,RESPAWN,CELL,HALL,WAR_MAP,WAR_PROTOCOL,WAR_MONSTERS,WAR_WEAPONS,warAppearance,warBuild,warStats,
  freshBuild,gearOptions,skillFits,equipWeapon}
  from "../ro-survivors-frontend-2026-12-02/standalone-guild-war-rules.js";
import {validatePartyProfile} from "../ro-survivors-frontend-2026-12-02/standalone-party-protocol.js";

import {validDuelCast} from "../ro-survivors-frontend-2026-12-02/standalone-duel-protocol.js";

// Same mask as the native map. The server never accepts a location in the
// disconnected city portion of the castle story or inside an obstacle.
const mapRoot=new URL("../ro-survivors-frontend-2026-12-02/assets/maps/"+WAR_MAP+"/",import.meta.url);
const walk=readFileSync(new URL("walk.bin",mapRoot));
const walkWidth=344;
export function allowedPoint(x,y) {
  return x>=HALL.x0 && x<=HALL.x1 && y>=HALL.y0 && y<=HALL.y1 &&
    walk[Math.floor(y/CELL)*walkWidth+Math.floor(x/CELL)]===1;
}
function moved(unit,x,y,limit) {
  if(!Number.isFinite(x)||!Number.isFinite(y)||!allowedPoint(x,y))return false;
  const d=Math.hypot(x-unit.x,y-unit.y);
  if(d>limit)return false;
  for(let f=8;f<d;f+=8){
    if(!allowedPoint(unit.x+(x-unit.x)*f/d,unit.y+(y-unit.y)*f/d))return false;
  }
  unit.x=x;unit.y=y;
  return true;
}
const cells=[[63,43],[70,43],[77,43],[77,50],[77,57],[70,57],[63,57],[63,50]];
const spawnPoints=cells.map(([x,y])=>({x:(x+.5)*CELL,y:(y+.5)*CELL}));
const gates=[[70,32],[70,63],[55,35],[85,35],[64,37],[76,37]].map(([x,y])=>({x:(x+.5)*CELL,y:(y+.5)*CELL}));
const kinds=Object.keys(WAR_MONSTERS);
// A same-hour upgrade can restore a pre-talent seat. Keep the locked skills,
// compatible cards and HP ratio while replacing incompatible pieces.
function migrateSeat(p){
  const {job,gender}=p.look, old=p.build, next=freshBuild(job);
  next.skills=old.skills;
  next.cards=old.cards;
  const weapons=gearOptions(job,"weapon",gender);
  const preferred=[old.gear.weapon,next.gear.weapon,...weapons].find(w=>
    weapons.includes(w)&&next.skills.every(id=>skillFits(id,w)));
  equipWeapon(next,preferred);
  for(const k of Object.keys(next.gear)){
    if(k!=="weapon"&&gearOptions(job,k,gender).includes(old.gear[k]))next.gear[k]=old.gear[k];
  }
  p.build=warBuild(job,next,gender);
  p.stats=warStats(job,p.build);
  p.hp=p.hp/p.mhp*p.stats.mhp;
  p.mhp=p.stats.mhp;
}
const pose=a=>[a.id,a.x,a.y,Math.ceil(a.hp),a.face,a.respawn||0,a.life||0,a.attack||0,a.ready?1:0];
const MAX_HIT=3000;

// Cached clients still read score. It mirrors the single capture count and
// never participates in ranking or settlement.
function captureFields(captures, openingOwner) {
  return {captures, openingOwner, score:captures};
}

export function standings(rows,original) {
  return rows.map(row=>({...row,...captureFields(row.captures,row.id===original)}))
    .sort((a,b)=>b.captures-a.captures || Number(b.openingOwner)-Number(a.openingOwner) ||
      b.kills-a.kills || a.reached-b.reached);
}

export function newRound(now,owner=null,previous=null) {
  const start=Math.floor(now/HOUR)*HOUR;
  // The opening credit is not a strike: the first real break still uses epoch 0.
  const rows=owner?[{...identity(owner),captures:1,kills:0,reached:0}]:[];
  return {start,end:start+HOUR,owner,holder:owner?.id??null,hp:METAL_HP,sequence:0,rows,previous};
}

function migrateCaptureCounts(round) {
  // v1 saved the active round as raw breaks. Its previous result, however,
  // was already ranked and marks that round's original owner with bonus.
  const incumbent=round.rows.find(row=>row.id===round.owner?.id);
  if(incumbent)incumbent.captures++;
  if(round.previous){
    round.previous.rows=round.previous.rows.map(({bonus,score,...row})=>{
      return {...row,...captureFields(score ?? row.captures + Number(bonus===1),bonus===1)};
    });
  }
}

export function creditCapture(round,row) {
  if (round.holder===row.id) return false;
  row.captures++;
  row.reached=++round.sequence;
  round.holder=row.id;
  round.hp=METAL_HP;
  return true;
}

const clamp=(x,min,max)=>Math.max(min,Math.min(max,x));
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const living=p=>p.hp>0;
const identity=({id,name,emblem})=>({id,name,emblem});
export function createGuildWar({now=Date.now,random=Math.random,file=null,owner=null,log=()=>{}}={}) {
  let round=newRound(now(),owner),last=now(),lastSave=last,dirty=false,failed=false;
  let seats=new Map(),serial=0,revision=0,events=[],mobSerial=0,nextSpawn=0;
  const players=new Map(),monsters=new Map(),pending=new Map(),budgets=new Map();
  let host=null,nextReceipt=0;
  const eligible=p=>p?.ready&&!p.offline&&living(p)&&now()-p.lastPacket<=2200;
  if(file&&existsSync(file)){
    // Fail closed rather than silently replacing a corrupt impact ledger.
    const saved=JSON.parse(readFileSync(file,"utf8"));
    if(![1,2].includes(saved.v)||!Array.isArray(saved.round?.rows)||saved.round.end!==saved.round.start+HOUR||
       !(saved.round.hp>0&&saved.round.hp<=METAL_HP))throw Error("Invalid guild war journal");
    round=saved.round;
    if(saved.v===1){
      migrateCaptureCounts(round);
      dirty=true;
    }
    seats=new Map(saved.seats);
    serial=saved.serial;
    for(const p of seats.values()){
      if(p.build.talents===undefined)migrateSeat(p);
      p.ready=false;
      if(!allowedPoint(p.x,p.y))assignSpawnPoint(p);
    }
  }
  function save() {
    if(!file)return;
    const body=JSON.stringify({v:2,round,seats:[...seats],serial});
    writeFileSync(file+".tmp",body,{mode:0o600,flush:true});
    renameSync(file+".tmp",file);
    lastSave=now();
    dirty=failed=false;
  }
  function persist(){
    if(!file)return;
    try{save();}catch(error){
      if(!failed)log("Guild war paused: "+error.message);
      failed=true;
    }
  }
  function record(kind,detail){
    // Monster kill credit now drives private progression, even on busy frames.
    if(events.length>=256&&!["capture","kill","revive","slain"].includes(kind))return;
    events.push({kind,...detail});
  }
  const rank=()=>standings(round.rows,round.owner?.id);
  // Publish at the scoring boundary. A status read can roll the round over
  // before the next socket tick, even with no fighters left in the room.
  const town = new Set();
  function subscribe(listener) {
    town.add(listener);
    return () => town.delete(listener);
  }
  function announce(kind, match, row) {
    if (failed || !town.size) return;
    const notice = {kind, start:match.start, sequence:match.sequence, guild:row?.name ?? null};
    if (row) Object.assign(notice, {
      emblem:row.emblem, kills:row.kills, ...captureFields(row.captures,row.id===match.owner?.id),
    });
    for (const send of town) send(notice);
  }
  function boundary(at) {
    if(failed){
      if(at-lastSave>1000){lastSave=at;persist();}
      if(failed)return;
    }
    if(at<round.end)return;
    // Count attacks that reached the server before the cutoff even when the
    // defense response is still in flight. Never apply these to the next round.
    for(const receipt of pending.values())resolveHit(receipt,receipt.amount,round.end-1);
    const rows=rank();
    const top=rows[0];
    // With a vacant castle and no captures, a unique kill lead breaks the
    // zero-capture tie. No guild reached a capture if everyone stayed at zero.
    const winner=top && (top.captures>0 || top.kills>(rows[1]?.kills??0)) ? identity(top) : null;
    const finished=round;
    const result={start:round.start,end:round.end,winner,rows};
    round=newRound(at,winner,result);
    players.clear();monsters.clear();seats.clear();events=[];pending.clear();budgets.clear();host=null;
    revision++;serial=0;mobSerial=0;nextSpawn=0;last=at;
    persist();
    announce("result",finished,winner ? top : null);
  }
  function status() {
    const at=now();boundary(at);
    return {protocol:WAR_PROTOCOL,now:at,start:round.start,end:round.end,owner:round.owner,holder:round.holder,
      epoch:round.sequence,metal:round.hp,maxMetal:METAL_HP,rows:rank(),previous:round.previous,paused:failed};
  }
  function assignSpawnPoint(p) {
    const index=(Math.floor(random()*spawnPoints.length)+p.id)%spawnPoints.length;
    Object.assign(p,spawnPoints[index]);
  }
  // A downed seat cannot move. Its last accepted position is also its
  // revival position, even if the player reconnects after the countdown.
  function beginLife(p,at) {
    p.hp=p.mhp;p.face=0;p.respawn=0;p.protect=at+2200;p.life=(p.life||0)+1;
    p.attack=0;p.lastMove=at;
    dirty=true;
  }
  function join(user,rawProfile,loadout,start) {
    const at=now();boundary(at);
    if(failed)return {error:"unavailable"};
    if(start!==round.start)return {error:"ended"};
    const clean=validatePartyProfile(rawProfile);
    const job=clean?.look.promotion??clean?.look.job;
    const build=clean&&warBuild(job,loadout,clean.look.gender);
    if(!build)return {error:"build"};
    if(rawProfile.look.equip?.falcon===true)clean.look.equip.falcon=true;
    const look=warAppearance(job,clean.look,build.gear.weapon);
    const old=seats.get(user.seat);
    if(old&&old.guild!==user.guild)return {error:"switched"};
    if(old&&(old.look.job!==job||JSON.stringify(old.build)!==JSON.stringify(build)))return {error:"locked",build:old.build,job:old.look.job};
    let row=round.rows.find(r=>r.id===user.guild);
    if(!row){
      row={id:user.guild,name:user.name,emblem:user.emblem,captures:0,kills:0,reached:0};
      round.rows.push(row);
    }
    let p=old;
    if(!p) {
      const stats=warStats(job,build);
      p={id:++serial,name:clean.name,guild:user.guild,build,stats,mhp:stats.mhp,
        revive:stats.revives||0};
      assignSpawnPoint(p);
      beginLife(p,at);
      seats.set(user.seat,p);
    }
    // A visit can refresh the display without resetting the locked kit or HP.
    p.look=look;
    p.offline=0;p.ready=false;p.seq=0;p.lastPacket=at;p.lastMove=at;
    p.moveCredit=48;
    if(p.respawn && at>=p.respawn)beginLife(p,at);
    players.set(p.id,p);revision++;
    dirty=true;
    return {id:p.id,spawn:pose(p),profile:{name:p.name,look:p.look}};
  }
  function leave(id){
    const p=players.get(id);
    if(!p)return;
    p.offline=now()+5000;
  }
  function spawn(at) {
    if(at<nextSpawn||monsters.size>=Math.min(45,6+players.size*2))return;
    nextSpawn=at+850;
    const id=++mobSerial,kind=kinds[(id-1)%kinds.length],def=WAR_MONSTERS[kind];
    const gate=gates[(id+Math.floor(random()*gates.length))%gates.length];
    const elite=id%9===0;
    const mhp=elite?def.hp*2:def.hp;
    monsters.set(-id,{id:-id,kind,...gate,hp:mhp,mhp,elite,face:0,next:at+500,attack:0});
    revision++;
  }
  function resolveHit(receipt,damage,at){
    if(!pending.delete(receipt.id))return;
    const target=players.get(receipt.to);
    if(!target||!living(target)||target.life!==receipt.life)return;
    if(receipt.from>0)record("impact",{from:receipt.from,to:receipt.to,amount:Math.min(target.hp,damage)});
    target.hp=Math.max(0,target.hp-damage);
    if(target.hp===0){
      if(target.revive>0){
        target.revive--;target.hp=target.mhp;target.protect=at+1000;
        target.life++;
        record("revive",{to:target.id});
      }else{
        target.respawn=at+RESPAWN;
        if(receipt.guild){
          round.rows.find(r=>r.id===receipt.guild).kills++;
          record("kill",{by:receipt.name,victim:target.name});
        }
      }
      persist();
    }
    dirty=true;
  }
  function hurt(from,target,damage,at){
    if(!target?.ready || !living(target) || target.protect>at || target.guild===from.guild)return;
    const amount=from.id>0?damage*PVP_RATIO:damage;
    const hit={id:++nextReceipt,from:from.id,to:target.id,life:target.life,amount,until:at+900,
      guild:from.guild,name:from.name};
    pending.set(hit.id,hit);
    record("hurt",{id:hit.id,from:from.id,to:hit.to,amount,life:hit.life});
  }
  // Clients resolve evasion, armor, immunity, shields and card reactions via
  // hurtPlayer. Missing receipts spend the original hit, never skip it.
  function settle(at){
    for(const hit of pending.values())if(at>=hit.until)resolveHit(hit,hit.amount,at);
  }
  function damage(p,hit,at){
    if(!Array.isArray(hit))return;
    const [id,amount,epoch,stun,slow]=hit;
    const target=id===0?CENTER:id>0?players.get(id):monsters.get(id);
    if(!target || !Number.isSafeInteger(id) || !Number.isFinite(amount)||amount<=0||amount>1000000 ||
       distance(p,target)>1450 || id===0&&(p.guild===round.holder||epoch!==round.sequence) ||
       id>0&&(target.guild===p.guild||target.life!==epoch||!living(target)))return;
    // Limit repeated reports across reconnects, separately per target so
    // real area hits on a crowd don't consume another target's allowance.
    const key=p.id+":"+id;
    const budget=budgets.get(key)??{at,credit:MAX_HIT};
    budget.credit=Math.min(MAX_HIT,budget.credit+Math.max(0,at-budget.at)*1.5);
    const dealt=Math.min(amount,budget.credit);
    budgets.set(key,{at,credit:budget.credit-dealt});
    if(!dealt)return;
    p.protect=0;dirty=true;
    if(id===0){
      round.hp=Math.max(0,round.hp-dealt);
      if(round.hp===0){
        const row=round.rows.find(r=>r.id===p.guild);
        creditCapture(round,row);
        record("capture",{guild:row.name,by:p.name,captures:row.captures});
        persist();
        announce("capture",round,row);
      }
    }else if(id>0){
      hurt(p,target,dealt,at);
    }else{
      target.hp=Math.max(0,target.hp-dealt);
      if(!target.hp){
        monsters.delete(id);revision++;
        record("slain",{id,by:p.id});
        p.hp=Math.min(p.mhp,p.hp+35*(1+(p.stats.potionMult||0)));
      }
    }
    if(id && (stun>0||slow>0)&&Number.isFinite(stun)&&Number.isFinite(slow))
      record("control",{to:id,stun:clamp(stun,0,1),slow:clamp(slow,0,2)});
  }
  function hostReport(list,at){
    if(!Array.isArray(list)||list.length>45)return;
    for(const row of list){
      if(!Array.isArray(row))continue;
      const [id,x,y,face,victim]=row, mob=monsters.get(id);
      if(!mob || !moved(mob,x,y,120))continue;
      if(Number.isInteger(face))mob.face=face&7;
      const target=players.get(victim), def=WAR_MONSTERS[mob.kind];
      if(!target || !target.ready || mob.next>at || distance(mob,target)>def.radius+90)continue;
      mob.next=at+1250;mob.attack=at;
      hurt(mob,target,def.damage*(mob.elite?1.5:1),at);
    }
  }
  function support(p,raw){
    const src=raw?.src;
    if(!p.build.skills.includes(src))return;
    const effect={src};
    if(src==="blessing" && Array.isArray(raw.buffs)){
      effect.buffs=raw.buffs.slice(0,4).filter(row=>Array.isArray(row)&&row.length===3&&
        ["blessing","castHaste","haste","regen"].includes(row[0])&&
        Number.isFinite(row[1])&&row[1]>=0&&row[1]<=1&&Number.isFinite(row[2])&&row[2]>0&&row[2]<=60);
    }else if(src==="potion_pitcher"){
      const potion=raw.potion;
      if(!potion||typeof potion.id!=="string"||potion.id.length!==36||
          players.get(potion.to)?.guild!==p.guild||!Number.isFinite(potion.amount)||!Number.isFinite(potion.regen))return;
      effect.potion={id:potion.id,to:potion.to,amount:clamp(potion.amount,0,500),regen:clamp(potion.regen,0,50)};
    }else if(["heal","sanctuary","aqua_benedicta"].includes(src)&&Number.isFinite(raw.heal)){
      effect.heal=clamp(raw.heal,0,500);
      if(src!=="heal"){
        if(!Array.isArray(raw.area)||raw.area.length!==3||!raw.area.every(Number.isFinite)||
            Math.hypot(raw.area[0]-p.x,raw.area[1]-p.y)>900||raw.area[2]>520)return;
        effect.area=raw.area;
      }
    }else return;
    record("support",{from:p.id,guild:p.guild,effect,x:p.x,y:p.y});
  }
  function control(id,input){
    const p=players.get(id),at=now();
    if(!p||p.offline||at>=round.end||failed||input?.t!=="native"||
       !Number.isSafeInteger(input.seq)||input.seq<=p.seq||input.life!==p.life)return;
    p.seq=input.seq;
    if(!p.ready){
      p.ready=true;
      if(!p.entered){p.protect=at+2200;p.entered=true;}
      revision++;
    }
    p.lastPacket=at;
    settle(at);
    if(!living(p))return;
    p.moveCredit=Math.min(220,p.moveCredit+clamp(at-p.lastMove,0,500)*.55);p.lastMove=at;
    if(Number.isFinite(input.x)&&Number.isFinite(input.y)){
      const delta=Math.hypot(input.x-p.x,input.y-p.y);
      if(moved(p,input.x,input.y,p.moveCredit))p.moveCredit-=delta;
    }
    if(Number.isInteger(input.face))p.face=input.face&7;
    if(Array.isArray(input.receipts))for(const row of input.receipts.slice(0,64)){
      if(!Array.isArray(row))continue;
      const [key,value]=row, hit=pending.get(key);
      if(hit?.to===id&&Number.isFinite(value)&&value>=0&&value<=Math.ceil(hit.amount*1.2))
        resolveHit(hit,value,at);
    }
    if(!living(p))return;
    if(input.heal>0&&Number.isFinite(input.heal)){
      if(!p.healAt||at-p.healAt>=1000){p.healAt=at;p.healed=0;}
      const amount=Math.min(input.heal,Math.max(0,p.mhp*.35-p.healed),p.mhp-p.hp);
      p.healed+=amount;p.hp+=amount;
    }
    if(Array.isArray(input.casts))for(const cast of input.casts.slice(0,8)){
      if(!validDuelCast(cast))continue;
      const skill=cast[0].replace(/@bow$/,"");
      if(!p.build.skills.includes(skill)&&skill!==WAR_WEAPONS[p.build.gear.weapon].attack)continue;
      p.attack=at;
      record("cast",{from:id,cast});
    }
    if(Array.isArray(input.support))for(const effect of input.support.slice(0,8))support(p,effect);
    if(Array.isArray(input.hits))for(const hit of input.hits.slice(0,64))damage(p,hit,at);
    if(id===host)hostReport(input.mobs,at);
    dirty=true;
  }
  function tick() {
    const at=now();
    boundary(at);
    if(!failed){
      settle(at);
      for(const p of players.values()){
        if(p.offline&&p.offline<=at){players.delete(p.id);revision++;continue;}
        if(p.respawn&&at>=p.respawn)beginLife(p,at);
      }
      if(!eligible(players.get(host)))host=[...players.values()].find(eligible)?.id??null;
      if(host)spawn(at);
      if(at-last>=5000){
        for(const [key,budget] of budgets)if(at-budget.at>5000)budgets.delete(key);
        last=at;
      }
      if(dirty&&at-lastSave>=5000)persist();
    }
    const updates=events;events=[];
    return {start:round.start,at,host,epoch:round.sequence,hp:round.hp,holder:round.holder,revision,events:updates,
      entities:[...players.values(),...monsters.values()].map(pose),paused:failed};
  }
  function roster(){
    return [...players.values(),...monsters.values()].map(p=>p.id>0?
      {id:p.id,name:p.name,guild:p.guild,look:p.look,mhp:p.mhp}:{id:p.id,kind:p.kind,mhp:p.mhp,elite:p.elite});
  }
  return {join,leave,control,status,tick,save,roster,rank,subscribe,get start(){return round.start;}};
}
