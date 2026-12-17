# LUCID: PRIMAL

A new game alongside (not replacing) LUCID: THE HOLLOW.

## Carry-over from LUCID
- Lucid Coins, Hollow Coins, Lucid Diamonds (kept as three distinct balances)
- Room codes and up to 12 players per room
- Lobby voting board for mode and map
- XP, levels, quests, mining, and monster unlock progression
- Global-admin architecture planned for the authoritative multiplayer service

## New game direction
- WebXR / Three.js baboon game with Gorilla-style hand-driven locomotion
- 5 maps: Overgrown Jungle, Crystal Caverns, The Facility, Frostbite Ridge, Abandoned Park
- Modes: Be the Monster (Hide & Seek, Hunt, Bounty, Lights Out), Sandbox, Fight (UFC / WWE), Cave
- 20 unique monsters; Ling Ling is the starter; unlock one every 10 levels
- Monster selection and abilities are available ONLY in Sandbox and Be the Monster
- Normal baboon avatar in Fight and Cave

## Currencies
- **Lucid Coins**: general rewards and standard cosmetics
- **Hollow Coins**: mining proceeds and equipment
- **Lucid Diamonds**: rare rewards and premium unlocks

## Run locally
Requires Node.js 20+.

```bash
cd lucid-primal
npm install
npm start
```

Open http://localhost:8080. The current commit is an early multiplayer/lobby foundation, not a finished game. WebXR locomotion, full maps, combat, mining content, persistence, and automated tests are still development milestones.

## Deployment notes
Deploy this folder as the Railway service root directory. For durable profiles and cross-instance rooms, add Railway PostgreSQL and Redis before public launch. The current prototype room state is in memory and resets when the process restarts.
