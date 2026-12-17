import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {createGuildWar,standings,newRound,creditCapture,allowedPoint} from "../server/guild-war.mjs";
import {warLoadout} from "../ro-survivors-frontend-2026-12-02/standalone-guild-war-loadout.js";
import {warNoticeText} from "../ro-survivors-frontend-2026-12-02/standalone-town-war-news.js";
import {warStanding} from "../ro-survivors-frontend-2026-12-02/standalone-guild-war-ranking.js";
import {freshBuild,warBuild,warStats,WAR_JOBS,WAR_CARDS,WAR_WEAPONS,gearOptions,warSlots,skillFits,equipWeapon,validWarTalents,HOUR,METAL_HP,WAR_PROTOCOL,CENTER} from "../ro-survivors-frontend-2026-12-02/standalone-guild-war-rules.js";

const hero={name:"守衛",look:{job:"swordsman",gender:"m",equip:{weapon:1252}},cards:[4147],level:99};
const user=(id,guild=id)=>({seat:id,guild,name:guild,emblem:1});
const build=()=>({...freshBuild("swordsman"),skills:["bash","magnum","sword_dance","shield_bash"]});
const team=(id,captures,kills=0,reached=0)=>({id,name:id,emblem:1,captures,kills,reached});

test("war loadout survives a fresh module and is isolated by membership and job",async()=>{
  const data=new Map(),storage=()=>({getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value)});
  const loadout=warLoadout("one","swordsman",storage);
  const kit={...build(),cards:[4147,4146]};
  kit.gear.weapon=9;
  kit.talents={"swordsman.0.tempered":2};
  loadout.save(kit,0);
  const {warLoadout:afterReload}=await import("../ro-survivors-frontend-2026-12-02/standalone-guild-war-loadout.js?fresh");
  assert.deepEqual(afterReload("one","swordsman",storage).read(),{start:0,build:kit});
  assert.equal(afterReload("two","swordsman",storage).read(),null);
  assert.equal(afterReload("one","mage",storage).read(),null);
  const draft={...kit,skills:kit.skills.slice(0,2)};
  loadout.save(draft);
  assert.deepEqual(loadout.read(),{start:null,build:draft});
  assert.equal(warBuild("swordsman",draft),null,"partial drafts must never authorize entry");
  const key=[...data.keys()][0];
  for(const bad of [{...kit,cards:[4147,4147]},{...kit,skills:["unknown"]},{...kit,level:20},{...kit,gear:{}}]){
    data.set(key,JSON.stringify({build:bad,start:0}));
    assert.equal(loadout.read(),null);
  }
  data.set(key,"{invalid");
  assert.equal(loadout.read(),null);
});

test("unavailable browser storage falls back to a copy in the current tab",()=>{
  const memory=()=>warLoadout("offline","swordsman",()=>{throw Error("storage blocked");});
  assert.equal(memory().read(),null);
  const kit=build();
  memory().save(kit,123);
  kit.skills.length=0;
  assert.deepEqual(memory().read(),{start:123,build:build()});
});

