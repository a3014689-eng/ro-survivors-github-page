// Fork-only tweaks applied to the staged copy of the game at deploy time.
// The repository's game files stay untouched, so syncing from upstream does
// not conflict with these changes. Each tweak is skipped (with a warning) if
// a new upstream build no longer contains the code it looks for.
import {readdirSync,readFileSync,writeFileSync} from "node:fs";
import {join} from "node:path";

export const FORK_CHEATS={
  // Total stat points a character has, whatever its Base level (enough for every stat at 99).
  statPoints:99999,
  // Talent (skill) points for the character's current job, whatever its Job level.
  talentPoints:500,
  // Extra run speeds offered next to x1/x2/x3 in the stage difficulty dialog.
  runSpeeds:[1,2,3,4,5],
  // Level-up cards, chests and Deity are picked automatically from the start of every run.
  autoPicks:true,
  // 2nd jobs may put points in all three specialization branches instead of only the chosen one.
  allSpecializations:true,
  // Both upgrade paths of a skill can be learned (normally picking one locks the other).
  allSkillPaths:false,
  // Every character can enter the Endless Tower, including jobs without a 2nd job (gunslinger, ninja).
  towerForAll:true,
  // Endless Tower speed button: these speeds, on every floor (normally x2/x4 and only on floors already cleared).
  towerSpeeds:[1,2,3,4,5],
  // Per-character stat overrides: a character saved with forkStats:{maxHp:9999,matk:9999} gets exactly those final values.
  statOverrides:true,
};

