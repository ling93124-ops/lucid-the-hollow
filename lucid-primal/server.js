"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { WebSocketServer, WebSocket } = require("ws");

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, "public");
const PORT = Number(process.env.PORT || 8080);
const MAX_PLAYERS = 12;
const MODES = new Set(["hide_seek", "hunt", "bounty", "lights_out", "sandbox", "ufc", "wwe", "cave"]);
const BE_MONSTER_MODES = new Set(["hide_seek", "hunt", "bounty", "lights_out"]);
const MAPS = new Set(["Overgrown Jungle", "Crystal Caverns", "The Facility", "Frostbite Ridge", "Abandoned Park"]);
const CURRENCIES = ["lucidCoins", "hollowCoins", "lucidDiamonds"];
const ADMIN_KEYS = [process.env.ADMIN_KEY_1, process.env.ADMIN_KEY_2, process.env.ADMIN_KEY_3];
const adminAttemptsByAddress = new Map();
const rooms = new Map();
function adminKeysConfigured(){return ADMIN_KEYS.every(key=>typeof key==="string"&&/^\d{12}$/.test(key))}
function safeSecretMatch(candidate, expected){
  const a=Buffer.from(String(candidate||"")),b=Buffer.from(String(expected||""));
  return a.length===b.length&&crypto.timingSafeEqual(a,b);
}

function freshProfile() {
  return { level: 1, xp: 0, lucidCoins: 250, hollowCoins: 250, lucidDiamonds: 0, selectedMonster: 0, inventory: {}, ownedMonsters: [0], ownedCosmetics: ["classic"], equippedCosmetic: "classic", caveItems: {} };
}
function safeName(value) {
  return String(value || "Baboon").replace(/[^a-zA-Z0-9 _-]/g, "").trim().slice(0, 16) || "Baboon";
}
function roomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from({ length: 6 }, () => chars[crypto.randomInt(chars.length)]).join("");
}
function send(ws, type, data = {}) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type, ...data }));
}
function assignRoles(room) {
  const players = [...room.players.values()];
  if (BE_MONSTER_MODES.has(room.mode)) {
    if (!room.players.has(room.monsterId)) room.monsterId = room.hostId || players[0]?.id || null;
    for (const p of players) p.role = p.id === room.monsterId ? "monster" : "survivor";
  } else {
    room.monsterId = null;
    for (const p of players) p.role = room.mode === "sandbox" ? "monster" : "player";
  }
}
function snapshot(room) {
  return {
    code: room.code, mode: room.mode, map: room.map, monsterId: room.monsterId,
    players: [...room.players.values()].map(p => ({
      id: p.id, name: p.name, level: p.profile.level, selectedMonster: p.profile.selectedMonster,
      equippedCosmetic: p.profile.equippedCosmetic, role: p.role, health: p.health, alive: p.alive, parts: { ...p.parts },
      x: p.position.x, y: p.position.y, z: p.position.z,
      vote: p.vote, ready: p.ready, hands: p.handPositions, yaw: p.yaw
    }))
  };
}
function broadcast(room, type, data = {}) {
  const packet = JSON.stringify({ type, ...data });
  for (const p of room.players.values()) if (p.ws.readyState === WebSocket.OPEN) p.ws.send(packet);
}
function profileFor(clientData) {
  const p = freshProfile();
  for (const key of CURRENCIES) {
    const n = Number(clientData?.[key]);
    if (Number.isFinite(n)) p[key] = Math.max(0, Math.min(1_000_000_000, Math.floor(n)));
  }
  p.level = Math.max(1, Math.min(1000, Math.floor(Number(clientData?.level) || 1)));
  p.xp = Math.max(0, Math.floor(Number(clientData?.xp) || 0));
  p.selectedMonster = Math.max(0, Math.min(19, Math.floor(Number(clientData?.selectedMonster) || 0)));
  const owned = Array.isArray(clientData?.ownedMonsters) ? clientData.ownedMonsters : [0];
  p.ownedMonsters = [...new Set([0, ...owned.map(Number).filter(n => Number.isInteger(n) && n >= 0 && n < 20)])];
  const cosmeticIds = new Set(["classic", "leaf_crown", "bone_necklace", "crystal_pack", "ember_mask", "ghost_aura", "royal_crown"]);
  const cosmetics = Array.isArray(clientData?.ownedCosmetics) ? clientData.ownedCosmetics : ["classic"];
  p.ownedCosmetics = [...new Set(["classic", ...cosmetics.filter(id => cosmeticIds.has(id))])];
  p.equippedCosmetic = cosmeticIds.has(clientData?.equippedCosmetic) && p.ownedCosmetics.includes(clientData.equippedCosmetic)
    ? clientData.equippedCosmetic : "classic";
  const caveIds = new Set(["glowsticks", "flare", "rope", "pickaxe", "lantern"]);
  const caveItems = clientData?.caveItems && typeof clientData.caveItems === "object" ? clientData.caveItems : {};
  p.caveItems = {};
  for (const id of caveIds) p.caveItems[id] = Math.max(0, Math.min(999, Math.floor(Number(caveItems[id]) || 0)));
  return p;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/health") {
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    return res.end(JSON.stringify({ ok: true, name: "LUCID: PRIMAL", rooms: rooms.size }));
  }
  let pathname = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
  const target = path.resolve(PUBLIC, "." + pathname);
  if (!target.startsWith(PUBLIC + path.sep) && target !== path.join(PUBLIC, "index.html")) {
    res.writeHead(403); return res.end("Forbidden");
  }
  fs.readFile(target, (err, body) => {
    if (err) { res.writeHead(404); return res.end("Not found"); }
    const ext = path.extname(target);
    const types = { ".html":"text/html; charset=utf-8", ".js":"text/javascript; charset=utf-8", ".css":"text/css; charset=utf-8", ".json":"application/json" };
    res.writeHead(200, { "content-type": types[ext] || "application/octet-stream", "cache-control":"no-store" });
    res.end(body);
  });
});