test("castle sprites carry the same visible layers for self and peers without importing personal gear",()=>{
  const arena=createGuildWar({now:()=>1000});
  const job="hunter";
  const kit=freshBuild(job);
  kit.gear.weapon=1;
  kit.skills=WAR_JOBS[job].skills.slice(0,5);
  const look={job:"archer",promotion:job,gender:"m",hair:5,hairColor:7,cloth:2,advancedOutfit:true,
    peco:true,pet:"poring",equip:{headTop:5528,headMid:2201,headLow:2262,weapon:1718,shield:2102,
      offhand:1201,cart:2,falcon:true,armor:2303,cards:[4147]}};
  const visitor={name:"測試獵人",look,inventory:[{itemId:2303,refine:10}],talents:{},stats:{dex:99}};
  const joined=arena.join(user("seat"),visitor,kit,0);
  const expected={job,gender:"m",hair:5,hairColor:7,cloth:2,advancedOutfit:true,
    equip:{headTop:5528,headMid:2201,headLow:2262,weapon:1718,falcon:true}};
  assert.deepEqual(joined.profile.look,expected);
  assert.deepEqual(arena.roster()[0].look,expected);
  assert.equal(joined.spawn[3],warStats(job,kit).mhp);
  assert.deepEqual(kit.cards,[]);

  // Re-entering during the same hour can change a costume, not a locked build.
  arena.leave(joined.id);
  const changed=arena.join(user("seat"),{...visitor,look:{...look,equip:{headTop:99999,weapon:1104,shield:99999}}},kit,0);
  assert.equal(changed.id,joined.id);
  assert.equal(changed.spawn[3],joined.spawn[3]);
  assert.deepEqual(changed.profile.look.equip,{weapon:1701});
  assert.deepEqual(arena.roster()[0].look,changed.profile.look);
  assert.equal(arena.join(user("seat"),visitor,{...kit,gear:{...kit.gear,armor:2}},0).error,"locked");
  assert.equal(arena.join(user("seat"),visitor,{...kit,gear:{...kit.gear,weapon:0}},0).error,"build");
});

test("riding and carts are display-only and restricted to their jobs",()=>{
  const arena=createGuildWar({now:()=>1000});
  for (const job of ["knight","crusader","merchant","blacksmith","alchemist","mage"]){
    const kit={...freshBuild(job),skills:WAR_JOBS[job].skills.slice(0,WAR_JOBS[job].limit)};
    const {profile,spawn}=arena.join(user(job),{name:"測試",look:{job,gender:"f",peco:true,equip:{cart:0,falcon:true}}},kit,0);
    assert.equal(!!profile.look.peco,["knight","crusader"].includes(job));
    assert.equal(profile.look.equip.cart,["merchant","blacksmith","alchemist"].includes(job)?0:undefined);
    assert.equal(profile.look.equip.falcon,undefined);
    assert.equal(spawn[3],warStats(job,kit).mhp);
  }
});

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
  assert.equal(validate({gear:{...build().gear,weapon:2}}),null);
  assert.equal(warStats("swordsman",validate({cards:[4146]})).mayaCounter,.1);
});

test("every offered weapon and armor set fits its job and the advertised card slots",()=>{
  for(const [job,def] of Object.entries(WAR_JOBS))for(const gender of ["m","f"]){
    for(const weapon of gearOptions(job,"weapon",gender)){
      const kit=freshBuild(job);
      equipWeapon(kit,weapon);
      kit.skills=def.skills.filter(id=>skillFits(id,weapon)).slice(0,def.limit);
      const slots=warSlots(weapon);
      assert.equal("shield" in kit.gear,!WAR_WEAPONS[weapon].twoHanded);
      assert.ok(WAR_WEAPONS[weapon].jobs.includes(job));
      for(const [key,[,count]] of Object.entries(slots)){
        kit.cards.push(...Object.keys(WAR_CARDS).filter(id=>WAR_CARDS[id].slot===key).slice(0,count).map(Number));
        if(key!=="weapon")for(const index of gearOptions(job,key,gender))
          assert.ok(warBuild(job,{...kit,gear:{...kit.gear,[key]:index}},gender),job+" "+key);
      }
      assert.equal(kit.cards.length,slots.shield?9:8);
      assert.deepEqual(warBuild(job,kit,gender)?.gear,kit.gear,job);
    }
  }
  const thief=freshBuild("thief");
  thief.cards=[4146,4147];
  equipWeapon(thief,1);
  assert.deepEqual(thief.cards,[4147]);
  equipWeapon(thief,3);
  assert.equal(thief.gear.shield,0);
  const bard={...freshBuild("bard"),skills:WAR_JOBS.bard.skills.slice(0,5)};
  equipWeapon(bard,15);
  assert.equal(warBuild("bard",bard,"f"),null);
  assert.ok(warBuild("bard",bard,"m"));
  const sword=build();
  equipWeapon(sword,10);
  assert.equal(warBuild("swordsman",sword),null,"shield bash needs a shield");
});

