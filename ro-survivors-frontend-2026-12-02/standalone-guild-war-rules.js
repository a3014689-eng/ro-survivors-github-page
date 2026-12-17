import {WAR_JOBS,WAR_CARDS,WAR_ACTIONS,WAR_MONSTERS} from "./standalone-guild-war-catalog.js";
export {WAR_JOBS,WAR_CARDS,WAR_ACTIONS,WAR_MONSTERS};

export const HOUR = 3600000;
// prt_throne uses two 32-unit walk cells per terrain tile. Keep the
// battlefield inside the palace, separate from the exterior story map.
export const WAR_STAGE = "prt_castle";
export const WAR_MAP = "prt_throne";
export const CELL = 32;
export const CENTER = Object.freeze({id:0,x:70*CELL,y:50*CELL});
export const HALL = Object.freeze({x0:50*CELL,x1:90*CELL-1,y0:15*CELL,y1:100*CELL-1});
export const WAR_WEAPONS = [1101,1701,1601];
export const WAR_PROTOCOL = 2;
export const targetNid = id => id<0 ? -2*id : id*2+1;
export const METAL_HP = 18000;
export const PVP_RATIO = 0.1;
export const RESPAWN = 7000;
export const SLOTS = {
  weapon:["武器",2],headgear:["頭飾",1],shield:["盾牌",1],armor:["鎧甲",1],
  garment:["披肩",1],shoes:["鞋子",1],accessory:["飾品",2],
};
// All variants have identical socket capacity. No inventory object is accepted.
export const STANDARD = {
  weapon:[
    ["制式長劍","攻擊 +35，劍系普攻",{power:35}],
    ["制式弩弓","弓系普攻，攻速 +10%",{basicAttackSpeed:.10}],
    ["制式法杖","魔法攻擊 +20%，杖系普攻",{magic:.20}],
  ],
  headgear:[["騎兵頭盔","生命 +80",{maxHp:80}],["戰術頭巾","急速 +6%",{haste:.06}]],
  shield:[["守衛圓盾","減傷 6%",{damageReduction:.06}],["斥候小盾","閃避 +6%",{flee:.06}]],
  armor:[["守城重甲","生命 +180，移速 −5%",{maxHp:180,speedMult:-.05}],["突擊輕甲","傷害 +7%",{damageMult:.07}]],
  garment:[["守衛披風","每秒恢復 4 HP",{regen:4}],["風行斗篷","移速 +8%",{speedMult:.08}]],
  shoes:[["鋼鐵戰靴","護甲 +5",{armor:5}],["追擊短靴","移速 +7%",{speedMult:.07}]],
  accessory:[["雙獅徽章","暴擊 +8%",{critChance:.08}],["星紋指環","範圍 +12%",{areaMult:.12}]],
};
export function freshBuild(job) {
  return {skills:[WAR_JOBS[job].start],gear:Object.fromEntries(Object.keys(SLOTS).map(k=>[k,0])),cards:[]};
}
export function warBuild(job, input) {
  if (!Object.hasOwn(WAR_JOBS,job) || !input || Object.keys(input).some(k=>!["skills","gear","cards"].includes(k))) return null;
  const {skills,gear,cards}=input, def=WAR_JOBS[job];
  if (!Array.isArray(skills) || skills.length!==def.limit || skills[0]!==def.start ||
      new Set(skills).size!==skills.length || skills.some(id=>!def.skills.includes(id))) return null;
  if (!gear || Array.isArray(gear) || Object.keys(gear).length!==Object.keys(SLOTS).length ||
      Object.keys(SLOTS).some(k=>!Object.hasOwn(gear,k)||!Number.isInteger(gear[k])||!STANDARD[k][gear[k]])) return null;
  if (!Array.isArray(cards)||cards.length>9||new Set(cards).size!==cards.length) return null;
  const counts={};
  for(const id of cards){
    if(!Number.isSafeInteger(id)||!Object.hasOwn(WAR_CARDS,id))return null;
    const key=WAR_CARDS[id].slot;
    counts[key]=(counts[key]??0)+1;
    if(counts[key]>SLOTS[key][1])return null;
  }
  return {skills:[...skills],gear:{...gear},cards:[...cards].sort((a,b)=>a-b)};
}
export function warStats(job,build) {
  const s={};
  const add = values=>{for (const [key,n] of Object.entries(values)) s[key]=(s[key]??0)+n;};
  for (const [slot,variant] of Object.entries(build.gear)) add(STANDARD[slot][variant][2]);
  for (const id of build.cards) add(WAR_CARDS[id].stats);
  if (s.rideword && ["acolyte","priest","monk"].includes(job)) add({int:1,armor:1});
  const mhp=Math.round((1000+(s.maxHp??0)+12*(s.vit??0))*(1+(s.maxHpPct??0)+(s.alarmHp??0)));
  return {...s,mhp,attack:100+(s.power??0)+2*(s.str??0)+2*(s.dex??0),
    speed:180*(1+(s.speedMult??0)+.01*(s.agi??0)),magic:1+(s.magic??0)+(s.timeholderMatk??0)+.02*(s.int??0),
    haste:1+(s.haste??0)+.01*(s.agi??0)};
}