const TWEAKS=[
  {
    name:"stat points",
    // function X(level){let p=START;for(let i=1;i<level;i++)p+=Math.floor(i/5)+3;return p}
    pattern:/function ([\w$]+)\(([\w$])\)\{let ([\w$])=[\w$.]+;for\(let ([\w$])=1;\4<\2;\4\+\+\)\3\+=Math\.floor\(\4\/5\)\+3;return \3\}/g,
    replace:(_,name,arg)=>`function ${name}(${arg}){return ${FORK_CHEATS.statPoints}}`,
  },
  {
    name:"talent points",
    // function X(job,jobLevel,branch=job){return branch===job?jobLevel:...
    pattern:/function ([\w$]+)\(([\w$]),([\w$]),([\w$])=\2\)\{return \4===\2\?\3:/g,
    replace:(_,name,job,level,branch)=>`function ${name}(${job},${level},${branch}=${job}){return ${branch}===${job}?${FORK_CHEATS.talentPoints}:`,
  },
  {
    name:"inherited talent points",
    // ...?TALENT_POINTS:lineage(job).includes(branch)?TABLE[jobInfo(branch).rank??1]:0  (1st-job points after promotion)
    pattern:/(\?\d+:([\w$]+)\(([\w$])\)\.includes\(([\w$])\)\?)[\w$]+\[[\w$]+\(\4\)\.rank\?\?1\]/g,
    replace:(_,head)=>`${head}${FORK_CHEATS.talentPoints}`,
  },
  {
    name:"run speeds",
    pattern:/const ([\w$]+)=\[1,2,3\];(\s*const stageEnemyDefinitions)/g,
    replace:(_,name,rest)=>`const ${name}=${JSON.stringify(FORK_CHEATS.runSpeeds)};${rest}`,
  },
  {
    name:"auto picks",
    pattern:/([\w$]+)\(this,"(autoPick|autoPicks|autoChest|autoDeity)",!1\)/g,
    replace:(match,fn,key)=>FORK_CHEATS.autoPicks?`${fn}(this,"${key}",!0)`:match,
  },
  {
    name:"all specializations",
    // function chosenSpecializations(character){ ... } -> every branch counts as chosen once the job can specialize.
    pattern:/function chosenSpecializations\((\w+)\)\s*\{/g,
    replace:(match,arg)=>FORK_CHEATS.allSpecializations?`${match}if(specializationLimit(${arg})>0)return[0,1,2];`:match,
  },
  {
    name:"all specializations (talent selection)",
    // Mv: return chosen.length === 2 ? chosen : chosen[0] ...  -> keep the whole list when 2 or more branches are chosen.
    pattern:/return chosen\.length === 2 \? chosen :/g,
    replace:match=>FORK_CHEATS.allSpecializations?"return chosen.length >= 2 ? chosen :":match,
  },
  {
    name:"all skill paths",
    // function canTakePath(talent,talents){return closedPath(talent,talents)===null}
    pattern:/function ([\w$]+)\(([\w$]),([\w$])\)\{return ([\w$]+)\(\2,\3\)===null\}/g,
    replace:(match,name,a,b)=>FORK_CHEATS.allSkillPaths?`function ${name}(${a},${b}){return!0}`:match,
  },
  {
    name:"tower for all jobs",
    // function canEnterTower(character){return!!character.promotion}  (placed right before the tower % formatter)
    pattern:/function ([\w$]+)\(([\w$])\)\{return!!\2\.promotion\}(const [\w$]+=[\w$]+=>`\$\{Math\.round)/g,
    replace:(match,name,a,rest)=>FORK_CHEATS.towerForAll?`function ${name}(${a}){return!0}${rest}`:match,
  },
  {
    name:"tower speeds",
    pattern:/=\[1,2,4\],([\w$]+)="ro-survivors:tower-speed"/g,
    replace:(_,key)=>`=${JSON.stringify(FORK_CHEATS.towerSpeeds)},${key}="ro-survivors:tower-speed"`,
  },
  {
    name:"tower speed on every floor",
    // limit=best>0&&run.wave.n<=best?best:0  -> no floor limit
    pattern:/([\w$]+)=([\w$])>0&&([\w$])\.wave\.n<=\2\?\2:0/g,
    replace:match=>FORK_CHEATS.towerSpeeds?match.replace(/=.*/,"=1e9"):match,
  },
  {
    name:"stat overrides (source)",
    // loadout builder: return{applyStats:v=>o.forEach(x=>x(v)),...  -> also tag the stats with the character's forkStats
    pattern:/return\{applyStats:([\w$])=>([\w$])\.forEach\(([\w$])=>\3\(\1\)\),/g,
    replace:(match,v,list,x)=>FORK_CHEATS.statOverrides
      ?`return{applyStats:${v}=>(${list}.forEach(${x}=>${x}(${v})),a.forkStats&&Object.defineProperty(${v},"__fs",{value:a.forkStats,configurable:!0})),`:match,
  },
  {
    name:"stat overrides (final)",
    // ...,finish(stats),stats.maxHp=Math.max(30,Math.round(stats.maxHp))  -> then apply the overrides
    pattern:/([\w$]+)\(([\w$])\),\2\.maxHp=Math\.max\(30,Math\.round\(\2\.maxHp\)\)/g,
    replace:(match,fn,t)=>FORK_CHEATS.statOverrides?`${match},${t}.__fs&&Object.assign(${t},${t}.__fs)`:match,
  },
];

export function applyForkCheats(gameRoot){
  const build=join(gameRoot,"build");
  const counts=Object.fromEntries(TWEAKS.map(tweak=>[tweak.name,0]));
  let files;
  try{files=readdirSync(build).filter(file=>file.endsWith(".js"));}
  catch{console.warn("Fork cheats: no build folder, skipped.");return counts;}
  for(const file of files){
    const path=join(build,file);
    let text=readFileSync(path,"utf8");
    let changed=false;
    for(const tweak of TWEAKS){
      text=text.replace(tweak.pattern,(...match)=>{counts[tweak.name]++;changed=true;return tweak.replace(...match);});
    }
    if(changed)writeFileSync(path,text);
  }
  for(const [name,count] of Object.entries(counts)){
    if(count)console.log(`Fork cheats: ${name} applied (${count}).`);
    else console.warn(`Fork cheats: ${name} not found in this build, skipped.`);
  }
  return counts;
}
