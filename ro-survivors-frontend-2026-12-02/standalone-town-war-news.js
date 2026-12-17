import { emblem, guildEmblemArt } from "./standalone-guilds.js";

const count = n => Number.isSafeInteger(n) && n >= 0;

export function warNoticeText(notice) {
  if (!count(notice?.start) || !count(notice.sequence)) return null;
  const { kind, guild, captures, score, kills } = notice;
  if (kind === "result" && guild === null) {
    return { title: "公會戰結算", detail: "本場結束，普隆德拉仍無城主。" };
  }
  if (typeof guild !== "string" || !guild.trim() || guild.length > 64 || !guildEmblemArt(notice.emblem) ||
      !count(captures) || !count(score) || !count(kills)) return null;
  if (kind === "capture" && captures > 0) {
    return { title: guild + " 攻佔華麗金屬", detail: "本場第 " + captures + " 次攻佔 · 總分 " + score };
  }
  if (kind === "result") {
    const bonus = score > captures ? " · 原城主 +1" : "";
    return { title: guild + " 佔領普隆德拉",
      detail: "攻佔 " + captures + " 次" + bonus + " · 總分 " + score + " · 擊殺 " + kills + " 人" };
  }
  return null;
}

// Only the battle server can publish here. Never send a system line back
// through public chat, where every visitor would repeat it.
export function mountWarNotices(root, system) {
  const panel = document.createElement("div");
  panel.className = "town-war-news";
  panel.setAttribute("role", "status");
  panel.hidden = true;
  root.append(panel);
  let timer, last;
  return {
    show(notice) {
      const text = warNoticeText(notice);
      if (!text) return;
      if (last && (last.start > notice.start || (last.start === notice.start &&
          (last.kind === "result" || (notice.kind === "capture" && last.sequence >= notice.sequence))))) return;
      last = notice;
      const result = notice.kind === "result";
      const label = result ? "公會戰結算" : "公會戰";
      system("【" + label + "】" + (notice.guild ? text.title + "　" : "") + text.detail);
      const body = document.createElement("div");
      const title = document.createElement("strong");
      const detail = document.createElement("span");
      title.textContent = text.title;
      detail.textContent = text.detail;
      body.append(title, detail);
      panel.replaceChildren();
      if (notice.guild) panel.append(emblem(notice.emblem));
      panel.append(body);
      panel.dataset.kind = notice.kind;
      panel.hidden = false;
      clearTimeout(timer);
      timer = setTimeout(() => { panel.hidden = true; }, result ? 8500 : 5500);
    },
    destroy() {
      clearTimeout(timer);
      panel.remove();
    },
  };
}
