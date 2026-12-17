import assert from "node:assert/strict";
import {WAR_CARDS, SLOTS, freshBuild} from "../ro-survivors-frontend-2026-12-02/standalone-guild-war-rules.js";
const save=page=>page.evaluate(()=>[localStorage.getItem("ro-survivors.characters.v1"),localStorage.getItem("ro-survivors.account.v1")]);
// Deliberately interleave the equipment types. Both weapon cards come last.
const fullSet=[4004,4021,4123,4006,4002,4075,4010,4625,4291];

async function checkSockets(dialog,ids,capacity=9){
  const rows=await dialog.locator(".war-rack [data-equipment]").evaluateAll(nodes=>nodes.map(node=>({
    key:node.dataset.equipment,
    name:node.querySelector(".war-socket-gear b").textContent,
    cards:[...node.querySelectorAll("[data-equipped-card]")].map(c=>Number(c.dataset.equippedCard)),
    empty:node.querySelectorAll(".war-socket-empty").length,
  })));
  assert.equal(rows.reduce((total,row)=>total+row.cards.length+row.empty,0),capacity);
  assert.equal(rows.some(row=>row.key==="shield"),capacity===9);
  assert.deepEqual(rows.flatMap(row=>row.cards).sort(),[...ids].sort());
  for(const row of rows){
    assert.ok(row.name);
    assert.equal(row.cards.length+row.empty,SLOTS[row.key][1]);
    for(const id of row.cards)assert.equal(WAR_CARDS[id].slot,row.key);
  }
}

async function checkRanking(table, rows) {
  await table.waitFor();
  const rendered=await table.evaluate(node=>({
    columns:[...node.querySelectorAll("th")].map(cell=>cell.textContent),
    rows:[...node.tBodies[0].rows].map(tr=>[
      tr.cells[0].textContent.replace("👑","").trim(),
      !!tr.querySelector('.war-crown[aria-label="原城主"]'),
      tr.cells[1].textContent,tr.cells[2].textContent,
    ]),
  }));
  assert.deepEqual(rendered.columns,["公會","攻佔次數","擊殺"]);
  assert.deepEqual(rendered.rows,rows.map(r=>[r.name,r.openingOwner,String(r.captures),String(r.kills)]));
}

// Drive the real damage ledger through the same native input as a third player.
// Advance only the disposable arena clock between hits, never the browser's.
function attack(war, target, epoch, hits) {
  const {id} = war.arena.join(
    {seat:"attacker", guild:"other", name:"遠征騎士團", emblem:5},
    {name:"騎士", look:{job:"swordsman", gender:"m"}},
    {...freshBuild("swordsman"), skills:["magnum","sword_dance","shield_bash","endure"]},
    war.arena.start);
  assert.ok(id);
  for (let seq=1; seq<=hits; seq++) {
    war.advance(2000);
    war.arena.control(id, {t:"native", seq, life:1, hits:[[target,3000,epoch]]});
  }
  war.arena.leave(id);
}

