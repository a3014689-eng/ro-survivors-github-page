const copy = {
  title: ["Amigos", "Friends", "好友", "Amigos", "フレンド"],
  close: ["Cerrar", "Close", "關閉", "Fechar", "閉じる"],
  refresh: ["Actualizar", "Refresh", "重新整理", "Atualizar", "更新"],
  openAccount: ["Abrir cuenta", "Open account", "前往帳號", "Abrir conta", "アカウントを開く"],
  signIn: ["Inicia sesión para agregar amigos.", "Sign in to add friends.", "登入後即可加好友。", "Entre para adicionar amigos.", "ログインしてフレンドを追加できます。"],
  makeId: ["Elige un ID de jugador para agregar amigos.", "Choose a player ID to add friends.", "設定玩家 ID 後就能加好友。", "Escolha um ID de jogador para adicionar amigos.", "プレイヤーIDを設定するとフレンドを追加できます。"],
  myId: ["Tu ID", "Your ID", "我的玩家 ID", "Seu ID", "自分のID"],
  playerId: ["ID de jugador", "Player ID", "對方的玩家 ID", "ID do jogador", "相手のプレイヤーID"],
  search: ["Buscar", "Search", "搜尋", "Buscar", "検索"],
  invite: ["Enviar solicitud", "Send request", "送出好友邀請", "Enviar solicitação", "申請を送る"],
  incoming: ["Solicitudes recibidas", "Received requests", "收到的邀請", "Solicitações recebidas", "受信した申請"],
  outgoing: ["Solicitudes enviadas", "Sent requests", "已送出的邀請", "Solicitações enviadas", "送った申請"],
  friend: ["Lista de amigos", "Friend list", "好友名單", "Lista de amigos", "フレンドリスト"],
  accept: ["Aceptar", "Accept", "接受", "Aceitar", "承認"],
  reject: ["Rechazar", "Decline", "拒絕", "Recusar", "拒否"],
  cancel: ["Cancelar", "Cancel", "取消", "Cancelar", "キャンセル"],
  remove: ["Quitar amigo", "Remove friend", "移除好友", "Remover amigo", "フレンド解除"],
  confirmRemove: ["Confirmar", "Confirm removal", "確認移除", "Confirmar remoção", "解除する"],
  noEntries: ["Todavía no tienes amigos ni solicitudes.", "You have no friends or requests yet.", "目前還沒有好友或邀請。", "Você ainda não tem amigos ou solicitações.", "フレンドや申請はまだありません。"],
  missing: ["No se encontró ese ID.", "Player ID not found.", "找不到這個玩家 ID。", "ID não encontrado.", "プレイヤーIDが見つかりません。"],
  self: ["Este es tu ID.", "This is your player ID.", "這是你自己的玩家 ID。", "Este é o seu ID.", "これは自分のプレイヤーIDです。"],
  alreadyFriend: ["Ya son amigos.", "You are already friends.", "你們已經是好友。", "Vocês já são amigos.", "すでにフレンドです。"],
  sent: ["Solicitud enviada.", "Friend request sent.", "已送出好友邀請。", "Solicitação de amizade enviada.", "フレンド申請を送りました。"],
  received: ["Este jugador ya te envió una solicitud.", "This player has already sent you a request.", "這位玩家已經向你送出邀請。", "Este jogador já enviou uma solicitação.", "このプレイヤーはすでに申請を送っています。"],
  accepted: ["Amigo agregado.", "Friend added.", "已加為好友。", "Amigo adicionado.", "フレンドになりました。"],
  rejected: ["Solicitud rechazada.", "Request declined.", "已拒絕邀請。", "Solicitação recusada.", "申請を拒否しました。"],
  canceled: ["Solicitud cancelada.", "Request canceled.", "已取消邀請。", "Solicitação cancelada.", "申請を取り消しました。"],
  removed: ["Amigo eliminado.", "Friend removed.", "已移除好友。", "Amigo removido.", "フレンドを解除しました。"],
  changed: ["La solicitud cambió. Se actualizó la lista.", "The request changed. The list has been refreshed.", "邀請狀態已變更，名單已更新。", "A solicitação mudou. A lista foi atualizada.", "申請が変更されたためリストを更新しました。"],
  loading: ["Cargando…", "Loading…", "處理中…", "Carregando…", "処理中…"],
  rateLimit: ["Inténtalo más tarde.", "Too many requests. Try again later.", "操作過於頻繁，請稍後再試。", "Tente novamente mais tarde.", "しばらくしてからお試しください。"],
  error: ["No se pudo conectar. Inténtalo de nuevo.", "Couldn't reach the friend list. Try again.", "無法連線至好友服務，請再試一次。", "Não foi possível acessar a lista. Tente novamente.", "フレンドリストに接続できません。もう一度お試しください。"],
};

