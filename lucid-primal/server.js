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
const MAPS = new Set(["Overgrown Jungle", "Crystal Caverns", "The Facility", "Frostbite Ridge", "Abandoned Park"]);
const CURRENCIES = ["lucidCoins", "hollowCoins", "lucidDiamonds"];
const rooms = new Map();

function freshProfile() {
  return { level: 1, xp: 0, lucidCoins: 250, hollowCoins: 250, lucidDiamonds: 0, selectedMonster: 0, inventory: {}, ownedMonsters: [0] };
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
function snapshot(room) {
  return {
    code: room.code, mode: room.mode, map: room.map,
    players: [...room.players.values()].map(p => ({
      id: p.id, name: p.name, level: p.profile.level, selectedMonster: p.profile.selectedMonster,
      x: p.position.x, y: p.position.y, z: p.position.z,
      vote: p.vote, ready: p.ready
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
        room = { code, hostId: null, players: new Map(), mode: "sandbox", map: "Overgrown Jungle" };
        rooms.set(code, room);
      } else {
        room = rooms.get(String(msg.code || "").toUpperCase());
        if (!room) return send(ws, "error", { message: "Room not found. Check the code." });
      }
      if (room.players.size >= MAX_PLAYERS) return send(ws, "error", { message: "This room is full (12 players max)." });
      player = {
        id: crypto.randomUUID(), ws, name: safeName(msg.name), profile: profileFor(msg.profile),
        position: { x: 0, y: 1.6, z: 0 }, lastMoveAt: 0, vote: { mode: room.mode, map: room.map }, ready: false
      };
      if (!room.hostId) room.hostId = player.id;
      player.room = room;
      room.players.set(player.id, player);
      send(ws, "joined", { selfId: player.id, host: room.hostId === player.id, profile: player.profile, room: snapshot(room) });
      broadcast(room, "room", { room: snapshot(room) });
      return;
    }
    const room = player.room;
    if (!room || !room.players.has(player.id)) return;
    if (msg.type === "vote") {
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
      broadcast(room, "room", { room: snapshot(room) });
    } else if (msg.type === "move") {
      const now = Date.now();
      if (now - player.lastMoveAt < 30) return; // cap movement updates to ~33 Hz
      const x = Number(msg.x), y = Number(msg.y), z = Number(msg.z);
      // A grounded VR rig may jump, but cannot report impossible sky-high positions.
      if (![x,y,z].every(Number.isFinite) || Math.abs(x)>25 || y < 0 || y > 7 || Math.abs(z)>25) return;
      player.lastMoveAt = now;
      player.position = { x, y, z };
      broadcast(room, "positions", { players: [...room.players.values()].map(p => ({ id:p.id, x:p.position.x, y:p.position.y, z:p.position.z, selectedMonster:p.profile.selectedMonster, level:p.profile.level })) });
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
      broadcast(room, "room", { room: snapshot(room) });
    }
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`LUCID: PRIMAL listening on port ${PORT}`);
});
