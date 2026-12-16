'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const WebSocket = { OPEN: 1 };

// Tiny RFC 6455 server transport: the game only needs small JSON text frames,
// so it can run on plain Node.js without installing a WebSocket dependency.
class ClientWebSocket extends EventEmitter {
  constructor(socket) {
    super(); this.socket = socket; this.readyState = 1; this.buffer = Buffer.alloc(0); this.fragmentOpcode = 0; this.fragments = [];
    socket.on('data', chunk => this.consume(chunk));
    socket.on('close', () => this.finish());
    socket.on('error', () => this.finish());
  }
  send(value) {
    if (this.readyState !== 1) return;
    const payload = Buffer.from(String(value)); const n = payload.length; let head;
    if (n < 126) { head = Buffer.from([0x81, n]); }
    else if (n <= 65535) { head = Buffer.alloc(4); head[0]=0x81; head[1]=126; head.writeUInt16BE(n,2); }
    else { head = Buffer.alloc(10); head[0]=0x81; head[1]=127; head.writeBigUInt64BE(BigInt(n),2); }
    this.socket.write(Buffer.concat([head,payload]));
  }
  close() { if (this.readyState !== 1) return; this.readyState=2; try { this.socket.end(Buffer.from([0x88,0x00])); } catch { this.finish(); } }
  finish() { if (this.closedEmitted) return; this.closedEmitted=true; this.readyState=3; this.emit('close'); }
  consume(chunk) {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer,chunk]) : chunk;
    while (this.buffer.length >= 2) {
      const b0=this.buffer[0], b1=this.buffer[1], fin=!!(b0&0x80), opcode=b0&0x0f, masked=!!(b1&0x80);
      let len=b1&0x7f, offset=2;
      if (len===126) { if(this.buffer.length<4)return; len=this.buffer.readUInt16BE(2); offset=4; }
      else if (len===127) { if(this.buffer.length<10)return; const big=this.buffer.readBigUInt64BE(2); if(big>16384n){this.close();return;} len=Number(big); offset=10; }
      const maskBytes=masked?4:0; if(this.buffer.length<offset+maskBytes+len)return;
      let payload=this.buffer.subarray(offset+maskBytes,offset+maskBytes+len);
      if(masked){const mask=this.buffer.subarray(offset,offset+4);payload=Buffer.from(payload);for(let i=0;i<payload.length;i++)payload[i]^=mask[i%4];}
      this.buffer=this.buffer.subarray(offset+maskBytes+len);
      if(opcode===0x8){this.close();this.finish();return;}
      if(opcode===0x9){const pong=Buffer.concat([Buffer.from([0x8a,payload.length]),payload]);this.socket.write(pong);continue;}
      if(opcode===0x1){if(fin)this.emit('message',payload);else{this.fragmentOpcode=opcode;this.fragments=[payload];}}
      else if(opcode===0x0&&this.fragmentOpcode){this.fragments.push(payload);if(fin){this.emit('message',Buffer.concat(this.fragments));this.fragments=[];this.fragmentOpcode=0;}}
    }
  }
}

const PORT = Number(process.env.PORT || 3000);
const ADMIN_KEY = process.env.ADMIN_KEY || '';
const PUBLIC_DIR = path.join(__dirname, 'public');
const rooms = new Map();
const adminSockets = new Set();
const MAX_PLAYERS = 12;
const MODES = new Set(['hide_seek', 'hunt', 'bounty', 'lights_out', 'sandbox', 'ufc', 'wwe']);
const MAPS = new Set(['Overgrown', 'Ash Quarry', 'Frostline', 'Blacksite 09', 'Dune Burial', 'Cinderworks', 'Drowned Ward', 'Hollow Carnival', 'Moon Vault', 'Cathedral Ruins']);
const MINE_NODES = [
  { id: 0, x: -22, z: -16 }, { id: 1, x: 18, z: -20 }, { id: 2, x: -5, z: 24 },
  { id: 3, x: 27, z: 13 }, { id: 4, x: -31, z: 12 }, { id: 5, x: 7, z: -35 },
  { id: 6, x: -12, z: 3 }, { id: 7, x: 34, z: -4 }
];