const wss = new WebSocketServer({ server, maxPayload: 16 * 1024 });
wss.on("connection", ws => {
  let player = null;
  ws.on("message", raw => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return send(ws, "error", { message: "Invalid message." }); }
    if (!player) {
      if (msg.type !== "create" && msg.type !== "join") return send(ws, "error", { message: "Create or join a room first." });
      let room;
      if (msg.type === "create") {
        let code; do { code = roomCode(); } while (rooms.has(code));
        room = { code, hostId: null, monsterId: null, players: new Map(), mode: "sandbox", map: "Overgrown Jungle" };
        rooms.set(code, room);
      } else {
        room = rooms.get(String(msg.code || "").toUpperCase());
        if (!room) return send(ws, "error", { message: "Room not found. Check the code." });
      }
      if (room.players.size >= MAX_PLAYERS) return send(ws, "error", { message: "This room is full (12 players max)." });
      player = {
        id: crypto.randomUUID(), ws, name: safeName(msg.name), profile: profileFor(msg.profile),
        position: { x: 0, y: 1.6, z: 0 }, handPositions: null, yaw: 0, lastMoveAt: 0, lastAttackAt: 0,
        health: 100, alive: true, parts: { head: true, leftArm: true, rightArm: true }, respawnAt: null,
        role: "player", admin: false, adminAttempts: 0, adminLockedUntil: 0,
        vote: { mode: room.mode, map: room.map }, ready: false
      };
      if (!room.hostId) room.hostId = player.id;
      player.room = room;
      room.players.set(player.id, player);
      assignRoles(room);
      send(ws, "joined", { selfId: player.id, host: room.hostId === player.id, profile: player.profile, room: snapshot(room) });
      broadcast(room, "room", { room: snapshot(room) });
      return;
    }
    const room = player.room;
    if (!room || !room.players.has(player.id)) return;
    if (msg.type === "switchRoom") {
      const code = String(msg.code || "").toUpperCase();
      const destination = rooms.get(code);
      if (!destination) return send(ws, "error", { message: "Room not found. Check the code." });
      if (destination === room) return send(ws, "room", { room: snapshot(room) });
      if (destination.players.size >= MAX_PLAYERS) return send(ws, "error", { message: "This room is full (12 players max)." });
      const previousRoom = room;
      previousRoom.players.delete(player.id);
      if (previousRoom.hostId === player.id) previousRoom.hostId = [...previousRoom.players.keys()][0] || null;
      if (previousRoom.monsterId === player.id) previousRoom.monsterId = null;
      if (previousRoom.players.size === 0) rooms.delete(previousRoom.code);
      player.room = destination;
      player.admin = false;
      player.adminAttempts = 0;
      player.adminLockedUntil = 0;
      player.vote = { mode: destination.mode, map: destination.map };
      destination.players.set(player.id, player);
      if (!destination.hostId) destination.hostId = player.id;
      assignRoles(previousRoom);
      assignRoles(destination);
      send(ws, "joined", { selfId: player.id, host: destination.hostId === player.id, profile: player.profile, room: snapshot(destination) });
      if (previousRoom.players.size) broadcast(previousRoom, "room", { room: snapshot(previousRoom) });
      broadcast(destination, "room", { room: snapshot(destination) });
      return;
    } else if (msg.type === "vote") {
      const mode = MODES.has(msg.mode) ? msg.mode : player.vote.mode;
      const map = MAPS.has(msg.map) ? msg.map : player.vote.map;
      player.vote = { mode, map };
      const votes = [...room.players.values()];
      const tally = (key, fallback) => {
        const counts = new Map();
        for (const p of votes) counts.set(p.vote[key], (counts.get(p.vote[key]) || 0) + 1);
        return [...counts.entries()].sort((a,b) => b[1]-a[1] || String(a[0]).localeCompare(String(b[0])))[0]?.[0] || fallback;
      };
      room.mode = tally("mode", room.mode);
      room.map = tally("map", room.map);
      assignRoles(room);
      broadcast(room, "room", { room: snapshot(room) });
    } else if (msg.type === "move") {
      const now = Date.now();
      if (now - player.lastMoveAt < 30) return; // cap movement updates to ~33 Hz
      const x = Number(msg.x), y = Number(msg.y), z = Number(msg.z);
      // A grounded VR rig may jump, but cannot report impossible sky-high positions.
      if (![x,y,z].every(Number.isFinite) || Math.abs(x)>140 || y < -7.2 || y > 7 || Math.abs(z)>75) return;
      player.lastMoveAt = now;
      player.position = { x, y, z };
      const yaw = Number(msg.yaw);
      if (Number.isFinite(yaw)) player.yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
      if (Array.isArray(msg.hands) && msg.hands.length === 2) {
        const parsedHands = msg.hands.map(h => ({ x:Number(h?.x), y:Number(h?.y), z:Number(h?.z) }));
        const validHands = parsedHands.every(h =>
          [h.x,h.y,h.z].every(Number.isFinite) &&
          Math.abs(h.x) <= 143 && h.y >= -8.2 && h.y <= 8 && Math.abs(h.z) <= 75 &&
          Math.hypot(h.x-x,h.y-y,h.z-z) <= 3.2
        );
        player.handPositions = validHands ? parsedHands : null;
      } else {
        player.handPositions = null;
      }
      broadcast(room, "positions", { players: [...room.players.values()].map(p => ({
        id:p.id, x:p.position.x, y:p.position.y, z:p.position.z, yaw:p.yaw,
        hands:p.handPositions, selectedMonster:p.profile.selectedMonster,
        role:p.role, health:p.health, alive:p.alive, parts:{...p.parts}, level:p.profile.level
      })) });
    } else if (msg.type === "attack") {
      const now = Date.now();
      const victim = room.players.get(String(msg.targetId || ""));
      const action = String(msg.action || "");
      if (!BE_MONSTER_MODES.has(room.mode) || player.role !== "monster" || !victim || victim.role !== "survivor" ||
          !player.alive || !victim.alive || now - player.lastAttackAt < 420) return;
      const dx = player.position.x - victim.position.x;
      const dy = player.position.y - victim.position.y;
      const dz = player.position.z - victim.position.z;
      if (Math.hypot(dx, dy, dz) > 2.8) return;
      if (!["punch", "rip_left_arm", "rip_right_arm", "rip_head"].includes(action)) return;
      if ((action === "rip_left_arm" && !victim.parts.leftArm) ||
          (action === "rip_right_arm" && !victim.parts.rightArm) ||
          (action === "rip_head" && !victim.parts.head)) return;
      player.lastAttackAt = now;
      if (action === "punch") {
        victim.health = Math.max(0, victim.health - 24);
        const length = Math.hypot(dx, dz) || 1;
        victim.position.x -= (dx / length) * 0.18;
        victim.position.z -= (dz / length) * 0.18;
      } else if (action === "rip_left_arm") {
        victim.parts.leftArm = false;
        victim.health = Math.max(0, victim.health - 30);
      } else if (action === "rip_right_arm") {
        victim.parts.rightArm = false;
        victim.health = Math.max(0, victim.health - 30);
      } else if (action === "rip_head") {
        victim.parts.head = false;
        victim.health = 0;
      }
      if (victim.health <= 0) {
        victim.health = 0;
        victim.alive = false;
        victim.respawnAt = now + 5500;
      }
      broadcast(room, "room", { room: snapshot(room) });
    } else if (msg.type === "reattach") {
      const part = String(msg.part || "");
      if (!BE_MONSTER_MODES.has(room.mode) || player.role !== "survivor" || !player.alive ||
          !["head", "leftArm", "rightArm"].includes(part) || player.parts[part] !== false) return;
      player.parts[part] = true;
      player.health = Math.min(100, player.health + 8);
      broadcast(room, "room", { room: snapshot(room) });
    } else if (msg.type === "adminUnlock") {
      const now = Date.now();
      const address = String(ws._socket?.remoteAddress || player.id);
      const ledger = adminAttemptsByAddress.get(address) || { attempts: 0, lockedUntil: 0 };
      if (!adminKeysConfigured()) {
        send(ws, "adminDenied", { message: "Admin keys are not configured on the server." });
        return;
      }
      if (now < ledger.lockedUntil) {
        send(ws, "adminDenied", { message: "Too many attempts. Try again later." });
        return;
      }
      const insideMansion = Math.abs(player.position.x) < 14 && player.position.z > -18.5 && player.position.z < 1.5;
      const supplied = Array.isArray(msg.keys) ? msg.keys : [];
      const valid = insideMansion && supplied.length === 3 &&
        ADMIN_KEYS.every((expected, index) => safeSecretMatch(supplied[index], expected));
      if (valid) {
        player.admin = true; ledger.attempts = 0; ledger.lockedUntil = 0;
        adminAttemptsByAddress.set(address, ledger);
        send(ws, "adminGranted", { message: "Three-key verification passed." });
      } else {
        ledger.attempts += 1;
        if (ledger.attempts >= 5) { ledger.attempts = 0; ledger.lockedUntil = now + 60_000; }
        adminAttemptsByAddress.set(address, ledger);
        send(ws, "adminDenied", { message: "Incorrect keys or you are not inside the mansion." });
      }
    } else if (msg.type === "adminLock") {
      player.admin = false;
      send(ws, "adminLocked", {});
    } else if (msg.type === "adminAction") {
      if (!player.admin) return send(ws, "adminDenied", { message: "Admin access required." });
      const action = String(msg.action || "");
      if (action === "announce") {
        const announcement = String(msg.text || "").replace(/[<>]/g, "").trim().slice(0, 120);
        if (!announcement) return;
        for (const activeRoom of rooms.values()) broadcast(activeRoom, "announcement", { text: announcement, from: player.name });
      }
    } else if (msg.type === "profile") {
      // Prototype only: profiles remain client-local until a durable database is connected.
      player.profile = profileFor(msg.profile);
      broadcast(room, "room", { room: snapshot(room) });
    } else if (msg.type === "ready") {
      player.ready = !!msg.ready;
      broadcast(room, "room", { room: snapshot(room) });
    }
  });
  ws.on("close", () => {
    if (!player?.room) return;
    const room = player.room;
    room.players.delete(player.id);
    if (!room.players.size) rooms.delete(room.code);
    else {
      if (room.hostId === player.id) room.hostId = room.players.keys().next().value;
      if (room.monsterId === player.id) room.monsterId = null;
      assignRoles(room);
      broadcast(room, "room", { room: snapshot(room) });
    }
  });
});

setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    let changed = false;
    for (const p of room.players.values()) {
      if (!p.alive && p.respawnAt && now >= p.respawnAt) {
        p.alive = true; p.health = 100;
        p.parts = { head: true, leftArm: true, rightArm: true };
        p.respawnAt = null;
        p.position = { x: (Math.random() - .5) * 6, y: 1.6, z: (Math.random() - .5) * 6 };
        changed = true;
      }
    }
    if (changed) broadcast(room, "room", { room: snapshot(room) });
  }
}, 350).unref?.();

server.listen(PORT, "0.0.0.0", () => {
  console.log(`LUCID: PRIMAL listening on port ${PORT}`);
});