async function verifyProgression(a,b){
  // Keep the shared room live. Isolate a single player's kills from incidental
  // attacks, and collect their drops only once the first elite has died.
  await Promise.all([a,b].map(page=>page.evaluate(()=>{
    const g=window.__warGame();
    g.god=true;
    g.updateRunWeapons=()=>{};
    g.updatePickups=()=>{};
  })));
  const baseline=await a.evaluate(()=>window.__warGame().kills);
  await b.evaluate(()=>{
    const g=window.__warGame();
    window.__warHits=setInterval(()=>{
      for(const e of g.enemies)if(e.warId<0&&!e.dead)g.guildWar.strike(e,3000);
    },180);
  });
  await b.waitForFunction(()=>{
    const drops=window.__warGame().pickups;
    return drops.some(p=>p.kind==="chest")&&drops.some(p=>p.kind==="meat")&&drops.some(p=>p.kind==="zeny"&&p.value>=30);
  },null,{timeout:30000});
  const drops=await b.evaluate(()=>{
    clearInterval(window.__warHits);
    const g=window.__warGame();
    return {kinds:g.pickups.map(p=>p.kind),kills:g.kills,hp:g.stats.maxHp,level:g.level};
  });
  assert.ok(drops.kills>0&&drops.kinds.some(k=>k.startsWith("gem_"))&&drops.kinds.includes("zeny"));
  assert.ok(drops.kinds.every(k=>/^(gem_(red|blue|yellow)|zeny|meat|magnet|chest)$/.test(k)));
  assert.equal(await a.evaluate(()=>window.__warGame().kills),baseline);
  console.log("Private, server-confirmed monster drops",drops.kills,[...new Set(drops.kinds)]);
  await b.evaluate(()=>{
    const g=window.__warGame();
    g.autoPick=false;
    // Make the first picker deterministic regardless of the drop locations.
    g.tryOpenChest=()=>{};
    delete g.updatePickups;
    g.vacuum(true);
  });
  const offer=async kind=>{
    await b.waitForFunction(k=>{
      const g=window.__warGame();
      return g.state==="levelup"&&!!g.hand?.[k]&&!document.querySelector("#picker").classList.contains("hidden");
    },kind,{timeout:20000});
    await b.waitForTimeout(1300);
    if(process.env.GUILD_SCREENSHOTS)await b.screenshot({path:process.env.GUILD_SCREENSHOTS+"/war-"+kind+".png"});
  };
  await offer("level");
  const picked=await b.evaluate(()=>{
    const g=window.__warGame(),id=g.hand.level[0].id;
    return {id,rank:g.skillLevel(id),level:g.level,hp:g.stats.maxHp,time:g.time};
  });
  assert.ok(picked.level>drops.level&&picked.hp>drops.hp);
  await b.keyboard.press("1");
  await b.waitForFunction(({id,rank,time})=>{
    const g=window.__warGame();
    return g.skillLevel(id)===rank+1&&g.time>time;
  },picked);
  await b.evaluate(()=>{
    const g=window.__warGame();
    delete g.tryOpenChest;
    if(g.hand?.level)document.querySelector("#pk-bar .pk-act").click();
    else g.autoPick=true;
  });
  await offer("chest");
  const paid=await b.evaluate(()=>{
    window.__originalWarHand=window.__warGame().hand;
    window.__warConnection.close();
    const g=window.__warGame();
    return [g.zeny,g.chestsOpened];
  });
  await b.waitForFunction(()=>window.__warGame()?.guildWar.waiting);
  await b.waitForFunction(()=>window.__warGame()?.guildWar.waiting===false,null,{timeout:15000});
  assert.ok(await b.evaluate(()=>window.__warGame().hand===window.__originalWarHand));
  assert.deepEqual(await b.evaluate(()=>[window.__warGame().zeny,window.__warGame().chestsOpened]),paid);
  console.log("Reconnect preserved the open, paid chest.");
  const item=await b.evaluate(()=>{
    const g=window.__warGame(),choice=g.hand.chest[0];
    if(!g.chestsOpened||!(g.openingCost>0))throw Error("Expected a paid chest");
    // Cross the deity threshold while another picker owns the UI.
    for(let i=0;i<20&&g.level<20;i++)g.gainExp(g.expNext);
    if(g.hand?.chest?.[0]!==choice)throw Error("XP replaced a chest picker");
    return {slot:choice.slot,item:choice.item};
  });
  await b.keyboard.press("1");
  await b.waitForFunction(({slot,item})=>{
    const g=window.__warGame();
    return g.runItems.slots.get(slot)?.item===item&&g.skillDeityPending&&!g.hand&&g.state==="levelup";
  },item);
  await b.waitForTimeout(1400);
  if(process.env.GUILD_SCREENSHOTS){
    await b.locator("#announce.show").waitFor({state:"hidden"});
    await b.screenshot({path:process.env.GUILD_SCREENSHOTS+"/war-deity.png",animations:"disabled"});
  }
  await b.keyboard.press("1");
  await b.waitForFunction(()=>!!window.__warGame().runItems.skillDeity());
  assert.ok(await b.evaluate(()=>{
    const g=window.__warGame();
    return g.level>=20&&g.runItems.skillDeity().vals.length>0&&!g.pendingLevelUps;
  }));
  await b.evaluate(()=>{
    const g=window.__warGame();
    for(let i=0;i<10&&g.level<30;i++)g.gainExp(g.expNext);
  });
  await b.waitForFunction(()=>{
    const g=window.__warGame();
    return g.runItems.skillDeity()?.vals.length===2&&!g.pendingLevelUps;
  });
  console.log("Expedition upgrade, paid treasure, simultaneous XP and skill deity passed.");

  const progress=()=>b.evaluate(()=>{
    const g=window.__warGame();
    return [g.level,g.exp,g.zeny,g.stats.maxHp,g.slots.map(id=>g.skillLevel(id)),[...g.runItems.slots]];
  });
  await b.evaluate(()=>{
    const g=window.__warGame();
    g.god=false;
    g.updatePickups=()=>{};
  });
  const beforeDeath=await progress();
  await a.evaluate(()=>{
    const g=window.__warGame();
    window.__warDuel=setInterval(()=>{
      const rival=g.enemies.find(e=>e.warId>0&&!e.dead);
      if(rival)g.guildWar.strike(rival,3000);
    },180);
  });
  await b.waitForFunction(()=>window.__warGame().player.dead,null,{timeout:30000});
  await a.evaluate(()=>clearInterval(window.__warDuel));
  await b.waitForFunction(()=>!window.__warGame().player.dead,null,{timeout:15000});
  assert.deepEqual(await progress(),beforeDeath);
  console.log("Respawn preserved skill ranks, deity, treasure and unspent currency.");
}

