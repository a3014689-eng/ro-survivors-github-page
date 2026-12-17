// Guild data lives in the signed-in account service, never the local save.
// Town sees only an optional cosmetic badge and an opaque contact for invites.
export let guildService;

const shapes = [
  ["北星","M11 4h2v3h2v2h3v1h2v2h-4v2h-2v3h-1v2h-2v-2h-1v-3H8v-2H4v-2h2V9h3V7h2z"],
  ["王冠","M5 8h2v2h2v1h1V8h1V6h2v2h1v3h1v-1h2V8h2v5h-2v2H7v-2H5zm3 8h8v2H8z"],
  ["雙翼","M4 6h2v2h3v2h2v6H9v-2H7v-2H5v-2H4zm16 0h-2v2h-3v2h-2v6h2v-2h2v-2h2v-2h1zM11 17h2v2h-2z"],
  ["花紋","M10 5h4v4h2V7h2v5h-3v2h2v2h-4v3h-2v-3H7v-2h2v-2H6V7h2v2h2z"],
];
const colors = [
  ["蔚藍","#315bb4","#dcf6ff"], ["緋紅","#a8354b","#fff1c7"],
  ["翡翠","#167457","#e3ffcb"], ["紫羅蘭","#7641a1","#ffe4fd"], ["琥珀","#86511f","#ffe479"],
];
const errors = {
  denied:"你沒有這項權限。", changed:"會籍或邀請已變更，請確認最新名單。",
  invalid:"請檢查字數、特殊字元或重複的職稱。", already_joined:"玩家已加入公會。",
  pending:"已有入會申請或邀請，請查看待處理項目。", missing:"找不到該公會或玩家，請確認名稱或對方是否還在南門。",
  full:"公會已滿 12 人。", name_taken:"這個公會名稱已有人使用，華麗金屬已保留。",
  profile_required:"請先在好友設定玩家 ID。", metal_required:"請先至南門領取華麗金屬。",
  town_required:"請在南門連線後再領取。", transfer_required:"請先移交會長職位。",
};
const tabs = {info:"情報", members:"成員", roles:"職位", chat:"公會頻道"};
const permissions = {invite:"招募及審核",edit:"編輯公告",kick:"移除下級"};
function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function button(text, click, primary = false) {
  const node = el("button", text, "ro-btn small" + (primary ? " primary" : ""));
  node.type = "button";
  node.onclick = click;
  return node;
}
function row(...children) {
  const node = el("div", null, "guild-row");
  node.append(...children);
  return node;
}
function field(label, length, value = "") {
  const input = el("input");
  input.type = "text";
  input.autocomplete = "off";
  input.maxLength = length;
  input.placeholder = label;
  input.setAttribute("aria-label", label);
  input.value = value;
  return input;
}
function submitForm(input, label, run) {
  const form = el("form", null, "guild-row");
  const send = button(label, null, true);
  send.type = "submit";
  form.append(input, send);
  form.onsubmit = event => {
    event.preventDefault();
    run(input.value.trim());
  };
  return form;
}
function emblem(index) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const [shape, path] = shapes[index % 4];
  const [color, base, ink] = colors[Math.floor(index / 4)];
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-label", color + shape);
  svg.setAttribute("role", "img");
  svg.classList.add("guild-crest");
  // All SVG attributes come from the local catalogue, never user-supplied markup.
  svg.innerHTML = '<path fill="#283756" d="M1 2h22v13h-2v3h-3v2h-3v2H9v-2H6v-2H3v-3H1z"/>' +
    '<path fill="' + base + '" d="M2 3h20v11h-2v3h-3v2h-3v2h-4v-2H7v-2H4v-3H2z"/>' +
    '<path fill="' + ink + '" d="' + path + '"/>';
  return svg;
}
export function paintGuildBadge(label, badge) {
  if (!label) return;
  label.querySelector(".guild-tag")?.remove();
  if (!badge) return;
  const tag = el("span", null, "guild-tag");
  tag.title = badge.name;
  tag.append(emblem(badge.emblem));
  label.prepend(tag);
}
export function guildCommand(text) {
  const match = /^\/guild(?:\s+"([^"]*)")?$/i.exec(text.trim());
  return match ? match[1] ?? "" : null;
}