function send(ws, type, data = {}) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type, ...data }));
}
function roomSend(room, type, data = {}) {
  for (const p of room.players.values()) send(p.ws, type, data);
}
function randomCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = Array.from({ length: 6 }, () => alphabet[crypto.randomInt(alphabet.length)]).join('');
  } while (rooms.has(code));
  return code;
}
function cleanName(value) {
  const name = String(value || 'Player').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, 18);
  return name || 'Player';
}
function safeNumber(value, fallback = 0, min = -100, max = 100) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}
function mapMineNodes() {
  return MINE_NODES.map(n => ({ ...n, mined: false }));
}
function publicRoom(room) {
  return {
    code: room.code,
    paused: !!room.paused,
    hostId: room.hostId,
    phase: room.phase,
    mode: room.mode,
    map: room.map,
    timer: room.endsAt ? Math.max(0, Math.ceil((room.endsAt - Date.now()) / 1000)) : 0,
    dark: room.dark,
    players: [...room.players.values()].map(p => ({
      id: p.id, name: p.name, level: p.level, x: p.x, y: p.y, z: p.z, yaw: p.yaw,
      ready: p.ready, alive: p.alive, health: p.health, vote: p.vote, ores: p.ores,
      isMonster: room.mode !== 'lights_out' && p.role === 'monster', hasGun: p.role === 'gunner', monsterIndex: p.monsterIndex
    })),
    mineNodes: room.mineNodes.map(n => ({ id: n.id, mined: n.mined }))
  };
}
function broadcastRoomState(room) {
  roomSend(room, 'roomState', { room: publicRoom(room) });
  publishAdminRooms();
}
function adminRoomList() {
  return [...rooms.values()].map(r => ({
    code: r.code, phase: r.phase, mode: r.mode, map: r.map, players: r.players.size,
    names: [...r.players.values()].map(p => p.name), users: [...r.players.values()].map(p => ({id:p.id,name:p.name}))
  }));
}
function publishAdminRooms() {
  const payload = JSON.stringify({ type: 'adminRooms', rooms: adminRoomList(), totalPlayers: [...rooms.values()].reduce((s, r) => s + r.players.size, 0) });
  for (const ws of adminSockets) if (ws.readyState === WebSocket.OPEN && ws.isAdmin) ws.send(payload);
}
function endRound(room, winner, message) {
  if (room.phase !== 'playing') return;
  room.phase = 'results';
  room.winner = winner;
  room.resultMessage = message;
  room.endsAt = 0;
  roomSend(room, 'roundEnded', { winner, message, mode: room.mode });
  broadcastRoomState(room);
}
function pick(array) { return array[Math.floor(Math.random() * array.length)]; }
function startRound(room) {
  const alivePlayers = [...room.players.values()];
  if (alivePlayers.length < 2) return false;
  const modeCounts = new Map();
  const mapCounts = new Map();
  for (const p of alivePlayers) {
    const v = p.vote || {};
    if (MODES.has(v.mode)) modeCounts.set(v.mode, (modeCounts.get(v.mode) || 0) + 1);
    if (MAPS.has(v.map)) mapCounts.set(v.map, (mapCounts.get(v.map) || 0) + 1);
  }
  const host = room.players.get(room.hostId);
  const hostVote = host && host.vote ? host.vote : {};
  const winner = (counts, fallback) => {
    if (!counts.size) return fallback;
    const max = Math.max(...counts.values());
    const tied = [...counts.entries()].filter(([, n]) => n === max).map(([v]) => v);
    return tied.includes(fallback) ? fallback : pick(tied);
  };
  room.mode = winner(modeCounts, MODES.has(hostVote.mode) ? hostVote.mode : 'hide_seek');
  room.map = winner(mapCounts, MAPS.has(hostVote.map) ? hostVote.map : 'Overgrown');
  room.phase = 'playing';
  room.paused = false;
  room.roundStartedAt = Date.now();
  const durations = { hide_seek: 150, hunt: 150, bounty: 120, lights_out: 180, sandbox: 0, ufc: 180, wwe: 180 };
  room.endsAt = durations[room.mode] ? Date.now() + durations[room.mode] * 1000 : 0;
  room.dark = room.mode === 'lights_out';
  // Lights Out begins dark. The lights only come on after the monster gets a kill.
  room.lightChangeAt = 0;
  room.hideUntil = room.mode === 'hide_seek' ? Date.now() + 18000 : 0;
  room.players.forEach(p => {
    p.x = safeNumber((Math.random() - 0.5) * 28, 0, -40, 40);
    p.y = 0;
    p.z = safeNumber((Math.random() - 0.5) * 28, 0, -40, 40);
    p.health = 100; p.alive = true; p.ready = false; p.ores = 0;
    p.role = 'survivor'; p.ammo = 1; p.hits = 0;
  });
  room.mineNodes = mapMineNodes();
  if (room.mode === 'hide_seek' || room.mode === 'hunt' || room.mode === 'bounty' || room.mode === 'lights_out') {
    const monster = pick(alivePlayers);
    monster.role = 'monster';
    room.monsterId = monster.id;
    room.bountyId = null;
    if (room.mode === 'bounty') {
      const target = pick(alivePlayers.filter(p => p.id !== monster.id));
      target.role = 'bounty';
      room.bountyId = target.id;
    }
    if (room.mode === 'lights_out') {
      const gunner = pick(alivePlayers.filter(p => p.id !== monster.id));
      gunner.role = 'gunner';
      gunner.ammo = 1;
    }
  } else {
    room.monsterId = null; room.bountyId = null;
  }
  for (const p of alivePlayers) send(p.ws, 'roundStarted', {
    mode: room.mode, map: room.map, duration: durations[room.mode], role: p.role,
    hideUntil: room.hideUntil, dark: room.dark, ammo: p.ammo || 0, x: p.x, z: p.z,
    bountyTargetName: room.bountyId ? room.players.get(room.bountyId)?.name : null,
    mineNodes: room.mineNodes.map(n => ({ id: n.id, x: n.x, z: n.z, mined: n.mined }))
  });
  broadcastRoomState(room);
  return true;
}
function removePlayer(room, playerId, reason = 'left') {
  const p = room.players.get(playerId);
  if (!p) return;
  room.players.delete(playerId);
  if (p.ws) { p.ws.roomCode = null; p.ws.playerId = null; }
  if (!room.players.size) {
    rooms.delete(room.code);
  } else {
    if (room.hostId === playerId) room.hostId = room.players.keys().next().value;
    if (room.phase === 'playing') {
      if (playerId === room.monsterId) endRound(room, 'survivors', 'The monster disconnected. Survivors win.');
      else checkRoundEnd(room);
    }
    roomSend(room, 'playerLeft', { playerId, name: p.name, reason });
    broadcastRoomState(room);
  }
  publishAdminRooms();
}
function checkRoundEnd(room) {
  if (room.phase !== 'playing' || !room.monsterId) return;
  const monster = room.players.get(room.monsterId);
  if (!monster || !monster.alive) return endRound(room, 'survivors', 'The monster has been stopped. Survivors win.');
  const aliveSurvivors = [...room.players.values()].filter(p => p.id !== room.monsterId && p.alive);
  if (room.mode === 'bounty') {
    const bounty = room.players.get(room.bountyId);
    if (!bounty || !bounty.alive) return endRound(room, 'monster', 'The bounty was caught. Monster wins.');
  } else if (aliveSurvivors.length === 0) {
    return endRound(room, 'monster', 'Everyone was caught. Monster wins.');
  }
}
function eliminate(room, player, reason) {
  if (!player || !player.alive) return;
  player.alive = false;
  roomSend(room, 'playerEliminated', { playerId: player.id, name: player.name, reason });
  checkRoundEnd(room);
}
function tickRoom(room, now) {
  if (room.phase === 'playing' && now - (room.lastPositionsAt || 0) >= 100) {
    room.lastPositionsAt = now;
    roomSend(room, 'playerPositions', { timer: room.endsAt ? Math.max(0, Math.ceil((room.endsAt-now)/1000)) : 0, dark: room.dark, paused: !!room.paused, players: [...room.players.values()].map(p => ({ id:p.id, name:p.name, level:p.level, monsterIndex:p.monsterIndex, isMonster:room.mode !== 'lights_out' && p.role === 'monster', hasGun:p.role === 'gunner', x:p.x, y:p.y, z:p.z, yaw:p.yaw, alive:p.alive, health:p.health })) });
  }
  if (room.phase !== 'playing' || room.paused) return;
  if (room.mode === 'hide_seek' || room.mode === 'hunt' || room.mode === 'bounty' || room.mode === 'lights_out') {
    const monster = room.players.get(room.monsterId);
    const canTag = room.mode !== 'hide_seek' || now >= room.hideUntil;
    const darkAllowed = room.mode !== 'lights_out' || room.dark;
    if (monster && monster.alive && canTag && darkAllowed) {
      for (const target of room.players.values()) {
        if (!target.alive || target.id === monster.id) continue;
        if (room.mode === 'bounty' && target.id !== room.bountyId) continue;
        const distance = Math.hypot(monster.x - target.x, monster.y - target.y, monster.z - target.z);
        if (distance < 1.65) {
          eliminate(room, target, room.mode === 'bounty' ? 'The bounty was captured.' : 'Caught by the monster.');
          if (room.mode === 'lights_out' && room.phase === 'playing') {
            room.lastVictim = target.name;
            room.dark = false;
            room.lightChangeAt = now + 8000;
            roomSend(room, 'lightsChanged', { dark: false, message: `LIGHTS ON — ${target.name} was killed. Hide, identify the monster, and let the gunner take their one shot.` });
          }
          break;
        }
      }
    }
    if (room.mode === 'lights_out' && !room.dark && room.lightChangeAt && now >= room.lightChangeAt) {
      room.dark = true;
      room.lightChangeAt = 0;
      roomSend(room, 'lightsChanged', { dark: true, message: 'LIGHTS OUT — RUN. The monster is hunting again.' });
      room.lastVictim = null;
    }
  }
  if (room.endsAt && now >= room.endsAt) {
    if (room.mode === 'bounty') endRound(room, 'bounty', 'Time ran out. The bounty escaped.');
    else if (room.mode === 'hide_seek' || room.mode === 'hunt' || room.mode === 'lights_out') endRound(room, 'survivors', 'Time ran out. Survivors win.');
    else if (room.mode === 'ufc' || room.mode === 'wwe') {
      const players = [...room.players.values()].filter(p => p.alive).sort((a, b) => b.health - a.health);
      endRound(room, players[0] ? players[0].id : 'draw', players[0] ? `${players[0].name} wins on points.` : 'The fight ended in a draw.');
    }
  }
}