test("a promoted hunter uses a bow, has no shield slot and cannot send cross-job attacks or gear",()=>{
  const profile={name:"獵人",look:{job:"archer",promotion:"hunter",gender:"m"}};
  const kit={...freshBuild("hunter"),skills:WAR_JOBS.hunter.skills.slice(0,5)};
  const arena=createGuildWar({now:()=>1234});
  const join=patch=>arena.join(user("archer"),profile,{...kit,...patch},0);
  assert.equal(kit.gear.weapon,1);
  for(const change of [{weapon:0,shield:0},{weapon:2,shield:1},{shield:0},{armor:0},{headgear:0},{shoes:0}])
    assert.equal(join({gear:{...kit.gear,...change}}).error,"build");
  assert.equal(join({cards:[4146]}).error,"build");
  const {id}=join({});
  assert.deepEqual(arena.roster()[0].look.equip,{weapon:1701});
  arena.control(id,{t:"native",life:1,seq:1,casts:[["atk_bow",1,null],["atk_sword",1,null]]});
  assert.deepEqual(arena.tick().events.filter(e=>e.kind==="cast").map(e=>e.cast[0]),["atk_bow"]);
});

test("native tree constraints, locked talents and HP survive a rejoin",()=>{
  const profile={name:"獵人",look:{job:"hunter",gender:"m"}};
  const talents={"archer.0.owls_eye":5,"hunter.0.hawk_eye":4,"hunter.0.blitz":1,"hunter.0.blitz_cd":1};
  const kit={...freshBuild("hunter"),skills:WAR_JOBS.hunter.skills.slice(0,5),talents,spec:0};
  const check=patch=>warBuild("hunter",{...kit,...patch});
  assert.ok(check({}));
  for(const spec of [1,null,-1,3,"0"])assert.equal(check({spec}),null);
  for(const patch of [{"hunter.0.blitz":0},{"hunter.0.blitz":2},{"hunter.0.blitz_dmg":1},
    {"hunter.0.hawk_eye":3},{"hunter.0.hawk_eye":1.1},{"hunter.0.detecting":1},
    {"mage.0.inner_heat":1},{"archer.0.ds_cd":1},{"archer.0.kiting":-1},{constructor:1}])
    assert.equal(check({talents:{...talents,...patch}}),null,JSON.stringify(patch));
  const excess={"archer.0.owls_eye":5,"archer.0.ds_dmg":5,"archer.0.bow_mastery":3,"archer.0.kiting":5,
    "archer.0.ds_cd":3,"archer.1.haste":5,"archer.1.arcane_dmg":5,"archer.1.pulse_area":3,
    "archer.1.live_flame":5,"archer.2.shower_dmg":5,"archer.2.rain_dmg":5,"archer.2.repel_dmg":1};
  assert.ok(validWarTalents("hunter",{...talents,...excess},0));
  assert.equal(validWarTalents("hunter",{...excess,"archer.2.repel_dmg":2},0),false);
  const arena=createGuildWar({now:()=>1234});
  const join=loadout=>arena.join(user("a"),profile,loadout,0);
  const {id}=join(kit);
  assert.ok(id);
  assert.equal(join({...kit,talents:Object.fromEntries(Object.entries(talents).reverse())}).id,id);
  assert.equal(join({...kit,talents:{}}).error,"locked");
  assert.equal(join({...kit,talents:{"hunter.0.blitz_cd":1}}).error,"build");
  const tank={...build(),talents:{"swordsman.2.hard_skin":5}};
  assert.equal(warStats("swordsman",tank).mhp,Math.round(warStats("swordsman",build()).mhp*1.15));
});