export function installGuilds({getClient, getOwner, ready, openFriends}) {
  const dialog = document.getElementById("game-guild");
  const content = dialog.querySelector("#guild-content");
  const nav = dialog.querySelector("#guild-tabs");
  const status = dialog.querySelector("#guild-status");
  const refresh = dialog.querySelector("#guild-refresh");
  let data, town, version = 0, reading = 0, writing = false, pending = false;
  let tab = "info", proposed = "", draft = "", unread = false, timer, poll;
  const guild = () => data?.guild;
  const rights = () => guild()?.roles[guild().rank];
  const badge = () => guild()?.display ? {name:guild().name, emblem:guild().emblem} : undefined;

  function message(text = "", error = false) {
    status.textContent = text;
    status.toggleAttribute("data-error", error);
  }
  function indicators() {
    const attention = !!data?.requests.some(r => r.application === !!guild()) || unread;
    for (const node of document.querySelectorAll("[data-open-guild]")) node.toggleAttribute("data-unread", attention);
    town?.channel.classList.toggle("new",unread);
    if (town) town.channel.hidden=!guild();
    nav.querySelector('[data-page="chat"]')?.toggleAttribute("data-unread", unread);
    nav.querySelector('[data-page="members"]')?.toggleAttribute("data-unread", !!data?.requests.some(r => r.application));
  }
  function reset() {
    version++;
    reading++;
    clearTimeout(timer);
    timer = null;
    content.inert = nav.inert = refresh.disabled = false;
    data = undefined;
    pending = writing = unread = false;
    proposed = draft = "";
    if (dialog.open) dialog.close();
    content.replaceChildren();
    nav.replaceChildren();
    message();
    indicators();
    town?.refresh();
  }
  function failure(error) {
    if (["PT429","PT422"].includes(error?.code)) return "操作太快，請稍候再試。";
    if (error?.code === "42501") return "遊玩權限已變更，請重新登入。";
    if (error?.code === "PGRST202") return "此伺服器尚未開放公會。";
    return "無法連線至公會服務，請重新整理。";
  }
  async function rpc(name, args) {
    const response = await getClient().rpc(name, args);
    if (response.error) throw response.error;
    return response.data;
  }
  async function load(force = false) {
    if (!getOwner() || !ready()) return;
    if (writing) { pending = true; return; }
    const read = ++reading;
    try {
      const next = await rpc("ro_guild_snapshot");
      if (reading !== read || !ready()) return;
      const switched = guild()?.member_id !== next.guild?.member_id;
      const oldBadge = badge();
      const changed = JSON.stringify(data) !== JSON.stringify(next);
      if (switched) {
        tab = "info";
        draft = "";
        unread = false;
      }
      data = next;
      if (JSON.stringify(oldBadge) !== JSON.stringify(badge())) town?.refresh();
      if (dialog.open && (force || switched || changed)) {
        if (!switched && content.querySelector(".guild-confirm") && !force) return;
        if (!force && !switched && tab === "chat" && content.querySelector("#guild-log")) {
          renderLog();
        } else if (force || switched || !content.contains(document.activeElement) && !content.querySelector("[data-dirty]")) {
          render();
        }
      }
      indicators();
    } catch (error) {
      if (reading !== read) return;
      if (error?.code === "42501") reset();
      else if (dialog.open) {
        if (!data) content.replaceChildren();
        message(failure(error), true);
      }
    }
  }
  function receive(kind) {
    if (kind === "chat") {
      if (!dialog.open || tab !== "chat") {
        unread = true;
        indicators();
        return;
      }
    }
    if (timer) return;
    timer = setTimeout(() => { timer = null; void load(); }, 250);
  }
  async function act(action, args = {}, success = "", after) {
    if (writing) return;
    if (!getOwner() || !ready()) return message("請等待雲端同步完成。",true);
    const started = version;
    reading++;
    writing = true;
    content.inert = nav.inert = true;
    refresh.disabled = true;
    message("處理中…");
    try {
      const result = await rpc("ro_guild_action", {p_action:action, p_data:{member_id:guild()?.member_id,...args}});
      if (started !== version) return;
      if (result === "ok") {
        after?.();
        message(success);
      } else {
        message(errors[result] ?? "操作未完成，請重新整理。", true);
        if (!["changed","denied","already_joined"].includes(result)) return;
      }
      writing = false;
      await load(true);
    } catch (error) {
      if (started === version) {
        if (action==="display") render();
        message(failure(error), true);
      }
    } finally {
      if (started === version) {
        writing = false;
        content.inert = nav.inert = false;
        refresh.disabled = false;
        if (pending) { pending = false; receive("refresh"); }
        if (dialog.open && action === "chat") content.querySelector("#guild-message")?.focus();
      }
    }
  }
  function confirmAction(prompt, label, action) {
    const box = el("div", null, "guild-confirm");
    const cancel = button("取消", () => { message(); render(); });
    box.append(el("p", prompt), row(cancel, button(label, action, true)));
    box.dataset.dirty = "";
    content.replaceChildren(box);
    message();
    cancel.focus();
  }
  function picker(initial, save) {
    const box = el("div", null, "guild-picker");
    let selected = initial;
    const choices = el("div", null, "guild-choices");
    const update = () => {
      for (const node of choices.children) node.setAttribute("aria-pressed", String(Number(node.dataset.emblem) === selected));
    };
    for (let slot=0; slot<20; slot++) {
      const i=(slot%5)*4+Math.floor(slot/5);
      const pick = button("", () => { selected=i; box.dataset.dirty=""; update(); });
      pick.dataset.emblem=String(i);
      const icon = emblem(i);
      pick.setAttribute("aria-label",icon.getAttribute("aria-label"));
      pick.append(icon);
      choices.append(pick);
    }
    update();
    box.append(choices, save(() => selected));
    return box;
  }
  function requests() {
    if (!data.requests.length) return;
    content.append(el("h3", "申請與邀請"));
    for (const req of data.requests) {
      const who = guild() ? req.handle : req.name;
      const incoming = req.application === !!guild();
      const line = row(emblem(req.emblem), el("strong",who), el("small",req.application ? "申請入會" : "入會邀請"));
      if (incoming) line.append(button("接受", () => act("accept",{request:req.id},"已接受。"),true),
        button("拒絕", () => act("decline",{request:req.id},"已拒絕。")));
      else line.append(button("撤回", () => act("cancel",{request:req.id},"已撤回。")));
      content.append(line);
    }
  }
  function renderEntry() {
    requests();
    content.append(el("h3","加入公會"));
    const find = field("完整公會名稱",16);
    find.required = true;
    content.append(submitForm(find,"申請加入",value => act("apply",{value},"已送出申請。")));
    content.append(el("h3","創立公會"));
    const metal = row(el("strong","華麗金屬 × " + Number(data.metal)));
    metal.classList.add("guild-metal");
    content.append(metal);
    if (!data.metal) {
      content.append(el("p","在普隆德拉南門開啟「公會」，完成創會教學即可領取一枚。加入別人的公會不需要材料。"));
      if (town) metal.append(button("創會教學", () => confirmAction(
        "全帳號的角色共用一席。創會消耗一枚華麗金屬，會長離會前須先移交職位。僅剩會長時才能解散公會。",
        "完成並領取", () => act("claim",{contact:town?.contact()},"已領取華麗金屬。")),true));
      return;
    }
    const name = field("公會名稱（2–16 字）",16,proposed);
    name.required = true;
    name.minLength = 2;
    name.oninput = () => { proposed = name.value; };
    content.append(el("p","挑選會徽並輸入公會名稱。創會後全帳號共用會籍。"));
    content.append(picker(0, selected => submitForm(name, "建立公會", value => {
      if (value.length<2) return message(errors.invalid,true);
      const index = selected();
      confirmAction("消耗一枚華麗金屬，創立「"+value+"」？名稱確定後無法修改。", "確認創立",
        () => act("create",{value,emblem:index},"公會成立！",() => { proposed=""; }));
    })));
  }
  function renderInfo(g) {
    const info = el("div");
    const leader = g.members.find(m => m.rank===0);
    info.append(el("h3",g.name), el("p","會長　"+leader.handle+"　·　"+g.members.length+" / 12 人"),
      el("small","我的職位　"+rights().title+"　·　在線 "+g.members.filter(m => m.online).length+" 人"));
    const heading = row(emblem(g.emblem),info);
    heading.classList.add("guild-heading");
    const display = el("input");
    display.type = "checkbox";
    display.checked = g.display;
    display.onchange = () => {
      const show = display.checked;
      void act("display",{display:show},show ? "南門已顯示會徽。" : "已隱藏會徽。");
    };
    const label = el("label");
    label.append(display,"在南門名牌顯示會徽與公會名稱");
    content.append(heading,label,el("h3","公會公告"),el("p",g.notice || "尚無公告。","guild-notice"));
    if (rights().edit) content.append(submitForm(field("公告內容（最多 120 字）",120,g.notice),
      "儲存公告",value => act("notice",{value},"公告已更新。")));
    if (g.rank===0) {
      const change = el("details");
      change.append(el("summary","更換會徽"),picker(g.emblem, selected => button("儲存會徽",
        () => act("emblem",{emblem:selected()},"已更新會徽。"),true)));
      content.append(change);
      if (g.members.length===1) {
        const remove = el("details"), name=field("輸入完整公會名稱",16);
        name.required = true;
        remove.append(el("summary","解散公會"),submitForm(name,"解散",value =>
          confirmAction("確認解散「"+g.name+"」？公會與頻道紀錄將永久刪除。","確認解散",
            () => act("dissolve",{value},"已解散公會。"))));
        content.append(remove);
      } else content.append(el("small","可在「成員」移交會長。僅剩自己時才可解散。"));
    } else content.append(button("退出公會",()=>confirmAction("確定要離開「"+g.name+"」？","確認退出",
      () => act("leave",{},"已退出公會。"))));
  }
  function renderMembers(g) {
    if (rights().invite) {
      const id = field("玩家 ID",20);
      id.required=true;
      id.pattern="[A-Za-z0-9_]{3,20}";
      content.append(submitForm(id,"邀請入會",value=>act("invite",{value},"已送出公會邀請。")));
      requests();
    }
    content.append(el("h3","公會成員　"+g.members.length+" / 12"));
    for (const member of g.members) {
      const target = member.member_id;
      const title = g.roles[member.rank].title;
      const line = row(el("strong",member.handle+(target===g.member_id?"（你）":"")),
        el("span",title),el("small",member.online?"在線":"離線",member.online?"guild-online":""));
      line.classList.add("guild-member");
      if (member.rank>g.rank && (g.rank===0 || rights().kick)) {
        const menu = el("details");
        menu.append(el("summary","管理"));
        if (g.rank===0) {
          const select = el("select");
          select.setAttribute("aria-label",member.handle+" 的職位");
          for (const role of g.roles.slice(1)) select.add(new Option(role.title,role.rank,false,role.rank===member.rank));
          menu.append(row(select,button("指派",()=>act("assign",{target,rank:Number(select.value)},"職位已更新。"))),
            button("移交會長",()=>confirmAction("將會長移交給 "+member.handle+"？你將接任對方的職位。","確認移交",
              ()=>act("transfer",{target},"已移交會長。"))));
        }
        if (rights().kick) menu.append(button("移除",()=>confirmAction("將 "+member.handle+" 移出公會？","確認移除",
          ()=>act("kick",{target},"已移除成員。"))));
        line.append(menu);
      }
      content.append(line);
    }
  }
  function renderRoles(g) {
    content.append(el("p","依序由高至低。會長保有全部權限，只有會長能指派職位與移交。"));
    for (const role of g.roles) {
      const box = el("div",null,"guild-role");
      const title = field("職稱 "+(role.rank+1),12,role.title);
      title.required = true;
      title.readOnly = g.rank!==0;
      const options = row();
      const flags = {};
      for (const [key,text] of Object.entries(permissions)) {
        const label = el("label"), checkbox = el("input");
        checkbox.type="checkbox";
        checkbox.checked=role[key];
        checkbox.disabled=g.rank!==0 || role.rank===0 || key==="kick" && role.rank===3;
        flags[key]=checkbox;
        label.append(checkbox,text);
        options.append(label);
      }
      if (g.rank===0) box.append(submitForm(title,"儲存",value=>act("role",{rank:role.rank,value,
        invite:flags.invite.checked,edit:flags.edit.checked,kick:flags.kick.checked},"已儲存職稱與權限。")));
      else box.append(el("strong",role.title));
      box.append(options);
      content.append(box);
    }
  }
  function renderLog() {
    const log = content.querySelector("#guild-log");
    const bottom = !log.children.length || log.scrollHeight-log.scrollTop-log.clientHeight < 30;
    log.replaceChildren();
    const items = guild().messages;
    if (!items.length) log.append(el("p","還沒有訊息，和會友打聲招呼吧。"));
    for (const item of items) {
      const p = el("p");
      const time = new Date(item.at).toLocaleTimeString("zh-TW",{hour:"2-digit",minute:"2-digit",hour12:false});
      p.append(el("small",time+" "),el("b",item.sender+"　"),item.body);
      if (item.sender===data.player_id) p.className="guild-self";
      log.append(p);
    }
    if (bottom) log.scrollTop=log.scrollHeight;
    unread=false;
  }
  function renderChat() {
    const log = el("div");
    log.id="guild-log";
    log.setAttribute("role","log");
    const input = field("傳給公會成員…",160,draft);
    input.id="guild-message";
    input.required=true;
    input.oninput=()=>{draft=input.value;};
    content.append(el("small","僅會內可見，保留入會後最近 50 則訊息。"),log,
      submitForm(input,"傳送",value=>act("chat",{value},"",()=>{draft="";})));
    renderLog();
  }
  function render() {
    nav.replaceChildren();
    content.replaceChildren();
    content.scrollTop = 0;
    refresh.hidden = !getOwner();
    if (!getOwner() || data && !data.player_id) {
      content.append(el("p",getOwner()?"請先設定玩家 ID，再加入或建立公會。":"登入並設定玩家 ID 後，即可加入或建立公會。"),
        button(getOwner()?"到好友設定玩家 ID":"開啟好友與帳號",()=>{dialog.close();openFriends();},true));
    } else if (!data) content.append(el("p","正在讀取公會資料…"));
    else if (!guild()) renderEntry();
    else {
      for (const [key,text] of Object.entries(tabs)) {
        const pick = button(text,()=>{tab=key;message();render();},key===tab);
        pick.dataset.page=key;
        pick.setAttribute("aria-pressed",String(key===tab));
        nav.append(pick);
      }
      ({info:renderInfo,members:renderMembers,roles:renderRoles,chat:renderChat})[tab](guild());
    }
    indicators();
  }
  function open(name = "") {
    if (dialog.open) return;
    clearInterval(poll);
    town?.stop();
    document.getElementById("game-friends").close();
    proposed = name;
    tab = "info";
    message();
    dialog.showModal();
    render();
    if (getOwner() && !ready()) message("請等待雲端同步完成。");
    else void load(!data);
    // Recover missed notifications and update online counts while visible.
    poll = setInterval(()=>{ if (!document.hidden) void load(); },15000);
  }
  dialog.addEventListener("keydown",event=>event.stopPropagation());
  dialog.addEventListener("input",event=>{
    if (event.target.id!=="guild-message") event.target.dataset.dirty="";
  });
  dialog.addEventListener("close",()=>{
    if (dialog.open) return;
    clearInterval(poll);
    nav.replaceChildren();
    content.replaceChildren();
  });
  dialog.querySelector("#guild-close").onclick=()=>dialog.close();
  refresh.onclick=()=>{message();void load(true);};
  for (const opener of document.querySelectorAll("[data-open-guild]")) {
    opener.hidden=false;
    opener.onclick=()=>open();
  }
  window.addEventListener("keydown",event=>{
    if (!event.altKey || event.code!=="KeyG" || event.repeat || event.isComposing ||
        event.target?.closest?.("input,textarea,select,[contenteditable]") ||
        document.querySelector("dialog[open]") ||
        !document.querySelector("#charselect:not(.hidden), #lobby-ui:not(.hidden)")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    open();
  },true);
  guildService = {
    reset, receive, badge,
    leaseChanged() {
      if (!ready()) reset();
      else { message(); void load(true); }
    },
    canInvite:()=>!!rights()?.invite && ready(),
    invitePlayer(name, details) {
      if (!guildService.canInvite()) return;
      open();
      tab="members";
      confirmAction("邀請 "+name+" 加入「"+guild().name+"」？","送出邀請",
        ()=>act("invite",details,"已送出公會邀請。"));
    },
    command(text) {
      const name = guildCommand(text);
      if (name===null) return false;
      open(name);
      return true;
    },
    attachTown(options) {
      // The native chat rebuilds its tab buttons on each channel change.
      // This shortcut opens an independent input so a guild draft can never
      // be submitted to the public town feed during a reconnect.
      const channel=el("button","公會","chat-tab");
      channel.type="button";
      channel.id="town-guild-chat";
      channel.onclick=()=>{
        open();
        if (guild()) {
          tab="chat";
          render();
          content.querySelector("#guild-message").focus();
        }
      };
      const tabs=document.getElementById("chat-tabs");
      const mount=()=>{if (!channel.isConnected) tabs.append(channel);};
      const observer=new MutationObserver(mount);
      observer.observe(tabs,{childList:true});
      mount();
      town={...options,channel};
      const entry=button("公會",()=>open());
      entry.id="town-guild";
      entry.dataset.openGuild="";
      options.root.querySelector("#town-friends").after(entry);
      indicators();
      options.refresh();
      return ()=>{
        observer.disconnect();
        channel.remove();
        if (town?.channel===channel) town=undefined;
      };
    },
  };
  return guildService;
}
