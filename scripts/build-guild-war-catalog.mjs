// Produce data only. The battle service must not execute the browser bundle.
import {writeFile, readFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
const root = new URL("../ro-survivors-frontend-2026-12-02/", import.meta.url);
const target = new URL("standalone-guild-war-catalog.js",root);
globalThis.document={createElement:()=>({relList:{supports:()=>true},getContext:()=>({})}),addEventListener(){},querySelectorAll:()=>[]};
globalThis.window={addEventListener(){},matchMedia:()=>({matches:false,addEventListener(){}})};
globalThis.localStorage={getItem(){},setItem(){}};
globalThis.location=new URL("http://localhost/");
const {c5:stages, cH:tile, bG:cards, bw:monsters, J:first,c:second, g:skills, d:talents, f2:pool, eI:slots,
  bg:items, bS:costumes, bM:cartJobs, bV:itemJobs, bf:twoHanded, eM:basic, ct:starter, cy:caps, talentRowRequirement} =
  await import(new URL("build/soul_linker-JI7_ZzFw.js",root));

const jobs={}, actions={}, sockets={}, mobs={}, nodes={};
const neutral = data => new Proxy(data,{get:(o,k)=>Object.hasOwn(o,k)?o[k]:0});
// Stable variant numbers go over the wire. Only issue representative weapons,
// never their inventory bonuses. Use native job inheritance and exceptions.
const weapons=[
  [1101,"長劍"],[1701,"弩弓"],[1601,"法杖"],[1201,"短劍"],[1501,"戰鎚"],
  [1301,"戰斧"],[1803,"拳套"],[13101,"手槍"],[13301,"風魔手裏劍"],
  [1402,"長槍"],[1117,"雙手劍"],[1452,"雙手長槍"],[1351,"雙手斧"],
  [1252,"拳刃"],[1550,"魔法書"],[1901,"樂器"],[1950,"長鞭"],
  [1110,"單手劍",["rogue"]],
].map(([id,name,issuedTo])=>{
  const item=items[id], attack=basic(item.wtype);
  if(!skills[attack]||attack==="atk_fist")throw Error("Unknown attack for "+id);
  const jobs=itemJobs(item).filter(job=>!issuedTo||issuedTo.includes(job));
  return {id,name,attack,jobs,gender:item.gender,twoHanded:twoHanded(item)||undefined};
});
// Only renderable IDs cross the wire. A costume cannot change the issued
// weapon's type. Some head sprites are cosmetics with no combat item at all.
const {equipment,carts}=JSON.parse(await readFile(new URL("assets/manifest.json",root),"utf8"));
const skins=slot=>Object.values(costumes).filter(item=>item.slot===slot);
const visuals={
  headgear:Object.keys(equipment.headgear).map(Number),
  weapon:weapons.map(({id})=>skins("weapon").filter(item=>item.wtype===items[id].wtype).map(item=>item.id)),
  shield:skins("shield").map(item=>item.id),
  cartJobs:[...cartJobs],cartCount:carts.length,
};

const preferred={assassin:1252,monk:1803,taekwon:1803,star_gladiator:1803,sage:1550,priest:1601};
for(const t of Object.values(talents)){
  if(t.advanced)continue;
  // Server HP is authoritative. All other effects run in the native loadout.
  const hp=[];
  for(let rank=1;rank<=t.maxRank;rank++){
    const stats=neutral({ext:neutral({})});
    t.stat?.(stats,rank);
    if(stats.maxHp||stats.maxHpPct)hp.push([stats.maxHp,stats.maxHpPct]);
  }
  if(hp.length&&(hp.length!==t.maxRank||t.weapons||t.needsShield))throw Error("Review HP talent "+t.id);
  nodes[t.id]={job:t.job,branch:t.branch,row:t.row,max:t.maxRank,
    points:talentRowRequirement(t.job,t.branch,t.row),req:t.req,req2:t.req2,path:t.path,hp:hp.length?hp:undefined};
}
const poolIds=new Set(stages.prt_castle.waves.flatMap(wave=>wave.pool));
poolIds.add("skel_soldier");
for (const id of poolIds) {
  const {hp,damage,speed,radius}=monsters[id];
  mobs[id]={hp,damage,speed,radius};
}
if(tile!==64)throw Error("Update the throne-room walk grid for the new tile size.");
for(const job of [...first,...second]) {
  // Use a uniform pool per class, independent of save progression/talents.
  const learned=Object.values(talents).filter(t=>t.job===job.id&&t.learn).map(t=>t.learn);
  const ids=pool(job.id,learned).map(s=>s.id);
  if(!ids.includes(job.start)) throw Error(job.id);
  const weapon=preferred[job.id]??(starter[job.id]??starter[job.base]).find(id=>items[id].slot==="weapon");
  if(!weapons.some(w=>w.id===weapon&&w.jobs.includes(job.id)))throw Error("Missing weapon for "+job.id);
  jobs[job.id]={base:job.base,points:caps[job.rank??1],weapon,start:job.start,limit:slots(job.rank),skills:ids};
  for(const id of ids){
    const skill=skills[id], weapon=skill.create();
    let cd;
    try { cd=weapon.cooldown(); } catch { cd=weapon.cdBase; }
    actions[id]={type:skill.type,cd:Number(cd)||5,
      element:weapon.element||"neutral",magic:skill.tags?.includes("magic")||undefined,
      melee:skill.tags?.includes("melee")||undefined,shield:skill.needsShield,
      weapons:skill.weapons&&weapons.filter(w=>skill.weapons.includes(items[w.id].wtype)).map(w=>w.id)};
  }
}
// The two prize variants are temporary/expired versions of the same Baphomet
// card. Only its ordinary form belongs in the permanent, one-of-each pool.
for(const c of Object.values(cards)){
  if([94147,94148].includes(c.id))continue;
  const s=neutral({ext:neutral({})});
  for(const b of c.bonuses)b.apply(s,1);
  const {ext,...base}=s;
  const stats={...base,...ext};
  if(!Object.values(stats).every(Number.isFinite))throw Error(String(c.id));
  sockets[c.id]={slot:c.compound,mvp:monsters[c.monster]?.boss==="mvp"||undefined,stats};
}
function table(name,values){
  return "export const "+name+" = {\n"+Object.entries(values).map(([key,row])=>"  "+JSON.stringify(key)+": "+JSON.stringify(row)+",").join("\n")+"\n};\n";
}
const body="// Generated by scripts/build-guild-war-catalog.mjs from the game registries.\n"+
  table("WAR_VISUALS",visuals)+
  table("WAR_JOBS",jobs)+table("WAR_WEAPONS",weapons)+table("WAR_TALENTS",nodes)+
  table("WAR_ACTIONS",actions)+table("WAR_CARDS",sockets)+table("WAR_MONSTERS",mobs);
if(process.argv.includes("--check")){
  if(await readFile(target,"utf8")!==body)throw Error("Refresh "+ fileURLToPath(target));
} else await writeFile(target,body);
console.log(Object.keys(jobs).length,"jobs,",Object.keys(actions).length,"skills,",Object.keys(sockets).length,"card types");
