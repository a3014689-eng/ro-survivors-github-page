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
    name:"run speeds",
    pattern:/const ([\w$]+)=\[1,2,3\];(\s*const stageEnemyDefinitions)/g,
    replace:(_,name,rest)=>`const ${name}=${JSON.stringify(FORK_CHEATS.runSpeeds)};${rest}`,
  },
  {
    name:"auto picks",
    pattern:/([\w$]+)\(this,"(autoPick|autoPicks|autoChest|autoDeity)",!1\)/g,
    replace:(match,fn,key)=>FORK_CHEATS.autoPicks?`${fn}(this,"${key}",!0)`:match,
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
