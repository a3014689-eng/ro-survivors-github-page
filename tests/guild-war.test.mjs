import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {createGuildWar,standings,newRound,creditCapture,allowedPoint} from "../server/guild-war.mjs";
import {warNoticeText} from "../ro-survivors-frontend-2026-12-02/standalone-town-war-news.js";
import {freshBuild,warBuild,warStats,WAR_JOBS,WAR_CARDS,STANDARD,SLOTS,HOUR,METAL_HP,WAR_PROTOCOL,CENTER} from "../ro-survivors-frontend-2026-12-02/standalone-guild-war-rules.js";

const hero={name:"守衛",look:{job:"swordsman",gender:"m",equip:{weapon:1252}},cards:[4147],level:99};
const user=(id,guild=id)=>({seat:id,guild,name:guild,emblem:1});
const build=()=>({...freshBuild("swordsman"),skills:["bash","magnum","sword_dance","shield_bash"]});
const team=(id,captures,kills=0,reached=0)=>({id,name:id,emblem:1,captures,kills,reached});

test("guild war uses the current Tower pools and all distinct monster cards, including MVPs",()=>{
  execFileSync(process.execPath,["scripts/build-guild-war-catalog.mjs","--check"]);
  for(const [job,def] of Object.entries(WAR_JOBS)){
    assert.ok(warBuild(job,{...freshBuild(job),skills:def.skills.slice(0,def.limit)}),job);
  }
  for(const id of Object.keys(WAR_CARDS)){
    const next={...build(),cards:[Number(id)]};
    assert.ok(warBuild("swordsman",next),id);
    assert.ok(Object.values(warStats("swordsman",next)).every(Number.isFinite));
  }
  for(const id of [4146,4147,4168,4128,4625])assert.ok(WAR_CARDS[id].mvp);
  assert.equal(Object.keys(WAR_CARDS).length,147);
});

test("every class can remove, replace or reorder its suggested starting skill",()=>{
  for(const [job,def] of Object.entries(WAR_JOBS)){
    const draft=freshBuild(job);
    assert.deepEqual(draft.skills,[def.start]);
    const skills=def.skills.filter(id=>id!==def.start).slice(0,def.limit);
    assert.equal(skills.length,def.limit,job);
    assert.deepEqual(warBuild(job,{...draft,skills})?.skills,skills,job);
    const reordered=[...skills.slice(1),def.start];
    assert.deepEqual(warBuild(job,{...draft,skills:reordered})?.skills,reordered,job);
    assert.equal(warBuild(job,{...draft,skills:[...skills,def.start]}),null);
  }
});

test("no saved gear, card copies, temporary duplicates, invalid slots or injected skill stats",()=>{
  const validate=patch=>warBuild("swordsman",{...build(),...patch});
  for(const patch of [
    {cards:[4147,4147]},{cards:[4147,94147]},{cards:[94148]},{cards:[888888]},
    {cards:[4146,4128]},{cards:[4060,4025,4147]},{cards:["4146"]},
    {inventory:[{itemId:1101}]},{equipped:{}},{gear:{...build().gear,weapon:1101}},
    {gear:{...build().gear,armor:-1}},{gear:{...build().gear,refine:7}},
    {skills:["bash","bash","bash","bash"]},{skills:["bash","magnum"]},
    {skills:["bash","magnum","endure","meteor_storm"]},{skills:["magnum","endure","shield_bash","firebolt"]},
  ])assert.equal(validate(patch),null,JSON.stringify(patch));
  assert.ok(validate({cards:[4147,4025,4146,4003,4006,4100,4004,4015,4010]}));
  for(const slot of Object.keys(SLOTS))for(const index of STANDARD[slot].keys())
    assert.ok(validate({gear:{...build().gear,[slot]:index}}));
  assert.equal(warStats("swordsman",validate({cards:[4146]})).mayaCounter,.1);
});