async function verifyHunter(page,screen){
  const current={id:"test-hunter",equipped:{},inventory:[],name:"獵鷹",job:"archer",promotion:"hunter",look:{gender:"m",hair:1,hairColor:0,cloth:0},spec:0,
    talents:{"archer.0.owls_eye":5,"archer.0.ds_dmg":5,"hunter.0.blitz":1,"hunter.0.hawk_eye":5,
      "hunter.0.blitz_cd":3,"hunter.0.plumage":5,"hunter.0.keen_eye":5,"hunter.0.blitz_count":2}};
  await page.evaluate(hero=>{window.__warFixture=hero;},current);
  await page.locator("#guild-war-open").click();
  const dialog=page.locator("#guild-war");
  const load=dialog.locator("[data-war-import]");
  await load.waitFor();
  assert.equal(await dialog.locator(".talent-trees .tree-col:visible").count(),3);
  await dialog.locator(".tree-col [data-spec='1']").click();
  await dialog.locator(".npc-window button.primary").click();
  await dialog.locator('[data-t="hunter.1.claymore"]').click();
  assert.equal(await dialog.locator('[data-t="hunter.1.claymore"] .rank').textContent(),"1/1");
  await load.click();
  await dialog.getByText(/已帶入 31 點/).waitFor();
  const rank=id=>dialog.locator('[data-t="'+id+'"] .rank').textContent();
  assert.equal(await rank("hunter.0.blitz"),"1/1");
  assert.equal(await rank("hunter.1.claymore"),"0/1");
  await dialog.locator("[data-war-spec-reset]").click();
  await dialog.locator(".npc-window button.primary").click();
  assert.equal(await rank("hunter.0.blitz"),"0/1");
  assert.equal(await dialog.locator("[data-spec]").count(),3);
  await load.click();
  await dialog.locator('[data-job="archer"]').click();
  assert.equal(await rank("archer.0.owls_eye"),"5/5");
  await dialog.locator('[data-job="hunter"]').click();
  await dialog.locator('[data-t="hunter.0.blitz_cd"]').click({button:"right"});
  assert.equal(await rank("hunter.0.blitz_cd"),"2/3");
  assert.deepEqual(await page.evaluate(()=>window.__warFixture),current);
  await load.click();
  assert.equal(await rank("hunter.0.blitz_cd"),"3/3");
  await page.mouse.move(10,10);
  await screen(page,"hunter-talents");
  await dialog.locator('[data-job="archer"]').click();
  await screen(page,"archer-talents");
  await dialog.locator('[data-job="hunter"]').click();
  await page.setViewportSize({width:390,height:740});
  await screen(page,"hunter-mobile");
  await dialog.locator('[data-war-tab="skills"]').click();
  for(const id of ["arrow_shower","arrow_rain","fire_arrow","blitz_beat"])await dialog.locator('[data-skill="'+id+'"]').click();
  await dialog.getByRole("button",{name:"選擇裝備",exact:true}).click();
  assert.deepEqual(await dialog.locator('[data-slot="weapon"] b').allTextContents(),["制式弩弓"]);
  assert.equal(await dialog.locator('[data-slot="shield"]').count(),0);
  await page.setViewportSize({width:1280,height:900});
  await screen(page,"hunter-gear");
  await dialog.getByRole("button",{name:"選擇卡片",exact:true}).click();
  assert.equal(await dialog.locator('[data-card="4146"]').count(),0);
  await checkSockets(dialog,[],8);
  assert.match(await dialog.locator('[data-equipment="weapon"]').innerText(),/制式弩弓/);
  const bowCards=fullSet.filter(id=>WAR_CARDS[id].slot!=="shield");
  for(const id of bowCards)await dialog.locator('[data-card="'+id+'"]').click();
  await checkSockets(dialog,bowCards,8);
  await dialog.locator('[data-equipment="weapon"] .war-socket-gear').click();
  await dialog.getByRole("button",{name:"只看王卡"}).click();
  await screen(page,"hunter-cards");
  await page.setViewportSize({width:390,height:740});
  await dialog.locator(".war-back-to-gear").click();
  await screen(page,"hunter-cards-mobile");
  await dialog.locator('[data-equipped-card="4123"] .war-eject').click();
  await dialog.locator('[data-equipment="shoes"] .war-socket-empty').click();
  await dialog.getByRole("searchbox").fill("虎王");
  assert.equal(await dialog.locator("[data-card]:visible").count(),1);
  await dialog.locator('[data-card="4123"]').click();
  await dialog.locator('[data-equipment="shoes"] [data-equipped-card="4123"]').waitFor();
  await page.setViewportSize({width:1280,height:900});
  for(const id of bowCards)await dialog.locator('[data-equipped-card="'+id+'"] .war-eject').click();
  await checkSockets(dialog,[],8);
  await dialog.locator("#war-enter").click();
  await page.locator("#guild-war-hud[data-hp]").waitFor({timeout:50000});
  assert.deepEqual(await page.evaluate(()=>{
    const hero=window.__warHero(),game=window.__warGame();
    return [hero.job,hero.spec,hero.talents,game.weaponBasic,game.look.equip];
  }),["hunter",0,current.talents,"atk_bow",{weapon:1701}]);
  assert.ok(await page.evaluate(()=>{
    const {mods}=window.__warGame().loadout;
    return mods.double_strafe.dmg>=.30&&mods.blitz_beat.cd>=.18;
  }),"Both trees modify the actual combat skills");
  await page.locator(".war-leave").click();
  await page.locator("#guild-war-open").click({timeout:50000});
  await dialog.locator("#war-enter").waitFor();
  assert.match(await dialog.locator(".war-summary").innerText(),/卡片\s+0 \/ 8/);
  assert.match(await dialog.locator(".war-summary").innerText(),/獵人 21 點/);
  await dialog.locator('[data-war-tab="talents"]').click();
  assert.ok(await load.isDisabled());
  assert.ok(await dialog.locator("[data-war-reset]").isDisabled());
  await dialog.locator('[data-t="hunter.0.blitz_cd"]').click({button:"right"});
  assert.equal(await rank("hunter.0.blitz_cd"),"3/3");
  await dialog.locator(".ro-title button").click();
  await page.evaluate(()=>{delete window.__warFixture;});
  console.log("Hunter imported both job trees, kept the bow and no shield, and restored the locked build.");
}

