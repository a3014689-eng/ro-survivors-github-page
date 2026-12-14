---
version: 1
slug: "ro-survivors-frontend-2026-12-02-standalone-pvp-js"
primary_target: "ro-survivors-frontend-2026-12-02/standalone-pvp.js"
related_targets: ["ro-survivors-frontend-2026-12-02/standalone-party-ui.js","ro-survivors-frontend-2026-12-02/standalone-pvp-protocol.js","ro-survivors-frontend-2026-12-02/standalone-pvp-balance.js"]
---

# PvP Orc Village and gradual growth

Operate: user requested 「PVP換地圖，換成獸人村。另外怪物變強太快了」. Preserve the established RO interface, named-party invitations, quick matches, native run chests and permanent-save isolation. No production deployment or Oracle restart.

## Direction contract

THESIS: All PvP entry paths start the same Orc Village battle with explicit, gentle strength rules.

OWN-WORLD: Reuse the native gef_fild10 map, Orc Village residents and music, blue beveled RO windows and existing battle HUD. No new assets, identity, composition or motion.

STORY: Create, quick-match or accept a named challenge; read Orc Village and the current rules; load the same map on both sides at its native walkable entrance, keeping the initial players clear of the central tree/roof cluster; fight native orcs, collect EXP and run chests. Natural spawn strength grows to at most 2x HP and 1.5x attack over ten minutes. Forwarded monsters get a single 25% HP/10% attack bonus; speed and defenses do not compound. Preserve the base stats through retransmission, replica sync and captain handoff. Mismatched frontend/backend PvP versions refuse safely, while ordinary co-op stays compatible.

FIRST VIEWPORT: The existing PvP room summary and battle panel identify Orc Village. Rule copy describes fixed forwarding bonuses and gradual natural growth. The native map/minimap and orc sprites prove the chosen location. Existing portrait card-picker adaptations remain. Verify 1v1 and 2v2 desktop/portrait plus room copy at landscape.

FORM: seed: none (pinned). User specified the existing map and behavior change. Code-led extension, no comp or image-generation round.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance. This ordinary extension preserves the incumbent visual system and does not create or rewrite DESIGN.md.

## Verification — 2026-12-14

- Full unit suite: 644/644 passed after integrating upstream #195/#196. Lightweight deployment checks: 109 cached files, 93 JavaScript files.
- Four-client fair PvP: 23 checks passed, including delivery deduplication, replica synchronization, captain handoff of the original strength basis, re-forwarding, elimination and return. One hundred forwarding round trips do not compound strength.
- Native character 1v1/2v2: equipped abilities and immutable snapshots, refresh recovery, walkable Orc Village entrance and completion passed. Named premade 2v2: original-party refusal/failed admission/refresh recovery, real EXP choices, team chests and permanent-save isolation passed.
- Real Orc Village spawn samples at 0/300/599 seconds: HP approximately 92/138/183.85, attack 7/8.75/10.49; speed 86 and both defenses unchanged. Native opening calibration is preserved.
- Rendered ten current room/battle captures across desktop, portrait and room landscape for both formats. Fresh finish reviewer verdict: **ship**, no material fixes. Detector returned zero findings on the changed UI source; unrelated pre-existing cross-page findings remain standing and no ignores were added.
- No new raster assets or visual-world changes. No production deployment or Oracle restart. Frontend and backend must adopt rules version 2 together.