test("public town notices distinguish a capture from the final owner and exclude private identities",()=>{
  let at=0;
  const arena=createGuildWar({now:()=>at,owner:team("城主",0)});
  const posted=[];
  const stop=arena.subscribe(value=>posted.push(value));
  const {id}=arena.join(user("private-seat","挑戰者"),hero,build(),0);
  for(let seq=1;seq<=6;seq++){
    at+=2000;
    arena.control(id,{t:"native",seq,life:1,hits:[[0,3000,0]]});
  }
  // A status read can cross the hour before the next frame or SSE heartbeat.
  at=HOUR;
  arena.status();arena.tick();arena.status();
  assert.deepEqual(posted,[
    {kind:"capture",start:0,sequence:1,guild:"挑戰者",emblem:1,score:1,captures:1,kills:0},
    {kind:"result",start:0,sequence:1,guild:"城主",emblem:1,score:1,captures:0,kills:0},
  ]);
  assert.match(warNoticeText(posted[0]).title,/挑戰者 攻佔/);
  assert.match(warNoticeText(posted[1]).detail,/原城主 \+1/);
  assert.equal(warNoticeText({...posted[0],emblem:-1}),null);
  stop();
  at+=HOUR;
  arena.tick();
  assert.equal(posted.length,2);
  const vacant=createGuildWar({now:()=>at});
  vacant.subscribe(value=>posted.push(value));
  at+=HOUR;
  vacant.tick();
  assert.match(warNoticeText(posted[2]).detail,/無城主/);
});

test("scoring adds only the opening owner's point, then owner, kills, earliest to reach tied total",()=>{
  const a=team("a",2,0,7),b=team("b",3,10,5),c=team("c",3,9,4);
  assert.deepEqual(standings([b,c,a],"a").map(x=>x.id),["a","b","c"]);
  assert.equal(standings([b,c,a],"a")[0].score,3);
  assert.equal(a.captures,2);
  assert.equal(standings([b,c,a],"other")[0].id,"b");
  c.kills=10;
  assert.equal(standings([b,c,a],"other")[0].id,"c");
  assert.equal(standings([b,c,team("d",4,0,8)],"a")[0].id,"d");
  const r=newRound(HOUR+500,a);
  assert.equal(r.holder,"a");
  assert.equal(creditCapture(r,r.rows[0]),false);
  r.rows.push(team("b",0));
  assert.equal(creditCapture(r,r.rows[1]),true);
  assert.equal(creditCapture(r,r.rows[1]),false);
  assert.equal(creditCapture(r,r.rows[0]),true);
  assert.equal(creditCapture(r,r.rows[1]),true);
  assert.deepEqual(r.rows.map(x=>[x.captures,x.reached]),[[1,2],[2,3]]);
  assert.equal(standings(r.rows,"a")[0].id,"a");
});