test("a journal from the previous protocol replaces incompatible gear without unlocking skills",t=>{
  const dir=mkdtempSync(join(tmpdir(),"ro-war-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const opts={now:()=>1000,file:join(dir,"war.json")};
  let arena=createGuildWar(opts);
  const {id}=arena.join(user("a"),hero,build(),0);
  arena.save();
  const journal=JSON.parse(readFileSync(opts.file,"utf8"));
  const saved=journal.seats[0][1];
  delete saved.build.talents;
  delete saved.build.spec;
  saved.build.gear.weapon=1;
  writeFileSync(opts.file,JSON.stringify(journal));
  arena=createGuildWar(opts);
  assert.equal(arena.join(user("a"),hero,build(),0).id,id);
  assert.equal(arena.join(user("a"),hero,{...build(),skills:[...build().skills].reverse()},0).error,"locked");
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
    {kind:"capture",start:0,sequence:1,guild:"挑戰者",emblem:1,openingOwner:false,score:1,captures:1,kills:0},
    {kind:"result",start:0,sequence:1,guild:"城主",emblem:1,openingOwner:true,score:1,captures:1,kills:0},
  ]);
  assert.match(warNoticeText(posted[0]).title,/挑戰者 攻佔/);
  assert.deepEqual(warNoticeText(posted[1]),{title:"👑 城主 佔領普隆德拉",detail:"攻佔 1 次 · 擊殺 0 人"});
  assert.equal(warNoticeText(posted[0]).detail,warNoticeText(posted[1]).detail);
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

test("ranking never adds another capture and uses owner, kills, then earliest capture for ties",()=>{
  const a=team("a",3,0,7),b=team("b",3,10,5),c=team("c",3,9,4);
  assert.deepEqual(standings([b,c,a],"a").map(x=>x.id),["a","b","c"]);
  assert.equal(standings([b,c,a],"a")[0].captures,3);
  assert.equal(a.captures,3);
  assert.equal(standings([b,c,a],"other")[0].id,"b");
  c.kills=10;
  assert.equal(standings([b,c,a],"other")[0].id,"c");
  assert.equal(standings([b,c,team("d",4,0,8)],"a")[0].id,"d");
  const r=newRound(HOUR+500,a);
  assert.equal(r.holder,"a");
  assert.equal(r.rows[0].captures,1);
  assert.equal(r.sequence,0);
  assert.equal(creditCapture(r,r.rows[0]),false);
  r.rows.push(team("b",0));
  assert.equal(creditCapture(r,r.rows[1]),true);
  assert.equal(creditCapture(r,r.rows[1]),false);
  assert.equal(creditCapture(r,r.rows[0]),true);
  assert.equal(creditCapture(r,r.rows[1]),true);
  assert.deepEqual(r.rows.map(x=>[x.captures,x.reached]),[[2,2],[2,3]]);
  assert.equal(standings(r.rows,"a")[0].id,"a");
});

test("opening credit, eleven alternating breaks and the hourly result all use one count",()=>{
  let at=0;
  const arena=createGuildWar({now:()=>at,owner:team("home",0)});
  const notices=[];
  arena.subscribe(notice=>notices.push(notice));
  const defenders=arena.join(user("home"),hero,build(),0);
  const visitors=arena.join(user("away"),hero,build(),0);
  const counts=rows=>Object.fromEntries(rows.map(row=>[row.id,row.captures]));
  assert.deepEqual(counts(arena.status().rows),{home:1,away:0});
  assert.equal(arena.status().epoch,0);
  assert.equal(arena.status().metal,METAL_HP);
  assert.deepEqual(notices,[]);
  let seq=0;
  for(let epoch=0;epoch<11;epoch++){
    const {id}=epoch%2===0?visitors:defenders;
    for(let hit=0;hit<6;hit++){
      at+=2000;
      arena.control(id,{t:"native",seq:++seq,life:1,hits:[[0,3000,epoch]]});
    }
    const captures=1+Math.ceil(epoch/2);
    const event=arena.tick().events.find(e=>e.kind==="capture");
    assert.equal(event.captures,captures);
    assert.equal(notices[epoch].captures,captures);
    assert.equal(notices[epoch].openingOwner,epoch%2===1);
    assert.equal(warNoticeText(notices[epoch]).detail,"攻佔 "+captures+" 次 · 擊殺 0 人");
  }
  assert.equal(arena.status().holder,"away");
  assert.deepEqual(counts(arena.rank()),{home:6,away:6});
  at=HOUR;
  const next=arena.status();
  assert.equal(next.previous.winner.id,"home");
  assert.deepEqual(counts(next.previous.rows),{home:6,away:6});
  assert.deepEqual(counts(next.rows),{home:1});
  assert.equal(next.epoch,0);
  assert.equal(notices.length,12);
  assert.equal(notices.at(-1).kind,"result");
  assert.equal(notices.at(-1).captures,6);
  assert.equal(warNoticeText(notices.at(-1)).detail,"攻佔 6 次 · 擊殺 0 人");
});

test("a legacy journal credits the original guild once, including when the prior winner changed",t=>{
  const dir=mkdtempSync(join(tmpdir(),"war-counts-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,"war.json");
  let at=HOUR+1;
  const owner={id:"home",name:"home",emblem:1};
  const previous={start:0,end:HOUR,winner:owner,rows:[
    {...team("home",3,1,5),score:3,bonus:0},
    {...team("prior",1,4,2),score:2,bonus:1},
  ]};
  const round={start:HOUR,end:2*HOUR,owner,holder:"away",hp:12345,sequence:11,
    rows:[team("home",5,7,10),team("away",6,2,11)],previous};
  writeFileSync(file,JSON.stringify({v:1,round,seats:[],serial:0}));
  const opts={file,now:()=>at};
  for(let i=0;i<3;i++){
    const arena=createGuildWar(opts);
    const status=arena.status();
    assert.deepEqual(status.rows.map(r=>[r.id,r.captures,r.openingOwner]),[["home",6,true],["away",6,false]]);
    assert.deepEqual(status.previous.rows.map(r=>[r.id,r.captures,r.openingOwner]),[["home",3,false],["prior",2,true]]);
    assert.equal(status.holder,"away");
    assert.equal(status.metal,12345);
    assert.equal(status.epoch,11);
    assert.deepEqual(arena.tick().events,[]);
    arena.save();
    assert.equal(JSON.parse(readFileSync(file,"utf8")).v,2);
  }
  at=2*HOUR;
  const next=createGuildWar(opts).status();
  assert.equal(next.owner.id,"home");
  assert.deepEqual(next.previous.rows.map(r=>[r.captures,r.kills]),[[6,7],[6,2]]);
  assert.equal(next.rows[0].captures,1);
});

test("old and updated services give identical rankings and notices during rollout",()=>{
  const raw={kind:"result",guild:"守城旅團",emblem:5,start:0,sequence:11,captures:5,score:6,kills:7};
  const current={...raw,captures:6,openingOwner:true};
  assert.deepEqual(warStanding({...raw,bonus:1}),warStanding(current));
  assert.deepEqual(warNoticeText(raw),warNoticeText(current));
  assert.equal(warNoticeText(raw).detail,"攻佔 6 次 · 擊殺 7 人");
  assert.equal(warStanding({captures:2,openingOwner:true}).captures,2);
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
  assert.equal(arena.rank()[0].openingOwner,false);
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
  assert.deepEqual(next.rows.map(r=>[r.openingOwner,r.captures,r.kills]),[[true,1,0]]);
  assert.equal(arena.roster().length,0);
  at+=HOUR;
  assert.equal(createGuildWar(options).status().previous.winner.id,"a");
});

test("combat is server timed, enemy players take 10%, no ally damage, no kills for monsters",()=>{
  let at=0;
  const arena=createGuildWar({now:()=>at,random:()=>.25});
  const b=build(); b.gear.shield=1;b.gear.armor=0;b.gear.shoes=1;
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

for(const mode of ["online","rejoin during countdown","rejoin after countdown","Osiris card"]){
  test("revive at the exact death position: "+mode,()=>{
    let at=0;
    const arena=createGuildWar({now:()=>at,random:()=>0});
    const kit=build(),instant=mode==="Osiris card";
    if(instant)kit.cards.push(4144);
    const attacker=arena.join(user("a"),hero,build(),0);
    const join=()=>arena.join(user("b"),hero,kit,0);
    const {id,spawn}=join();
    const position=[spawn[1]+7.25,spawn[2]-4.5];
    const row=()=>arena.tick().entities.find(e=>e[0]===id);
    const move=(seq,x,y)=>arena.control(id,{t:"native",life:1,seq,x,y});
    move(1,...position);
    assert.deepEqual(row().slice(1,3),position);
    at=2300;
    for(let seq=1;seq<=5;seq++){
      arena.control(attacker.id,{t:"native",life:1,seq,hits:[[id,3000,1]]});
      at+=900;
      const target=row();
      if(!target[3]||target[6]!==1)break;
      at+=1100;
    }
    const checkAlive=target=>{
      assert.deepEqual(target.slice(1,4),[...position,spawn[3]]);
      assert.equal(target[5],0);
      assert.equal(target[6],2);
    };
    if(instant){
      checkAlive(row());
      assert.equal(arena.rank().find(r=>r.id==="a").kills,0);
      return;
    }
    const due=at+7000;
    assert.equal(row()[5],due);
    move(2,spawn[1],spawn[2]);
    if(mode!=="online"){
      arena.leave(id);
      at+=5001;
      assert.equal(row(),undefined);
      if(mode==="rejoin after countdown"){
        at=due+100;
        checkAlive(join().spawn);
        return;
      }
      assert.equal(join().spawn[5],due);
    }
    at=due-1;
    assert.deepEqual(row().slice(1,4),[...position,0]);
    at=due;
    checkAlive(row());
    move(3,spawn[1],spawn[2]);
    checkAlive(row());
  });
}

test("one player gets the confirmed monster kill even in a full event frame",()=>{
  let now=1;
  const arena=createGuildWar({now:()=>now,random:()=>0});
  const a=arena.join(user("a"),hero,build(),0);
  const b=arena.join(user("b"),hero,build(),0);
  const send=(p,seq,data={})=>arena.control(p.id,{t:"native",seq,life:1,...data});
  send(a,1);send(b,1);
  const monster=arena.tick().entities.find(row=>row[0]<0)[0];
  const hits=[[monster,3000,0]];
  send(a,2,{hits});
  assert.equal(arena.tick().events.some(e=>e.kind==="slain"),false);
  now+=1000;
  for(let i=0;i<32;i++)send(a,i+3,{casts:Array(8).fill(["bash",1,null])});
  send(b,2,{hits});send(b,2,{hits});send(a,35,{hits});
  const frame=arena.tick();
  assert.deepEqual(frame.events.filter(e=>e.kind==="slain"),[{kind:"slain",by:b.id,id:monster}]);
  assert.ok(!arena.roster().some(row=>row.id===monster));
  assert.ok(arena.rank().every(row=>!row.kills&&!row.captures));
  assert.ok(!arena.tick().events.length);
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
  assert.equal(done.rows[0].openingOwner,true);
  assert.equal(done.rows[0].captures,1);
  const next=await (await fetch(url+"/guild-war")).json();
  assert.equal(next.start,HOUR);
  assert.equal(next.previous.winner.id,"castle");
  assert.equal(next.rows[0].captures,1);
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