export async function verifyWar({a,b,alice,bob,guildDB,war,click,guild,screen}){
  assert.equal(guildDB.rpc("ro_guild_war_pass",bob),null);
  // The same castle crest is visible to a guild leader and a guildless visitor.
  for (const page of [a,b]) {
    await page.locator('#south-gate-town[data-castle-banners="owned"]').waitFor();
    assert.match(await page.locator(".town-minimap").getAttribute("aria-description"), /守城旅團/);
    const state = await page.evaluate(() => {
      const {world3d, player} = window.__warTown();
      const flags = world3d.scene.children.filter(m => m.name === "guild-banner-cloth");
      const textures = flags.map(m => m.material.uniforms.skin.value);
      const [r,g,b] = textures[0].image.getContext("2d").getImageData(57,50,1,1).data;
      window.__flagDisposals = 0;
      textures[0].addEventListener("dispose", () => window.__flagDisposals++);
      return {
        count: flags.length, textures: new Set(textures).size,
        green: g > r && g > b, flanking: flags[0].position.x < player.x && flags[1].position.x > player.x,
      };
    });
    assert.deepEqual(state, {count:2, textures:1, green:true, flanking:true});
  }
  attack(war,0,0,6);
  await b.locator('.town-war-news[data-kind="capture"]').getByText("遠征騎士團 攻佔華麗金屬").waitFor({timeout:10000});
  assert.equal(await b.locator(".town-war-news span").textContent(),"攻佔 1 次 · 擊殺 0 人");
  if(process.env.GUILD_SCREENSHOTS)await b.screenshot({path:process.env.GUILD_SCREENSHOTS+"/capture.png"});
  war.nextHour();
  await b.locator('.town-war-news[data-kind="result"]').getByText("守城旅團 佔領普隆德拉").waitFor({timeout:10000});
  assert.equal(await b.locator(".town-war-news strong").textContent(),"👑 守城旅團 佔領普隆德拉");
  assert.equal(await b.locator(".town-war-news span").textContent(),"攻佔 1 次 · 擊殺 0 人");
  assert.equal(await b.locator("#chat-log").getByText(/遠征騎士團 攻佔華麗金屬/).count(),1);
  assert.equal(await b.locator("#chat-log").getByText(/守城旅團 佔領普隆德拉/).count(),1);
  if(process.env.GUILD_SCREENSHOTS)await b.screenshot({path:process.env.GUILD_SCREENSHOTS+"/result.png"});
  console.log("A guildless visitor received the capture and final owner on the public town stream.");
  const pass=guildDB.rpc("ro_guild_war_pass",alice);
  assert.equal(guildDB.redeem(pass).name,"星光旅團");
  assert.equal(guildDB.redeem(pass),null);
  await b.locator("#town-guild").click();
  await click(b,"創會教學");
  await click(b,"完成並領取");
  await guild(b).getByPlaceholder(/公會名稱（/).fill("新月軍團");
  await click(b,"建立公會");
  await click(b,"確認創立");
  await guild(b).getByText("新月軍團",{exact:true}).waitFor();
  assert.equal(await a.evaluate(()=>window.__warDress(5528)),5528);
  assert.equal(await b.evaluate(()=>window.__warDress(2206)),2206);
  const frameErrors=[];
  for(const page of [a,b])page.on("console",msg=>{
    if(msg.text().startsWith("[frame]")||msg.text().includes("[guild war]"))frameErrors.push(msg.text());
  });
  const before=await Promise.all([save(a),save(b)]);
  async function prepare(page,size){
    const dialog=page.locator("#guild-war");
    await page.locator("#guild-war-open").click();
    await dialog.waitFor();
    await dialog.locator('[data-war-tab="score"]').click();
    const tables=dialog.locator(".war-ranking");
    const status=war.arena.status();
    await checkRanking(tables.nth(0),status.rows);
    await checkRanking(tables.nth(1),status.previous.rows);
    assert.equal(await dialog.getByText(/總分|原城主加分/).count(),0);
    if(process.env.GUILD_SCREENSHOTS)await page.screenshot({path:process.env.GUILD_SCREENSHOTS+"/standings-"+size+".png"});
    await dialog.locator('[data-war-tab="talents"]').click();
    const desktop=size==="desktop";
    const talent=desktop?"swordsman.0.tempered":"mage.0.inner_heat";
    const node=dialog.locator('[data-t="'+talent+'"]');
    const load=dialog.locator("[data-war-import]");
    assert.ok(await load.evaluate(el=>el.getBoundingClientRect().bottom<=el.closest("section").getBoundingClientRect().bottom+1));
    await load.click();
    const columns=dialog.locator(".talent-trees .tree-col:visible");
    assert.equal(await columns.count(),desktop?3:1);
    const rank=()=>node.locator(".rank").textContent();
    if(desktop){
      const x=await columns.evaluateAll(cols=>cols.map(col=>col.getBoundingClientRect().x));
      assert.ok(x[0]<x[1]&&x[1]<x[2]);
      await node.hover();
      await dialog.locator(".tooltip:visible").waitFor();
      await node.click();
      assert.equal(await rank(),"1/3");
      await node.click({button:"right"});
      assert.equal(await rank(),"0/3");
      await node.click();
      await page.mouse.move(10,10);
    }else{
      await dialog.locator('.tree-tab[data-b="1"]').tap();
      assert.ok(await dialog.locator(".tree-col.t1").isVisible());
      await dialog.locator('.tree-tab[data-b="0"]').tap();
      await node.tap();
      const pop=dialog.locator(".talent-pop");
      assert.equal(await rank(),"0/5");
      await pop.locator('[data-d="1"]').tap();
      assert.equal(await rank(),"1/5");
      await pop.locator('[data-d="-1"]').tap();
      assert.equal(await rank(),"0/5");
      await pop.locator('[data-d="1"]').tap();
    }
    await screen(page,"war-talents-"+size);
    await dialog.locator("[data-war-reset]").click();
    await dialog.locator(".npc-window button.primary").click();
    assert.equal(await rank(),"0/"+(desktop?3:5));
    await node.click();
    if(!desktop)await dialog.locator('.talent-pop [data-d="1"]').tap();
    await dialog.getByRole("button",{name:"選擇技能",exact:true}).click();
    const starter=dialog.locator('[data-skill][aria-pressed="true"]');
    assert.equal(await starter.count(),1);
    await starter.click();
    assert.equal(await starter.count(),0);
    const next=dialog.getByRole("button",{name:"選擇裝備",exact:true});
    assert.ok(await next.isDisabled());
    const skills=size==="desktop"?["magnum","sword_dance","shield_bash","endure"]:["coldbolt","lightning","soul_strike","napalm"];
    for(const skill of skills)await dialog.locator('[data-skill="'+skill+'"]').click();
    await screen(page,"war-skills-"+size);
    await next.click();
    assert.equal(await dialog.locator('[data-slot="weapon"][data-variant="1"]').count(),0);
    assert.equal(await dialog.locator('[data-slot="weapon"][aria-pressed=true] b').textContent(),desktop?"制式長劍":"制式法杖");
    if(desktop){
      assert.ok(await dialog.getByRole("button",{name:/制式雙手劍/}).isDisabled(),"Shield Bash needs a shield");
      await dialog.getByRole("button",{name:/制式長槍/}).click();
    }
    await screen(page,"war-gear-"+size);
    await dialog.getByRole("button",{name:"選擇卡片",exact:true}).click();
    assert.equal(await dialog.locator("[data-card]").count(),Object.keys(WAR_CARDS).length);
    await checkSockets(dialog,[]);
    await dialog.locator('[data-equipment="weapon"] .war-socket-empty').first().click();
    const filter=dialog.getByLabel("卡片部位");
    assert.equal(await filter.inputValue(),"weapon");
    assert.equal(await dialog.locator('[data-card="4146"]:visible').count(),0);
    await filter.selectOption("");
    await dialog.getByRole("button",{name:"只看王卡"}).click();
    const maya=dialog.locator('[data-card="4146"]');
    await maya.click();
    assert.equal(await maya.getAttribute("aria-pressed"),"true");
    await dialog.locator('[data-card="4128"]').click();
    await dialog.getByText(/盾牌插槽已滿/).waitFor();
    await dialog.locator('[data-equipment="shield"] [data-equipped-card="4146"] .war-eject').click();
    assert.equal(await maya.getAttribute("aria-pressed"),"false");
    if(!desktop)await dialog.locator(".war-browse-all").click();
    await maya.click();
    await dialog.locator('[data-card="4147"]').click();
    await checkSockets(dialog,[4146,4147]);
    if(!desktop)await dialog.locator(".war-back-to-gear").click();
    await dialog.locator(".war-rack").evaluate(node=>node.scrollTop=0);
    await screen(page,"war-cards-"+size);
    assert.ok(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1&&d.querySelector("section").scrollWidth<=d.querySelector("section").clientWidth+1));
    await dialog.locator("#war-enter").click();
    await page.locator("#hud:not(.hidden) #guild-war-hud[data-hp]").waitFor({timeout:60000});
    assert.ok(await page.locator("#game-guild").isHidden());
    assert.ok(await dialog.isHidden());
    assert.ok(await page.locator("#stage canvas").count()>0);
    await page.locator("#skillbar [data-skill]").first().waitFor();
    const details=await page.evaluate(()=>{
      const g=window.__warGame();
      // Hold normal pickups until the controlled collection below.
      g.updatePickups=()=>{};
      return {map:g.map.name,slots:g.slots,world:!!g.world3d?.scene,weapon:g.weaponBasic,state:g.state};
    });
    assert.equal(details.map,"prt_throne");
    assert.equal(await page.evaluate(()=>window.__flagDisposals),1);
    assert.ok(details.world);
    assert.deepEqual(details.slots,skills);
    assert.equal(await page.locator("#battle-controls [data-battle-control=speed]:visible").count(),0);
    assert.equal(await page.locator("#battle-controls [data-battle-control]").count(),3);
    assert.ok(await page.evaluate(()=>window.__warGame().stats.ext.mayaCounter>0));
    assert.equal(details.weapon,desktop?"atk_spear":"atk_rod");
    const equip=await page.evaluate(()=>window.__warGame().look.equip);
    assert.equal(equip.headTop,size==="desktop"?5528:2206);
    assert.equal(equip.weapon,desktop?1402:1601,"incompatible bow skin is ignored");
    assert.equal(await page.evaluate(()=>window.__warGame().player.sprite.sheets.headgear.length),1);
    assert.ok(await page.evaluate(()=>window.__warPortraitMatches()));
    assert.equal(await page.locator("#guild-war canvas").count(),0);
    await page.waitForFunction(()=>window.__warGame()?.enemies.some(e=>e.warId<0&&e.sprite)&&
      window.__warGame().weapons.some(w=>w.casts>0),null,{timeout:25000});
    console.log(size,details);
    if(process.env.GUILD_SCREENSHOTS)await page.screenshot({path:process.env.GUILD_SCREENSHOTS+"/entered-"+size+".png"});
  }
  await b.evaluate(()=>{
    window.WebSocket=class extends WebSocket{
      constructor(...args){
        super(...args);
        if(this.url.includes("/guild-war/socket"))window.__warConnection=this;
      }
    };
  });
  await prepare(a,"desktop");
  await prepare(b,"mobile");
  for(const [observer,hat] of [[a,2206],[b,5528]]){
    await observer.waitForFunction(expected=>[...window.__warPeers.values()].some(peer=>
      peer.look.equip.headTop===expected && peer.player?.sprite.sheets.headgear.length===1 &&
      peer.player.sprite.sprites.get("hg0")?.visible),hat,{timeout:15000});
  }
  console.log("Both players retained their town headgear in the HUD portrait, local and remote sprites.");
  for(const page of [a,b]){

    await page.locator(".war-ranks").click();
    await page.locator(".war-list").getByText(/新月軍團/).waitFor();
    await page.locator(".war-list").getByText(/星光旅團/).waitFor();
    await checkRanking(page.locator(".war-list .war-ranking"),war.arena.rank());
    if(process.env.GUILD_SCREENSHOTS)await page.screenshot({path:process.env.GUILD_SCREENSHOTS+"/hud-"+(page===a?"desktop":"mobile")+".png"});
    await page.locator(".war-ranks").click();
    await page.locator(".war-focus").click();
  }
  await Promise.all([a,b].map(p=>p.waitForFunction(()=>Number(document.querySelector("#guild-war-hud")?.dataset.hp)<18000,null,{timeout:20000})));
  assert.ok(war.arena.status().metal<18000);
  await a.waitForFunction(()=>Number(document.querySelector("#guild-war-hud")?.dataset.hp)<16700,null,{timeout:20000});
  for(const [page,label] of [[a,"desktop"],[b,"mobile"]]){
    await page.locator("#run-labels .war-rival").first().waitFor();
    if(process.env.GUILD_SCREENSHOTS)await page.screenshot({path:process.env.GUILD_SCREENSHOTS+"/native-"+label+".png"});
  }
  const me=await a.evaluate(()=>window.__warGame().guildWar.me);
  attack(war,me,1,5);
  // Settle the final hit like the first four so random evasion cannot
  // prevent the test from reaching the real seven-second countdown.
  war.advance(1000);
  const countdown=a.locator("#guild-war-respawn");
  await countdown.waitFor({timeout:5000});
  const peer=await b.evaluate(()=>window.__warGame().guildWar.me);
  const downState=await a.evaluate(id=>{
    const g=window.__warGame(), target=g.enemies.find(e=>e.warId===id);
    return {id,time:g.time,x:target.x,y:target.y,position:[g.player.x,g.player.y]};
  },peer);
  await b.keyboard.down("ArrowLeft");
  try {
    await a.waitForFunction(({id,time,x,y})=>{
      const g=window.__warGame(), target=g.enemies.find(e=>e.warId===id);
      return g.player.dead && g.time>time+.6 && target && Math.hypot(target.x-x,target.y-y)>10;
    },downState,{timeout:4000});
  } finally { await b.keyboard.up("ArrowLeft"); }
  await a.locator("#guild-war-respawn b").filter({hasText:/[1-5]/}).waitFor({timeout:5000});
  if(process.env.GUILD_SCREENSHOTS)await a.screenshot({path:process.env.GUILD_SCREENSHOTS+"/death.png"});
  await countdown.waitFor({state:"hidden",timeout:10000});
  assert.ok(await a.evaluate(()=>!window.__warGame().player.dead && window.__warGame().hp>0));
  const pos=await a.evaluate(()=>[window.__warGame().player.x,window.__warGame().player.y]);
  assert.deepEqual(pos,downState.position,"the player revives where the countdown began");
  await a.keyboard.down("ArrowRight");
  await a.waitForFunction(([x,y])=>Math.hypot(window.__warGame().player.x-x,window.__warGame().player.y-y)>8,pos);
  await a.keyboard.up("ArrowRight");
  await verifyProgression(a,b);
  await b.keyboard.press("Escape");
  await b.locator("#pause:not(.hidden) #btn-quit").click();
  await b.locator("#guild-war-open").waitFor({timeout:50000});
  // The saved kit and one-click entry must not wait for the status response.
  let release,requests=0;
  const held=new Promise(resolve=>{release=resolve;});
  const slowStatus=async route=>{requests++;await held;await route.continue();};
  await b.route("**/guild-war",slowStatus);
  try{
    await b.locator("#guild-war-open").click();
    await b.locator("#guild-war .war-summary").waitFor();
    assert.equal(await b.locator("#guild-war [data-card]").count(),0);
    assert.match(await b.locator("#guild-war .war-summary").innerText(),/制式法杖/);
    if(process.env.GUILD_SCREENSHOTS)await b.screenshot({path:process.env.GUILD_SCREENSHOTS+"/war-return-mobile.png"});
    await b.locator("#war-enter").click();
  }finally{release();}
  await b.locator("#guild-war-hud[data-hp]").waitFor({timeout:50000});
  await b.unroute("**/guild-war",slowStatus);
  assert.equal(requests,1,"opening and joining share the same pending status lookup");
  assert.equal(war.arena.roster().filter(r=>r.id>0).length,2);
  assert.deepEqual(await b.evaluate(()=>{
    const g=window.__warGame();
    return [g.level,g.exp,g.zeny,g.chestsOpened,g.runItems.slots.size,g.slots.map(id=>g.skillLevel(id))];
  }),[1,0,0,0,0,[1,1,1,1]]);
  await b.evaluate(()=>{const g=window.__warGame();g.gainExp(g.expNext);});
  await b.locator("#picker:not(.hidden)").waitFor();
  war.nextHour();
  for(const page of [a,b]){
    await page.locator("#guild-war").getByText(/整點結算/).waitFor({timeout:50000});
    await checkRanking(page.locator("#guild-war .war-ranking"),war.arena.status().previous.rows);
    if(process.env.GUILD_SCREENSHOTS)await page.screenshot({path:process.env.GUILD_SCREENSHOTS+"/settled-"+(page===a?"desktop":"mobile")+".png"});
    await page.locator("#guild-war").getByRole("button",{name:"下一場"}).click();
    await page.locator("#guild-war .war-summary").waitFor();
    await checkSockets(page.locator("#guild-war"),[4146,4147]);
    await page.locator('[data-war-tab="skills"]').click();
    const selected=()=>page.locator('#guild-war [data-skill][aria-pressed="true"]');
    assert.equal(await selected().count(),4);
    assert.ok(await selected().first().isEnabled());
    await page.locator('[data-war-tab="cards"]').click();
    assert.equal(await page.locator('#guild-war [data-card][aria-pressed="true"]').count(),2);
    if(page===b)await page.locator(".war-browse-all").click();
    await page.locator('#guild-war [data-card="4146"]').click();
    await page.locator('#guild-war [data-card="4147"]').click();
    for(const id of fullSet)await page.locator('[data-card="'+id+'"]').click();
    await checkSockets(page.locator("#guild-war"),fullSet);
    if(page===b)await page.locator(".war-back-to-gear").click();
    await page.locator('[data-equipment="weapon"] .war-socket-gear').click();
    assert.deepEqual(await page.locator('[data-card]:visible').evaluateAll(nodes=>nodes.slice(0,2).map(node=>Number(node.dataset.card))),[4625,4291]);
    if(page===b){
      if(process.env.GUILD_SCREENSHOTS)await page.screenshot({path:process.env.GUILD_SCREENSHOTS+"/war-library-mobile.png"});
      await page.locator(".war-back-to-gear").click();
    }
    await page.locator("#guild-war .war-rack").evaluate(node=>node.scrollTop=0);
    if(process.env.GUILD_SCREENSHOTS)await page.screenshot({path:process.env.GUILD_SCREENSHOTS+"/war-equipped-"+(page===a?"desktop":"mobile")+".png"});
    await page.locator("#guild-war .ro-title button").click();
    await page.locator("#guild-war").waitFor({state:"detached"});
    await page.locator("#guild-war-open").click();
    await page.locator("#guild-war .war-summary").waitFor();
    await checkSockets(page.locator("#guild-war"),fullSet);
    assert.equal(await page.locator("#guild-war [data-card]").count(),0);
    await page.locator("#guild-war .war-round span").filter({hasText:/原城主/}).waitFor();
    assert.ok(await page.locator("#guild-war section").evaluate(node=>node.scrollWidth<=node.clientWidth+1));
    if(process.env.GUILD_SCREENSHOTS)await page.screenshot({path:process.env.GUILD_SCREENSHOTS+"/war-kit-"+(page===a?"desktop":"mobile")+".png"});
    await page.locator("#guild-war .ro-title button").click();
    await page.locator("#guild-war").waitFor({state:"detached"});
    assert.ok(await guild(page).isVisible());
    assert.equal(await page.locator("#guild-war-hud").count(),0);
    assert.ok(await page.locator("#picker").isHidden());
  }
  await verifyHunter(a,screen);
  assert.deepEqual(await Promise.all([save(a),save(b)]),before);
  assert.deepEqual(frameErrors,[]);
  console.log("Native castle, HUD, shared objective, reentry, hourly settlement and unchanged saves passed.");
}