test("one shared metal, respawning monsters, rejoin, disk recovery and exact hourly rollover",t=>{
  const dir=mkdtempSync(join(tmpdir(),"ro-war-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  let at=HOUR+1000;
  const options={now:()=>at,random:()=>0,file:join(dir,"castle.json")};
  let arena=createGuildWar(options);
  const b=build();
  assert.equal(arena.status().end,2*HOUR);
  assert.equal(arena.join(user("a"),hero,b,0).error,"ended");
  const {id}=arena.join(user("a"),hero,b,HOUR);
  assert.ok(id);
  assert.deepEqual(arena.roster()[0].look.equip,{weapon:1101,shield:2101});
  assert.equal(arena.join(user("a","b"),hero,b,HOUR).error,"switched");
  assert.equal(arena.join(user("a"),hero,{...b,cards:[4147]},HOUR).error,"locked");
  let seq=0;
  const send=hits=>arena.control(id,{t:"native",seq:++seq,life:1,hits});
  send([]);
  at+=1000;
  let frame=arena.tick();
  assert.equal(frame.host,id);
  assert.ok(frame.entities.some(e=>e[0]<0));
  assert.equal(frame.hp,METAL_HP,"no simulated skills while native client is idle");
  send([[0,1000,0]]);
  assert.equal(arena.tick().hp,METAL_HP-1000);
  let captures=0;
  for(let i=0;i<20;i++){
    at+=1000;
    send([[0,1500,0]]);
    frame=arena.tick();
    captures+=frame.events.filter(e=>e.kind==="capture").length;
    if(captures)assert.equal(frame.hp,METAL_HP);
  }
  send([[0,1000,1]]);
  assert.equal(arena.tick().hp,METAL_HP,"defender cannot damage objective");
  assert.equal(captures,1);
  assert.equal(arena.rank()[0].kills,0);
  assert.equal(arena.rank()[0].bonus,0);
  assert.equal(arena.status().holder,"a");
  arena.leave(id);arena.save();arena=createGuildWar(options);
  assert.equal(arena.status().holder,"a");
  assert.equal(arena.join(user("a"),hero,b,HOUR).id,id);
  at=2*HOUR-1;
  assert.equal(arena.status().start,HOUR);
  at++;
  const next=arena.status();
  assert.equal(next.previous.winner.id,"a");
  assert.equal(next.owner.id,"a");
  assert.equal(next.holder,"a");
  assert.deepEqual(next.rows.map(r=>[r.score,r.bonus,r.captures,r.kills]),[[1,1,0,0]]);
  assert.equal(arena.roster().length,0);
  at+=HOUR;
  assert.equal(createGuildWar(options).status().previous.winner.id,"a");
});

test("combat is server timed, enemy players take 10%, no ally damage, no kills for monsters",()=>{
  let at=0;
  const arena=createGuildWar({now:()=>at,random:()=>.25});
  const b=build(); b.gear.weapon=1;b.gear.shield=1;b.gear.armor=0;b.gear.shoes=1;
  const a=arena.join(user("a"),hero,b,0).id;
  const ally=arena.join(user("ally","a"),hero,b,0).id;
  const enemy=arena.join(user("b"),hero,b,0).id;
  const send=(id,seq,data={})=>arena.control(id,{t:"native",seq,life:1,...data});
  for(const id of [a,ally,enemy])send(id,1);
  at=2300;
  const attack={hits:[[ally,100,1],[enemy,100,1]]};
  send(a,2,attack);send(a,2,attack);
  const first=arena.tick().events.filter(e=>e.kind==="hurt");
  assert.equal(first.length,1);
  assert.equal(first[0].to,enemy);
  assert.equal(first[0].amount,10);
  const ack={receipts:[[first[0].id,8]]};
  send(ally,2,ack);
  send(enemy,2,ack);
  send(enemy,3,ack);
  const hp=()=>arena.tick().entities.find(e=>e[0]===enemy)[3];
  assert.equal(hp(),warStats("swordsman",b).mhp-8);
  for(let i=0;i<6;i++){
    at+=2000;send(a,3+i,{hits:[[enemy,3000,1]]});
    at+=950;arena.tick();
    if(hp()===0)break;
  }
  assert.equal(hp(),0);
  assert.equal(arena.rank().find(r=>r.id==="a").kills,1);
  at+=7000;
  assert.equal(hp(),warStats("swordsman",b).mhp);
  assert.equal(arena.status().metal,METAL_HP);
});

test("castle walk grid, host migration, stale captures and native monster reports",()=>{
  let now=1;
  const arena=createGuildWar({now:()=>now,random:()=>0});
  const a=arena.join(user("a"),hero,build(),0);
  const b=arena.join(user("b"),hero,build(),0);
  assert.ok(allowedPoint(CENTER.x,CENTER.y));
  assert.ok(!allowedPoint(0,0));
  const send=(p,seq,fields={})=>arena.control(p.id,{t:"native",seq,life:1,...fields});
  send(a,1,{x:0,y:0});send(b,1);
  const start=arena.tick(),m=start.entities.find(e=>e[0]<0);
  assert.equal(start.host,a.id);
  assert.equal(start.entities[0][1],a.spawn[1]);
  const mobs=[[m[0],m[1]+3,m[2],0,0]];
  send(b,2,{mobs});
  assert.equal(arena.tick().entities.find(e=>e[0]===m[0])[1],m[1]);
  send(a,2,{mobs});
  assert.equal(arena.tick().entities.find(e=>e[0]===m[0])[1],m[1]+3);
  for(let i=0;i<7;i++){
    now+=2000;send(a,3+i,{hits:[[0,3000,0]]});send(b,3+i);
  }
  assert.equal(arena.status().holder,"a");
  send(b,11,{hits:[[0,1000,0]]});
  assert.equal(arena.status().metal,METAL_HP);
  send(b,12,{hits:[[0,1000,1]]});
  assert.equal(arena.status().metal,METAL_HP-1000);
  arena.leave(a.id);
  assert.equal(arena.tick().host,b.id);
});

test("live socket uses redeemed membership, rejects forged damage and closes with the old round's winner",async t=>{
  const {createPartyServer}=await import("../server/party-server.mjs");
  const {WebSocket}=await import("ws");
  const {randomUUID}=await import("node:crypto");
  const {once}=await import("node:events");
  let at=HOUR-350;
  const arena=createGuildWar({now:()=>at,owner:team("castle",0)});
  const secret=randomUUID();
  const server=createPartyServer({guildWar:{arena,redeem:token=>token===secret?user("seat","castle"):null}});
  const url=await server.listen();
  t.after(()=>server.close());
  function open(token,buildData){
    const ws=new WebSocket(url.replace("http:","ws:")+"/guild-war/socket",{origin:"http://localhost:8214"});
    ws.once("open",()=>ws.send(JSON.stringify({t:"join",v:WAR_PROTOCOL,token,guild:"fake",start:0,profile:hero,build:buildData})));
    return ws;
  }
  const read=async ws=>JSON.parse((await once(ws,"message"))[0].toString());
  const invalid=open(randomUUID(),build());
  assert.equal((await read(invalid)).error,"membership");
  const bad=open(secret,{...build(),cards:[4146,4146]});
  assert.equal((await read(bad)).error,"build");
  const spoof=open(secret,build());
  const info=await read(spoof);
  assert.equal(info.rows.length,1);
  assert.equal(info.rows[0].name,"castle");
  assert.ok(!JSON.stringify(info).includes(secret));
  spoof.send(JSON.stringify({t:"damage",amount:1e15}));
  await once(spoof,"close");
  assert.equal(arena.status().metal,METAL_HP);
  const player=open(secret,build());
  const welcome=await read(player);
  assert.equal(info.me,welcome.me);
  const result=new Promise((resolve,reject)=>{
    player.on("message",data=>{
      const msg=JSON.parse(data);
      if(msg.t==="result")resolve(msg);
    });
    player.on("close",()=>reject(Error("No result")));
  });
  at=HOUR;
  const done=await result;
  assert.equal(done.winner.id,"castle");
  assert.equal(done.rows[0].bonus,1);
  const next=await (await fetch(url+"/guild-war")).json();
  assert.equal(next.start,HOUR);
  assert.equal(next.previous.winner.id,"castle");
  assert.equal(next.rows[0].score,1);
});

test("native skill and support forwarding is bound to the locked selection and actual guild",()=>{
  const arena=createGuildWar({now:()=>13000,random:()=>0});
  const kit={...freshBuild("acolyte"),skills:["heal","holy_light","ruwach","blessing"]};
  const {id}=arena.join(user("priest","a"),{...hero,look:{job:"acolyte",gender:"f"}},kit,0);
  const skills=[["holy_light",1,null],["meteor_storm",1,null]];
  const support=[{src:"heal",heal:65,guild:"b"},{src:"sanctuary",heal:50}];
  const frame={t:"native",seq:1,life:1,casts:skills,support};
  arena.control(id,frame);
  arena.control(id,frame);
  const events=arena.tick().events;
  assert.deepEqual(events.filter(e=>e.kind==="cast").map(e=>e.cast),[skills[0]]);
  const buffs=events.filter(e=>e.kind==="support");
  assert.equal(buffs.length,1);
  assert.equal(buffs[0].guild,"a");
  assert.deepEqual(buffs[0].effect,{src:"heal",heal:65});
});
