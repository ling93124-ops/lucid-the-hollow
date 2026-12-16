# LUCID: THE HOLLOW

A small browser-based multiplayer horror playground built from the uploaded VR Monkey Tag prototype. It uses Three.js/WebXR in the browser and a lightweight Node.js room server.

## Run it

Requires Node.js 18 or newer. No npm packages are required.

**Windows PowerShell**

```powershell
cd .\lucid_the_hollow
$env:ADMIN_KEY = "replace-this-with-a-long-private-key"
npm start
```

**macOS / Linux**

```bash
cd lucid_the_hollow
ADMIN_KEY="replace-this-with-a-long-private-key" npm start
```

You can also double-click `Start LUCID.bat` on Windows; it asks for the global admin key and starts the server. Then open `http://localhost:3000` in a browser. Start the server before opening the game. Do not double-click `public/index.html`: room codes and multiplayer need the Node server.

To test with a friend on the same local network, both players must open the server computer's LAN address, such as `http://192.168.1.20:3000`, and use the same six-character room code. Allow Node through the computer's firewall if asked.

For friends outside your local network, deploy this Node project to a public host and put it behind HTTPS. The browser automatically switches to secure WebSockets (`wss://`) on an HTTPS page. WebXR generally requires a secure context; `localhost` is the normal local-development exception.

## Controls

- **Desktop:** WASD to move, drag the mouse to look, Space to jump.
- **VR:** Gorilla Tag-style arm-swing locomotion. Swing your tracked hands and push off the floor, walls, and solid props to launch, climb, and carry momentum. The right thumbstick snap-turns; the thumbsticks do not provide normal walking.
- **E:** interact / mine crystals.
- **F:** punch in UFC/WWE, or fire the Lights Out gun when you are the gunner.
- **G:** kick in UFC / finisher in WWE.

Enter VR from the in-game button. A WebXR-capable headset/browser is required. VR motion has been implemented in code but still needs testing on the target headset and controller hardware.

## Modes

- **Be the Monster:** Hide & Seek, Hunt, Bounty, Lights Out.
- **Sandbox:** free-roam and mine glowing crystals.
- **WWE / Fight:** UFC or WWE rules.

The voting board lets all players vote for a mode and map. The room host starts the match. Each room supports up to 12 human players; there are no AI bots.

Lights Out starts in darkness. The monster can catch players while it is dark. A kill turns the lights on for a short window; the gunner has one shot during that window. Then the lights go out again.

## Progression

Players earn XP from starting and completing matches, exploring, mining, and completing daily quests. Ten monster skins unlock at levels 10, 20, ... 100. In this build, profile XP, quest progress, ores, and selected monster are stored in that browser's local storage. They do not sync across devices or browsers yet.

## Global admin

Set `ADMIN_KEY` in the server environment before starting the game. Open **GLOBAL ADMIN** in the game and enter the key. Authenticated controls can announce to every room, list rooms, kick players, end active rounds, return all rooms to their lobbies, pause/resume all rooms, close all rooms, and set every room's map or mode.

Global admin covers every room on this one running Node server. Separate independent Node server machines are not clustered together in this prototype; that would need a shared database/pub-sub service such as Redis.

## Project files

- `server.js` — room-code multiplayer, authoritative round rules, mining, fights, Lights Out, and global admin actions.
- `public/index.html` — Three.js game, lobby/voting board, avatars, monster collection, desktop and WebXR controls.
- `package.json` — start command and Node version requirement.


## Meta Quest

LUCID is prepared for Meta Quest Browser via WebXR and for official immersive PWA packaging. Host this project on a public HTTPS Node.js host with WebSockets enabled, open it in Quest Browser, and select **ENTER VR**. For Bubblewrap APK packaging and Meta Horizon Store submission, follow [`QUEST_BUILD_GUIDE.md`](QUEST_BUILD_GUIDE.md). The APK cannot be generated until the live HTTPS origin, Meta app page, signing key, and Digital Asset Links are configured.
