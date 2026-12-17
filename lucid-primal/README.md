# LUCID: PRIMAL

A separate VR-first game branch alongside **LUCID: THE HOLLOW**. The original game is not replaced.

## Current prototype milestone

- **VR-only gameplay:** immersive WebXR session required; desktop is a launcher/diagnostics page, not a playable mode.
- Meta Quest Browser target: Quest 2, Quest 3 and Quest 3S (requires HTTPS for deployed WebXR).
- Three.js test arena with ground, walls, climbable platforms, trees and a baboon avatar.
- Controller-driven hand contact locomotion, floor-push jump, gravity and movement bounds intended to prevent runaway/floating movement.
- In-world voting board operated by pointing a Quest controller and pressing its trigger.
- Multiplayer room create/join codes, 12-player cap, live player positions and mode/map votes.
- Server-side movement update throttling and position bounds.

## Planned game content

- 5 maps: Overgrown Jungle, Crystal Caverns, The Facility, Frostbite Ridge, Abandoned Park.
- Modes: Be the Monster (Hide & Seek, Hunt, Bounty, Lights Out), Sandbox, Fight (UFC / WWE), Cave.
- 20 unique monsters; Ling Ling is the starter; unlock one every 10 levels.
- Monster selection and abilities ONLY in Sandbox and Be the Monster.
- Normal baboon avatar in Fight and Cave.
- Quests, mining, XP, progression and durable account/profile saves.

## LUCID currencies

- **Lucid Coins**
- **Hollow Coins**
- **Lucid Diamonds**

The current client initializes demo balances locally. This is not yet a secure account migration or a persistent economy. Do not treat these balances as production data.

## Run locally

Requires Node.js 20+.

```bash
cd lucid-primal
npm install
npm start
```

Open the launcher in a modern browser. To actually play, use Meta Quest Browser on a Quest headset and serve the site over HTTPS. Localhost/desktop preview is not a substitute for headset testing.

## Known prototype limitations

This is **not a finished or bug-free game**. The current build is a VR movement/room/voting foundation, not the complete requested game. The five named maps are not yet fully built environments; the monster roster and abilities, combat, cave mining, quests, cosmetics, secure persistent profiles, admin tools, anti-cheat, and production moderation are not implemented yet. Hand collision and locomotion need real Quest playtesting and tuning across headset/controller versions. The current room service is in-memory and resets on restart.

## Railway deployment

Set the Railway service root directory to `/lucid-primal`, then install and start with the commands above. Use HTTPS for WebXR. Before public launch, add durable storage (PostgreSQL) and a proper shared room/pub-sub layer if scaling to multiple server instances. Never expose an admin secret in browser code.