const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, `http://${req.headers.host || 'localhost'}`).pathname);
  const requested = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const file = path.resolve(PUBLIC_DIR, requested);
  if (!file.startsWith(PUBLIC_DIR + path.sep) && file !== path.join(PUBLIC_DIR, 'index.html')) {
    res.writeHead(403); return res.end('Forbidden');
  }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    const ext = path.extname(file).toLowerCase();
    const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8', '.png': 'image/png' };
    res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
});
server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key || req.headers.upgrade?.toLowerCase() !== 'websocket') { socket.destroy(); return; }
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  const ws = new ClientWebSocket(socket);
  ws.isAdmin = false;
  ws.adminAttempts = 0;
  ws.on('message', raw => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return send(ws, 'error', { message: 'Invalid message.' }); }
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'createRoom') {
      if (ws.roomCode) return send(ws, 'error', { message: 'You are already in a room.' });
      const code = randomCode();
      const id = crypto.randomUUID();
      const level = Math.floor(safeNumber(msg.level, 1, 1, 1000));
      const monsterIndex = Math.floor(safeNumber(msg.monsterIndex, -1, -1, 9));
      const player = {
        id, ws, name: cleanName(msg.name), level, monsterIndex: monsterIndex >= 0 && level >= (monsterIndex+1)*10 ? monsterIndex : -1,
        x: 0, y: 0, z: 0, yaw: 0, ready: false, alive: true, health: 100, role: 'survivor',
        vote: { mode: 'hide_seek', map: 'Overgrown' }, ores: 0, ammo: 0, hits: 0
      };
      const room = {
        code, hostId: id, players: new Map([[id, player]]), phase: 'lobby', mode: 'hide_seek', map: 'Overgrown',
        endsAt: 0, roundStartedAt: 0, monsterId: null, bountyId: null, dark: false, paused: false, lightChangeAt: 0,
        hideUntil: 0, mineNodes: mapMineNodes(), lastVictim: null, winner: null, resultMessage: ''
      };
      rooms.set(code, room); ws.roomCode = code; ws.playerId = id;
      send(ws, 'roomJoined', { playerId: id, isHost: true, room: publicRoom(room) });
      broadcastRoomState(room);
      return;
    }
    if (msg.type === 'joinRoom') {
      if (ws.roomCode) return send(ws, 'error', { message: 'Leave your current room first.' });
      const code = String(msg.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
      const room = rooms.get(code);
      if (!room) return send(ws, 'error', { message: 'That room code was not found. Check it and try again.' });
      if (room.phase === 'playing') return send(ws, 'error', { message: 'That match is already running. Join after the round.' });
      if (room.players.size >= MAX_PLAYERS) return send(ws, 'error', { message: 'This room is full (12 players max).' });
      const id = crypto.randomUUID();
      const level = Math.floor(safeNumber(msg.level, 1, 1, 1000));
      const monsterIndex = Math.floor(safeNumber(msg.monsterIndex, -1, -1, 9));
      const player = {
        id, ws, name: cleanName(msg.name), level, monsterIndex: monsterIndex >= 0 && level >= (monsterIndex+1)*10 ? monsterIndex : -1,
        x: 0, y: 0, z: 0, yaw: 0, ready: false, alive: true, health: 100, role: 'survivor',
        vote: { mode: 'hide_seek', map: 'Overgrown' }, ores: 0, ammo: 0, hits: 0
      };
      room.players.set(id, player); ws.roomCode = code; ws.playerId = id;
      send(ws, 'roomJoined', { playerId: id, isHost: false, room: publicRoom(room) });
      roomSend(room, 'playerJoined', { name: player.name });
      broadcastRoomState(room);
      return;
    }
    if (msg.type === 'leaveRoom') {
      if (ws.roomCode && rooms.has(ws.roomCode)) removePlayer(rooms.get(ws.roomCode), ws.playerId, 'left');
      return send(ws, 'leftRoom');
    }
    if (msg.type === 'vote') {
      const room = rooms.get(ws.roomCode); const p = room && room.players.get(ws.playerId);
      if (!p || room.phase === 'playing') return;
      const mode = MODES.has(msg.mode) ? msg.mode : p.vote.mode;
      const map = MAPS.has(msg.map) ? msg.map : p.vote.map;
      p.vote = { mode, map }; p.ready = false;
      return broadcastRoomState(room);
    }
    if (msg.type === 'ready') {
      const room = rooms.get(ws.roomCode); const p = room && room.players.get(ws.playerId);
      if (!p || room.phase === 'playing') return;
      p.ready = !!msg.ready; return broadcastRoomState(room);
    }
    if (msg.type === 'startRound') {
      const room = rooms.get(ws.roomCode);
      if (!room || room.hostId !== ws.playerId) return send(ws, 'error', { message: 'Only the room host can start the match.' });
      if (room.phase === 'playing') return;
      if (!startRound(room)) return send(ws, 'error', { message: 'You need at least 2 real players to start a match.' });
      return;
    }
    if (msg.type === 'returnLobby') {
      const room = rooms.get(ws.roomCode);
      if (!room || room.hostId !== ws.playerId) return send(ws, 'error', { message: 'Only the room host can reopen the voting board.' });
      room.phase = 'lobby'; room.endsAt = 0; room.monsterId = null; room.bountyId = null; room.dark = false; room.paused = false;
      for (const p of room.players.values()) { p.alive = true; p.health = 100; p.ready = false; p.role = 'survivor'; }
      roomSend(room, 'returnedToLobby', {});
      broadcastRoomState(room);
      return;
    }
    if (msg.type === 'playerState') {
      const room = rooms.get(ws.roomCode); const p = room && room.players.get(ws.playerId);
      if (!p || room.paused || !p.alive) return;
      p.x = safeNumber(msg.x, p.x, -55, 55); p.y = safeNumber(msg.y, p.y, 0, 8);
      p.z = safeNumber(msg.z, p.z, -50, 50); p.yaw = safeNumber(msg.yaw, p.yaw, -100, 100);
      return;
    }
    if (msg.type === 'mine') {
      const room = rooms.get(ws.roomCode); const p = room && room.players.get(ws.playerId);
      if (!room || !p || room.phase !== 'playing' || room.mode !== 'sandbox') return;
      const node = room.mineNodes.find(n => n.id === Number(msg.nodeId));
      if (!node || node.mined || Math.hypot(node.x - p.x, node.z - p.z) > 3.2) return send(ws, 'mineResult', { ok: false, message: 'Move closer to an unmined crystal.' });
      node.mined = true; p.ores += 1;
      send(ws, 'mineResult', { ok: true, ores: p.ores, xp: 12, message: 'Crystal mined! +12 XP' });
      roomSend(room, 'mineChanged', { nodeId: node.id, mined: true });
      broadcastRoomState(room);
      return;
    }
    if (msg.type === 'attack') {
      const room = rooms.get(ws.roomCode); const attacker = room && room.players.get(ws.playerId);
      if (!room || !attacker || room.phase !== 'playing' || !['ufc', 'wwe'].includes(room.mode)) return;
      const now = Date.now();
      if (attacker.lastAttack && now - attacker.lastAttack < 520) return;
      attacker.lastAttack = now;
      let target = null; let best = room.mode === 'wwe' ? 2.8 : 2.35;
      for (const p of room.players.values()) {
        if (p.id === attacker.id || !p.alive) continue;
        const d = Math.hypot(p.x - attacker.x, p.y - attacker.y, p.z - attacker.z);
        if (d < best) { best = d; target = p; }
      }
      if (!target) return send(ws, 'attackResult', { hit: false, message: 'Too far away. Get closer.' });
      attacker.hits++;
      const special = room.mode === 'wwe' && (msg.move === 'finisher' || attacker.hits % 4 === 0);
      const damage = room.mode === 'ufc' ? (msg.move === 'kick' ? 20 : 13) : (special ? 30 : 10);
      target.health = Math.max(0, target.health - damage);
      const dx = target.x - attacker.x, dz = target.z - attacker.z;
      const len = Math.hypot(dx, dz) || 1;
      target.x = Math.max(-48, Math.min(48, target.x + dx / len * (special ? 2.3 : 1.1)));
      target.z = Math.max(-43, Math.min(43, target.z + dz / len * (special ? 2.3 : 1.1)));
      roomSend(room, 'fightHit', { attacker: attacker.name, targetId: target.id, damage, special, health: target.health });
      if (target.health <= 0) {
        target.alive = false;
        endRound(room, attacker.id, `${attacker.name} wins the ${room.mode.toUpperCase()} fight!`);
      } else broadcastRoomState(room);
      return send(ws, 'attackResult', { hit: true, damage, special, message: special ? 'FINISHER!' : `Hit for ${damage} damage.` });
    }
    if (msg.type === 'shoot') {
      const room = rooms.get(ws.roomCode); const gunner = room && room.players.get(ws.playerId);
      if (!room || !gunner || room.phase !== 'playing' || room.mode !== 'lights_out' || gunner.role !== 'gunner') return;
      if (room.dark) return send(ws, 'shootResult', { hit: false, message: 'You can only fire while the lights are on.' });
      if (gunner.ammo <= 0) return send(ws, 'shootResult', { hit: false, message: 'Your gun is empty.' });
      gunner.ammo--;
      const monster = room.players.get(room.monsterId);
      const target = monster && Math.hypot(monster.x - gunner.x, monster.z - gunner.z) < 14 ? monster : null;
      if (target) {
        eliminate(room, target, 'Shot by the gunner.');
        send(ws, 'shootResult', { hit: true, message: 'You hit the monster! Survivors win.' });
      } else {
        send(ws, 'shootResult', { hit: false, message: 'Missed. Your one round is gone.' });
      }
      return;
    }
    if (msg.type === 'adminLogin') {
      ws.adminAttempts++;
      if (!ADMIN_KEY) return send(ws, 'adminAuth', { ok: false, message: 'Global admin is disabled. Set ADMIN_KEY on the server first.' });
      if (ws.adminAttempts > 8) return send(ws, 'adminAuth', { ok: false, message: 'Too many attempts. Reconnect and try later.' });
      if (typeof msg.key !== 'string' || msg.key.length > 200 || msg.key !== ADMIN_KEY) return send(ws, 'adminAuth', { ok: false, message: 'Incorrect admin key.' });
      ws.isAdmin = true; adminSockets.add(ws);
      send(ws, 'adminAuth', { ok: true, message: 'Global admin connected.' });
      return publishAdminRooms();
    }
    if (msg.type === 'adminRefresh') {
      if (!ws.isAdmin) return;
      return publishAdminRooms();
    }
    if (msg.type === 'adminAction') {
      if (!ws.isAdmin) return send(ws, 'adminNotice', { message: 'Admin authentication required.' });
      const action = String(msg.action || '');
      if (action === 'announce') {
        const announcement = String(msg.message || '').replace(/[<>]/g, '').trim().slice(0, 180);
        if (!announcement) return;
        for (const room of rooms.values()) roomSend(room, 'globalAnnouncement', { message: announcement });
        return send(ws, 'adminNotice', { message: `Announcement sent to ${rooms.size} live rooms.` });
      }
      if (action === 'endAll') {
        for (const room of rooms.values()) if (room.phase === 'playing') endRound(room, 'admin', 'The round was ended by a global administrator.');
        return send(ws, 'adminNotice', { message: 'All active rounds were ended.' });
      }
      if (action === 'closeAll') {
        for (const room of rooms.values()) {
          roomSend(room, 'roomClosed', { message: 'This room was closed by a global administrator.' });
          for (const p of room.players.values()) { p.ws.roomCode = null; p.ws.playerId = null; }
        }
        rooms.clear(); publishAdminRooms();
        return send(ws, 'adminNotice', { message: 'All live rooms were closed.' });
      }
      if (action === 'kick') {
        const room = rooms.get(String(msg.code || '').toUpperCase());
        const target = room && room.players.get(String(msg.playerId || ''));
        if (!target) return send(ws, 'adminNotice', { message: 'Player or room not found.' });
        send(target.ws, 'kicked', { message: 'You were removed by a global administrator.' });
        removePlayer(room, target.id, 'admin');
        return send(ws, 'adminNotice', { message: 'Player removed.' });
      }
      if (action === 'setAllMap') {
        const map = String(msg.map || '');
        if (!MAPS.has(map)) return;
        for (const room of rooms.values()) { room.map = map; for (const p of room.players.values()) p.vote.map = map; broadcastRoomState(room); }
        return send(ws, 'adminNotice', { message: `All rooms set to ${map}.` });
      }
      if (action === 'setAllMode') {
        const mode = String(msg.mode || '');
        if (!MODES.has(mode)) return;
        for (const room of rooms.values()) {
          if (room.phase === 'playing') endRound(room, 'admin', 'The match was stopped for a global mode change.');
          room.phase = 'lobby'; room.endsAt = 0; room.monsterId = null; room.bountyId = null; room.paused = false; room.mode = mode;
          for (const p of room.players.values()) { p.vote.mode = mode; p.ready = false; p.alive = true; p.health = 100; }
          broadcastRoomState(room);
        }
        return send(ws, 'adminNotice', { message: `All rooms set to ${mode}.` });
      }
      if (action === 'pauseAll' || action === 'resumeAll') {
        const paused = action === 'pauseAll';
        for (const room of rooms.values()) { room.paused = paused; roomSend(room, 'roomPaused', { paused, message: paused ? 'A global administrator paused all matches.' : 'Matches resumed.' }); broadcastRoomState(room); }
        return send(ws, 'adminNotice', { message: paused ? 'All active rooms paused.' : 'All active rooms resumed.' });
      }
      if (action === 'resetAll') {
        for (const room of rooms.values()) {
          if (room.phase === 'playing') endRound(room, 'admin', 'Round reset by a global administrator.');
          room.phase = 'lobby'; room.endsAt = 0; room.monsterId = null; room.bountyId = null; room.paused = false;
          for (const p of room.players.values()) { p.alive = true; p.health = 100; p.ready = false; }
          broadcastRoomState(room);
        }
        return send(ws, 'adminNotice', { message: 'All rooms returned to their lobbies.' });
      }
      return send(ws, 'adminNotice', { message: 'Unknown admin action.' });
    }
  });
  ws.on('close', () => {
    if (ws.isAdmin) adminSockets.delete(ws);
    if (ws.roomCode && rooms.has(ws.roomCode)) removePlayer(rooms.get(ws.roomCode), ws.playerId, 'disconnect');
  });
});

setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) tickRoom(room, now);
}, 100);
setInterval(publishAdminRooms, 5000);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`LUCID: THE HOLLOW running at http://localhost:${PORT}`);
  console.log(`Global admin: ${ADMIN_KEY ? 'enabled' : 'disabled (set ADMIN_KEY to enable)'}`);
});