const actions = {
  accept: "accepted",
  reject: "rejected",
  cancel: "canceled",
  remove: "removed",
};

const lookupMessages = {
  missing: "missing",
  self: "self",
  friend: "alreadyFriend",
  outgoing: "sent",
  incoming: "received",
  profile_required: "makeId",
};

// The town only receives operations scoped to an opaque, per-visit contact.
export let townFriendService;

export function installGameFriends({translate, getClient, getOwner, getPlayerId, canOpenAccount, openAccount, accountLabel, savePlayerId}) {
  const dialog = document.getElementById("game-friends");
  const heading = dialog.querySelector("h2");
  const close = dialog.querySelector("#friends-close");
  const refresh = dialog.querySelector("#friends-refresh");
  const account = dialog.querySelector("#friends-account");
  const ownerId = dialog.querySelector("#friends-owner-id");
  const form = dialog.querySelector("form");
  const input = form.querySelector("input");
  const search = form.querySelector("button");
  const lookup = dialog.querySelector("#friends-lookup");
  const lists = dialog.querySelector("#friends-lists");
  const status = dialog.querySelector("#friends-status");
  const selectButton = document.getElementById("save-friends");
  let snapshot, found, removing, message, busy = false;
  let editingId = false;
  let generation = 0;

  function label(key) {
    return copy[key] ? translate(...copy[key]) : accountLabel(key);
  }

  function button(text, click, primary = false) {
    const node = document.createElement("button");
    node.type = "button";
    node.className = primary ? "ro-btn small primary" : "ro-btn small";
    node.textContent = label(text);
    node.disabled = busy;
    node.onclick = click;
    return node;
  }

  function setMessage(key, error = false) {
    message = {key, error};
  }

  function renderContact(contact, group) {
    const row = document.createElement("li");
    const name = document.createElement("b");
    name.textContent = contact.handle;
    row.append(name);
    if (group === "incoming") {
      row.append(button("accept", () => change(contact, "accept"), true),
        button("reject", () => change(contact, "reject")));
    } else if (group === "outgoing") {
      row.append(button("cancel", () => change(contact, "cancel")));
    } else if (removing === contact.request_id) {
      row.append(button("confirmRemove", () => change(contact, "remove"), true),
        button("cancel", () => { removing = undefined; render(); }));
    } else {
      row.append(button("remove", () => { removing = contact.request_id; render(); }));
    }
    return row;
  }

  function render() {
    selectButton.textContent = label("title");
    heading.textContent = label("title");
    close.textContent = label("close");
    refresh.textContent = label("refresh");
    account.textContent = label(editingId ? "cancel" : "openAccount");
    const signedIn = Boolean(getOwner());
    const playerId = snapshot?.player_id;
    const needsId = signedIn && playerId === null && !editingId;
    account.hidden = signedIn ? !editingId : !canOpenAccount();
    account.disabled = busy;
    refresh.hidden = !signedIn || editingId;
    refresh.disabled = busy;
    form.hidden = !playerId && !editingId;
    form.querySelector("label").textContent = editingId ? accountLabel("playerId") : label("playerId");
    input.enterKeyHint = editingId ? "done" : "search";
    input.disabled = busy;
    search.textContent = label(editingId ? "savePlayerId" : "search");
    search.disabled = busy;
    ownerId.hidden = !playerId && !editingId;
    ownerId.textContent = editingId ? label("playerIdRule") : playerId ? `${label("myId")} · ${playerId}` : "";
    const key = busy ? "loading" : message?.key ?? (!signedIn ? "signIn" : needsId ? "makeId" : undefined);
    status.textContent = key ? label(key) : "";
    status.toggleAttribute("data-error", !busy && Boolean(message?.error));
    lookup.replaceChildren();
    if (found?.status === "available") {
      const resultId = document.createElement("b");
      resultId.textContent = found.handle;
      lookup.append(resultId, button("invite", () => invite(found.handle), true));
    }

    lists.replaceChildren();
    if (needsId) {
      lists.append(button("choosePlayerId", () => {
        editingId = true;
        message = undefined;
        input.value = "";
        render();
        input.focus();
      }, true));
    }
    const contacts = snapshot?.contacts ?? [];
    for (const group of ["incoming", "outgoing", "friend"]) {
      const matching = contacts.filter(row => row.status === group);
      if (!matching.length) continue;
      const section = document.createElement("section");
      const title = document.createElement("h3");
      title.textContent = label(group);
      const rows = document.createElement("ul");
      rows.append(...matching.map(contact => renderContact(contact, group)));
      section.append(title, rows);
      lists.append(section);
    }
    if (playerId && !contacts.length) {
      const note = document.createElement("p");
      note.textContent = label("noEntries");
      lists.append(note);
    }
  }

  async function request(name, args) {
    const {data, error} = await getClient().rpc(name, args);
    if (error) throw error;
    return data;
  }

  function changeRequest(id, action) {
    return request("ro_change_friend", {request_id_to_change: id, friend_action: action});
  }

  let town;
  if (getPlayerId) townFriendService = {
    ready: () => Boolean(getOwner() && getPlayerId()),
    contact: (peer, leave = false) => request("ro_town_contact", {p_peer: peer, p_leave: leave}),
    friend: (peer, contact, send) => request("ro_town_friend", {p_peer: peer, p_contact: contact, p_send: send}),
    respond: changeRequest,
    subscribe(listener) {
      town = listener;
      return () => { if (town === listener) town = undefined; };
    },
  };

  async function load(current) {
    const next = await request("ro_friend_snapshot");
    if (current()) snapshot = next;
  }

  async function run(operation, failure = "error") {
    const owner = getOwner();
    if (busy || !owner) return;
    const started = generation;
    const current = () => dialog.open && generation === started && getOwner() === owner;
    busy = true;
    message = undefined;
    render();
    try {
      await operation(current);
    } catch (error) {
      if (current()) setMessage(error?.code === "PT429" ? "rateLimit" : failure, true);
    } finally {
      if (current()) {
        busy = false;
        render();
      }
    }
  }

  function invite(handle) {
    void run(async current => {
      const outcome = await request("ro_request_friend", {player_handle: handle});
      if (!current()) return;
      found = undefined;
      input.value = "";
      setMessage(lookupMessages[outcome] ?? "error");
      await load(current);
    });
  }

  function change(contact, action) {
    void run(async current => {
      const updated = await changeRequest(contact.request_id, action);
      town?.dismiss(contact.request_id);
      if (!current()) return;
      removing = undefined;
      found = undefined;
      setMessage(updated ? actions[action] : "changed");
      await load(current);
    });
  }

  form.onsubmit = event => {
    event.preventDefault();
    const player_handle = input.value.trim();
    if (!/^[A-Za-z0-9_]{3,20}$/.test(player_handle)) return;
    if (editingId) {
      void run(async current => {
        const handle = await savePlayerId(player_handle);
        if (!current() || handle === undefined) return;
        if (!handle) return setMessage("playerIdTaken", true);
        snapshot.player_id = handle;
        editingId = false;
        input.value = "";
        setMessage("playerIdSaved");
      }, "playerIdError");
      return;
    }
    if (!snapshot?.player_id) return;
    void run(async current => {
      const result = await request("ro_find_friend", {player_handle});
      if (!current()) return;
      found = result;
      if (result?.status !== "available") setMessage(lookupMessages[result?.status] ?? "missing");
    });
  };
  input.oninput = () => {
    found = undefined;
    lookup.replaceChildren();
  };
  refresh.onclick = () => run(load);
  close.onclick = () => dialog.close();
  account.onclick = () => {
    if (editingId) {
      editingId = false;
      message = undefined;
      input.value = "";
      render();
      lists.querySelector("button")?.focus();
      return;
    }
    dialog.close();
    openAccount();
  };
  dialog.addEventListener("keydown", event => event.stopPropagation());
  dialog.addEventListener("close", () => {
    generation++;
    snapshot = found = removing = message = undefined;
    editingId = false;
    busy = false;
    input.value = "";
  });

  function open() {
    if (dialog.open) return;
    dialog.showModal();
    render();
    if (getOwner()) void run(load);
  }

  document.addEventListener("click", event => {
    if (!event.target.closest?.("#lobby-friends, #save-friends")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    open();
  }, true);
  window.addEventListener("ro-open-game-friends", open);
  window.addEventListener("ro-lang", render);
  selectButton.hidden = false;
  document.body.classList.add("ro-game-friends-enabled");
  render();
  return {
    open, refreshTown: () => town?.register(),
    receiveTown(event) {
      if (!town?.receive(event)) return;
      if (dialog.open && !editingId) void run(load);
    },
    reset: () => { if (dialog.open) dialog.close(); },
  };
}
