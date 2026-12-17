import assert from "node:assert/strict";
import {WAR_CARDS} from "../ro-survivors-frontend-2026-12-02/standalone-guild-war-catalog.js";
const save=page=>page.evaluate(()=>[localStorage.getItem("ro-survivors.characters.v1"),localStorage.getItem("ro-survivors.account.v1")]);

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
  const frameErrors=[];
  for(const page of [a,b])page.on("console",msg=>{
    if(msg.text().startsWith("[frame]")||msg.text().includes("[guild war]"))frameErrors.push(msg.text());
  });
  const before=await Promise.all([save(a),save(b)]);
  async function prepare(page,size){
    const dialog=page.locator("#guild-war");
    await page.locator("#guild-war-open").click();
    await dialog.waitFor();
    const skill=dialog.locator("[data-skill]:enabled");
    await screen(page,"war-skills-"+size);
    const next=dialog.getByRole("button",{name:"選擇裝備",exact:true});
    assert.ok(await next.isDisabled());
    for(let i=0;i<3;i++)await skill.nth(i).click();
    await next.click();
    await dialog.locator('[data-slot="weapon"][data-variant="1"]').click();
    await screen(page,"war-gear-"+size);
    await dialog.getByRole("button",{name:"選擇卡片",exact:true}).click();
    assert.equal(await dialog.locator("[data-card]").count(),Object.keys(WAR_CARDS).length);
    await dialog.getByRole("button",{name:"只看王卡"}).click();
    const maya=dialog.locator('[data-card="4146"]');
    await maya.click();
    assert.equal(await maya.getAttribute("aria-pressed"),"true");
    await dialog.locator('[data-card="4128"]').click();
    await dialog.getByText(/盾牌插槽已滿/).waitFor();
    await maya.click();
    assert.equal(await maya.getAttribute("aria-pressed"),"false");
    await maya.click();
    await dialog.locator('[data-card="4147"]').click();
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
      return {map:g.map.name,slots:g.slots,world:!!g.world3d?.scene,weapon:g.weaponBasic,state:g.state};
    });
    assert.equal(details.map,"prt_throne");
    assert.equal(await page.evaluate(()=>window.__flagDisposals),1);
    assert.ok(details.world);
    assert.deepEqual(details.slots,size==="desktop"?["bash","magnum","sword_dance","shield_bash"]:["firebolt","coldbolt","lightning","soul_strike"]);
    assert.equal(await page.locator("#battle-controls [data-battle-control=speed]:visible").count(),0);
    assert.ok(await page.evaluate(()=>window.__warGame().stats.ext.mayaCounter>0));
    assert.equal(details.weapon,"atk_bow");
    assert.equal(await page.locator("#guild-war canvas").count(),0);
    await page.waitForFunction(()=>window.__warGame()?.enemies.some(e=>e.warId<0&&e.sprite)&&
      window.__warGame().weapons.some(w=>w.casts>0),null,{timeout:25000});
    console.log(size,details);
    if(process.env.GUILD_SCREENSHOTS)await page.screenshot({path:process.env.GUILD_SCREENSHOTS+"/entered-"+size+".png"});
  }
  await prepare(a,"desktop");
  await prepare(b,"mobile");
  for(const page of [a,b]){

    await page.locator(".war-ranks").click();
    await page.locator(".war-list").getByText(/新月軍團/).waitFor();
    await page.locator(".war-list").getByText(/星光旅團/).waitFor();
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
  const pos=await a.evaluate(()=>[window.__warGame().player.x,window.__warGame().player.y]);
  await a.keyboard.down("ArrowRight");
  await a.waitForFunction(([x,y])=>Math.hypot(window.__warGame().player.x-x,window.__warGame().player.y-y)>8,pos);
  await a.keyboard.up("ArrowRight");
  await b.keyboard.press("Escape");
  await b.locator("#pause:not(.hidden) #btn-quit").click();
  await b.locator("#guild-war-open").click({timeout:50000});
  await b.locator("#war-enter").click();
  await b.locator("#guild-war-hud[data-hp]").waitFor({timeout:50000});
  assert.equal(war.arena.roster().filter(r=>r.id>0).length,2);
  war.nextHour();
  for(const page of [a,b]){
    await page.locator("#guild-war").getByText(/整點結算/).waitFor({timeout:50000});
    await page.locator("#guild-war .ro-title button").click();
    await page.locator("#guild-war").waitFor({state:"detached"});
    assert.ok(await guild(page).isVisible());
    assert.equal(await page.locator("#guild-war-hud").count(),0);
  }
  assert.deepEqual(await Promise.all([save(a),save(b)]),before);
  assert.deepEqual(frameErrors,[]);
  console.log("Native castle, HUD, shared objective, reentry, hourly settlement and unchanged saves passed.");
}
