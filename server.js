'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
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
const ADMIN_CONFIRM_KEY = process.env.ADMIN_CONFIRM_KEY || '';
const PUBLIC_DIR = path.join(__dirname, 'public');
const rooms = new Map();
const adminSockets = new Set();
const MAX_PLAYERS = 12;
const MODES = new Set(['hide_seek', 'hunt', 'bounty', 'lights_out', 'sandbox', 'solo_mines', 'ufc', 'wwe']);
const MAPS = new Set(['Overgrown', 'Ash Quarry', 'Frostline', 'Blacksite 09', 'Dune Burial', 'Cinderworks', 'Drowned Ward', 'Hollow Carnival', 'Moon Vault', 'Cathedral Ruins', 'The Mines']);
const CRYSTAL_NODES = [
  { id: 0, x: -22, z: -16 }, { id: 1, x: 18, z: -20 }, { id: 2, x: -5, z: 24 },
  { id: 3, x: 27, z: 13 }, { id: 4, x: -31, z: 12 }, { id: 5, x: 7, z: -35 },
  { id: 6, x: -12, z: 3 }, { id: 7, x: 34, z: -4 }
];
const ORE_VALUES = { stone: 8, emerald: 45, ruby: 85, gold: 110, obsidian: 220, purplegold: 1500 };
const PICKAXES = {
  stone: { price: 150, mines: ['stone', 'ruby', 'gold'] },
  diamond: { price: 1200, mines: Object.keys(ORE_VALUES) }
};
const CRUSHER_POSITION = { x: 0, z: 218 };
const COSMETICS = {
  neon_crown: { price: 3 }, void_shades: { price: 2 }, hollow_halo: { price: 5 },
  crystal_pack: { price: 4 }, gold_chain: { price: 3 }
};
const ADMIN_COSMETICS = new Set(['admin_stick', 'admin_badge', 'admin_gun']);
const CURRENCY_KEYS = new Set(['lucidCoins', 'hollowCoins', 'lucidDiamonds']);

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
function safeSecretEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}
function safeNumber(value, fallback = 0, min = -100, max = 100) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}
function mapMineNodes(mode = 'sandbox') {
  if (mode !== 'solo_mines') return CRYSTAL_NODES.map(n => ({ ...n, mined: false }));
  const nodes = [];
  const add = (x, z, ore) => nodes.push({ id: nodes.length, x, z, ore, mined: false });
  const mainOres = ['stone','emerald','stone','ruby','gold','stone','emerald','obsidian','ruby','gold','purplegold'];
  const mainZ = [-224,-198,-172,-146,-120,-94,-68,-42,-16,10,36,62,88,114,140,166,192];
  mainZ.forEach((z,i) => { add(-8, z, mainOres[i % mainOres.length]); add(8, z + 8, mainOres[(i + 3) % mainOres.length]); });
  const branchXs = [-168,-126,-84,-42,42,84,126,168];
  const branchOres = ['stone','ruby','emerald','gold','obsidian','purplegold','ruby','gold'];
  branchXs.forEach((x,i) => { add(x, -116, branchOres[i % branchOres.length]); add(x, 96, branchOres[(i + 3) % branchOres.length]); });
  return nodes;
}
function cleanMiningProfile(value) {
  const v = value && typeof value === 'object' ? value : {};
  const owned = { stone: !!v.owned?.stone, diamond: !!v.owned?.diamond };
  const activePickaxe = ['stone','diamond'].includes(v.activePickaxe) && owned[v.activePickaxe] ? v.activePickaxe : 'none';
  const inventory = {};
  for (const ore of Object.keys(ORE_VALUES)) inventory[ore] = Math.floor(safeNumber(v.inventory?.[ore], 0, 0, 100000));
  const ownedMonsters = [...new Set((Array.isArray(v.ownedMonsters) ? v.ownedMonsters : []).map(n => Math.floor(safeNumber(n, -1, 0, 9))).filter(n => n >= 0))];
  const ownedCosmetics = [...new Set((Array.isArray(v.ownedCosmetics) ? v.ownedCosmetics : []).filter(id => COSMETICS[id] || ADMIN_COSMETICS.has(id)))];
  const selectedCosmetic = (ownedCosmetics.includes(v.selectedCosmetic) ? v.selectedCosmetic : 'none');
  return {
    lucidCoins: Math.floor(safeNumber(v.lucidCoins, 250, 0, 1000000000)),
    hollowCoins: Math.floor(safeNumber(v.hollowCoins, safeNumber(v.coins, 250, 0, 1000000000), 0, 1000000000)),
    lucidDiamonds: Math.floor(safeNumber(v.lucidDiamonds, 0, 0, 1000000000)),
    activePickaxe, owned, inventory, ownedMonsters, ownedCosmetics, selectedCosmetic,
    roundsPlayed: Math.floor(safeNumber(v.roundsPlayed, 0, 0, 1000000))
  };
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
      isMonster: room.mode !== 'lights_out' && p.role === 'monster', hasGun: p.role === 'gunner', monsterIndex: p.monsterIndex, mining: p.mining
    })),
    mineNodes: room.mineNodes.map(n => ({ ...n })), worldMonsters: (room.worldMonsters || []).map(m => ({ ...m }))
  };
}
function broadcastRoomState(room) {
  roomSend(room, 'roomState', { room: publicRoom(room) });
  publishAdminRooms();
}
function adminRoomList() {
  return [...rooms.values()].map(r => ({
    code: r.code, phase: r.phase, mode: r.mode, map: r.map, players: r.players.size,
    names: [...r.players.values()].map(p => p.name), users: [...r.players.values()].map(p => ({id:p.id,name:p.name,roomCode:r.code,mining:p.mining}))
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
  for (const p of room.players.values()) {
    p.mining.lucidCoins += room.mode === 'solo_mines' ? 10 : 25;
    p.mining.roundsPlayed = (p.mining.roundsPlayed || 0) + 1;
    let diamondReward = 0;
    if (p.mining.roundsPlayed % 5 === 0) { p.mining.lucidDiamonds += 1; diamondReward = 1; }
    send(p.ws, 'currencyUpdate', { mining: p.mining, message: diamondReward ? 'Round reward: +Lucid Coins and +1 Lucid Diamond for 5 completed rounds!' : 'Round reward: Lucid Coins added!' });
  }
  broadcastRoomState(room);
}
function pick(array) { return array[Math.floor(Math.random() * array.length)]; }
function startRound(room) {
  const alivePlayers = [...room.players.values()];
  const modeCounts = new Map(), mapCounts = new Map();
  for (const p of alivePlayers) {
    const v = p.vote || {};
    if (MODES.has(v.mode)) modeCounts.set(v.mode, (modeCounts.get(v.mode) || 0) + 1);
    if (MAPS.has(v.map)) mapCounts.set(v.map, (mapCounts.get(v.map) || 0) + 1);
  }
  const host = room.players.get(room.hostId), hostVote = host && host.vote ? host.vote : {};
  const winner = (counts, fallback) => {
    if (!counts.size) return fallback;
    const max = Math.max(...counts.values());
    const tied = [...counts.entries()].filter(([, n]) => n === max).map(([v]) => v);
    return tied.includes(fallback) ? fallback : pick(tied);
  };
  const chosenMode = winner(modeCounts, MODES.has(hostVote.mode) ? hostVote.mode : 'hide_seek');
  if (chosenMode === 'solo_mines' ? alivePlayers.length !== 1 : alivePlayers.length < 2) return false;
  room.mode = chosenMode;
  room.map = room.mode === 'solo_mines' ? 'The Mines' : winner(mapCounts, MAPS.has(hostVote.map) ? hostVote.map : 'Overgrown');
  room.phase = 'playing'; room.paused = false; room.roundStartedAt = Date.now();
  const durations = { hide_seek: 150, hunt: 150, bounty: 120, lights_out: 180, sandbox: 0, solo_mines: 0, ufc: 180, wwe: 180 };
  room.endsAt = durations[room.mode] ? Date.now() + durations[room.mode] * 1000 : 0;
  room.dark = room.mode === 'lights_out'; room.lightChangeAt = 0;
  room.hideUntil = room.mode === 'hide_seek' ? Date.now() + 18000 : 0;
  room.worldMonsters = [];
  room.players.forEach(p => {
    p.x = room.mode === 'solo_mines' ? 0 : safeNumber((Math.random() - 0.5) * 28, 0, -40, 40);
    p.y = 0;
    p.z = room.mode === 'solo_mines' ? 198 : safeNumber((Math.random() - 0.5) * 28, 0, -40, 40);
    p.health = 100; p.alive = true; p.ready = false; p.ores = 0; p.adminZone = false; p.adminReturn = null;
    p.role = 'survivor'; p.ammo = 1; p.hits = 0;
  });
  room.mineNodes = mapMineNodes(room.mode); room.monsterId = null; room.bountyId = null;
  if (room.mode === 'hide_seek' || room.mode === 'hunt' || room.mode === 'bounty' || room.mode === 'lights_out') {
    const monster = pick(alivePlayers); monster.role = 'monster'; room.monsterId = monster.id;
    if (room.mode === 'bounty') { const target = pick(alivePlayers.filter(p => p.id !== monster.id)); target.role = 'bounty'; room.bountyId = target.id; }
    if (room.mode === 'lights_out') { const gunner = pick(alivePlayers.filter(p => p.id !== monster.id)); gunner.role = 'gunner'; gunner.ammo = 1; }
  } else if (room.mode === 'solo_mines') {
    room.worldMonsters = [
      { id: 'mine-stalker-1', name: 'TUNNEL STALKER', monsterIndex: 0, x: -18, y: 0, z: -72, yaw: 0, alive: true, speed: 2.6, lastAttack: 0 },
      { id: 'mine-stalker-2', name: 'THE DEEP ONE', monsterIndex: 5, x: 18, y: 0, z: -186, yaw: Math.PI, alive: true, speed: 3.15, lastAttack: 0 }
    ];
  }
  for (const p of alivePlayers) send(p.ws, 'roundStarted', {
    mode: room.mode, map: room.map, duration: durations[room.mode], role: p.role,
    hideUntil: room.hideUntil, dark: room.dark, ammo: p.ammo || 0, x: p.x, z: p.z, health: p.health,
    bountyTargetName: room.bountyId ? room.players.get(room.bountyId)?.name : null,
    mineNodes: room.mineNodes.map(n => ({ ...n })), worldMonsters: room.worldMonsters.map(m => ({ ...m })), mining: p.mining
  });
  broadcastRoomState(room); return true;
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
    roomSend(room, 'playerPositions', { timer: room.endsAt ? Math.max(0, Math.ceil((room.endsAt-now)/1000)) : 0, dark: room.dark, paused: !!room.paused, players: [...room.players.values()].map(p => ({ id:p.id, name:p.name, level:p.level, monsterIndex:p.monsterIndex, isMonster:room.mode !== 'lights_out' && p.role === 'monster', hasGun:p.role === 'gunner', x:p.x, y:p.y, z:p.z, yaw:p.yaw, alive:p.alive, health:p.health })), worldMonsters: (room.worldMonsters || []).map(m => ({ id:m.id, name:m.name, monsterIndex:m.monsterIndex, x:m.x, y:m.y, z:m.z, yaw:m.yaw, alive:m.alive })) });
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
  if (room.mode === 'solo_mines' && room.worldMonsters?.length) {
    const target = [...room.players.values()].find(p => p.alive);
    if (target && !target.adminZone) {
      const step = Math.min(0.1, Math.max(0.01, (now - (room.monsterAiAt || (now - 100))) / 1000));
      room.monsterAiAt = now;
      for (const monster of room.worldMonsters) {
        if (!monster.alive) continue;
        const dx = target.x - monster.x, dz = target.z - monster.z, distance = Math.hypot(dx, dz) || 1;
        monster.yaw = Math.atan2(dx, dz);
        if (distance > 1.9) { const move = monster.speed * step; monster.x += dx / distance * move; monster.z += dz / distance * move; }
        else if (now - monster.lastAttack > 1450) {
          monster.lastAttack = now; target.health = Math.max(0, target.health - 18);
          send(target.ws, 'playerDamaged', { health: target.health, damage: 18, monster: monster.name, message: monster.name + ' hit you!' });
          broadcastRoomState(room);
          if (target.health <= 0) { target.alive = false; endRound(room, 'monsters', 'The cave monsters caught you. Your expedition is over.'); break; }
        }
      }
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

// Cache static files in memory, use validators, and compress large HTML/JS/CSS responses.
const staticFileCache = new Map();
const MIME_TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const COMPRESSIBLE = /^(text\/|application\/(javascript|json|manifest\+json))/;
const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch { res.writeHead(400); return res.end('Bad request'); }
  const requested = pathname === '/' ? 'index.html' : pathname.replace(/^\\/+/, '');
  const file = path.resolve(PUBLIC_DIR, requested);
  if (!file.startsWith(PUBLIC_DIR + path.sep) && file !== path.join(PUBLIC_DIR, 'index.html')) { res.writeHead(403); return res.end('Forbidden'); }
  let cached = staticFileCache.get(file);
  const serve = (entry) => {
    const ext = path.extname(file).toLowerCase();
    const headers = { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream', 'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300', 'ETag': entry.etag, 'Vary': 'Accept-Encoding' };
    if (req.headers['if-none-match'] === entry.etag) { res.writeHead(304, headers); return res.end(); }
    if (req.method === 'HEAD') { res.writeHead(200, { ...headers, 'Content-Length': entry.data.length }); return res.end(); }
    const acceptsGzip = /\\bgzip\\b/.test(req.headers['accept-encoding'] || '');
    if (acceptsGzip && COMPRESSIBLE.test(headers['Content-Type'])) {
      res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip' });
      return zlib.gzip(entry.data, { level: zlib.constants.Z_BEST_SPEED }, (err, body) => { if (err) { if (!res.headersSent) res.writeHead(500); return res.end(); } res.end(body); });
    }
    res.writeHead(200, { ...headers, 'Content-Length': entry.data.length }); res.end(entry.data);
  };
  if (cached) return serve(cached);
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Cache-Control': 'no-store' }); return res.end('Not found'); }
    const etag = '"' + crypto.createHash('sha1').update(data).digest('hex') + '"';
    cached = { data, etag }; staticFileCache.set(file, cached); serve(cached);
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

    if (msg.type === 'adminVent') {
      const room = rooms.get(ws.roomCode), p = room && room.players.get(ws.playerId);
      if (!ws.isAdmin) return send(ws, 'adminVentResult', { ok: false, message: 'Admin authentication required. The vent stays locked.' });
      if (!room || !p) return send(ws, 'adminVentResult', { ok: false, message: 'Join a room first.' });
      if (!p.adminZone) {
        p.adminReturn = { x: p.x, y: p.y, z: p.z };
        p.adminZone = true;
        const x = room.map === 'The Mines' ? 165 : 112;
        const z = room.map === 'The Mines' ? 165 : 112;
        p.x = x; p.y = 0; p.z = z;
        send(ws, 'adminVentResult', { ok: true, inside: true, x, y: 0, z, message: 'MOD VENT OPEN — admin-only area entered.' });
      } else {
        const back = p.adminReturn || { x: 0, y: 0, z: 0 };
        p.adminZone = false; p.adminReturn = null;
        p.x = back.x; p.y = back.y; p.z = back.z;
        send(ws, 'adminVentResult', { ok: true, inside: false, x: p.x, y: p.y, z: p.z, message: 'Returned to the main map.' });
      }
      roomSend(room, 'playerPositions', { timer: 0, dark: room.dark, paused: !!room.paused, players: [...room.players.values()].map(q => ({ id:q.id, name:q.name, level:q.level, monsterIndex:q.monsterIndex, isMonster:room.mode !== 'lights_out' && q.role === 'monster', hasGun:q.role === 'gunner', x:q.x, y:q.y, z:q.z, yaw:q.yaw, alive:q.alive, health:q.health })), worldMonsters: (room.worldMonsters || []).map(m => ({ id:m.id, name:m.name, monsterIndex:m.monsterIndex, x:m.x, y:m.y, z:m.z, yaw:m.yaw, alive:m.alive })) });
      return;
    }
    if (msg.type === 'createRoom') {
      if (ws.roomCode) return send(ws, 'error', { message: 'You are already in a room.' });
      const code = randomCode();
      const id = crypto.randomUUID();
      const level = Math.floor(safeNumber(msg.level, 1, 1, 1000));
      const monsterIndex = Math.floor(safeNumber(msg.monsterIndex, -1, -1, 9));
      const player = {
        id, ws, name: cleanName(msg.name), level, monsterIndex: monsterIndex >= 0 && (level >= (monsterIndex+1)*10 || (Array.isArray(msg.mining?.ownedMonsters) && msg.mining.ownedMonsters.includes(monsterIndex))) ? monsterIndex : -1,
        x: 0, y: 0, z: 0, yaw: 0, ready: false, alive: true, health: 100, role: 'survivor',
        vote: { mode: MODES.has(msg.mode) ? msg.mode : 'hide_seek', map: msg.mode === 'solo_mines' ? 'The Mines' : 'Overgrown' }, ores: 0, mining: cleanMiningProfile(msg.mining), ammo: 0, hits: 0
      };
      const room = {
        code, hostId: id, players: new Map([[id, player]]), phase: 'lobby', mode: MODES.has(msg.mode) ? msg.mode : 'hide_seek', map: msg.mode === 'solo_mines' ? 'The Mines' : 'Overgrown',
        endsAt: 0, roundStartedAt: 0, monsterId: null, bountyId: null, dark: false, paused: false, lightChangeAt: 0,
        hideUntil: 0, mineNodes: mapMineNodes('sandbox'), worldMonsters: [], lastVictim: null, winner: null, resultMessage: ''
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
        vote: { mode: 'hide_seek', map: 'Overgrown' }, ores: 0, mining: cleanMiningProfile(msg.mining), ammo: 0, hits: 0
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
      room.phase = 'lobby'; room.endsAt = 0; room.monsterId = null; room.bountyId = null; room.dark = false; room.paused = false; room.worldMonsters = []; room.mineNodes = mapMineNodes('sandbox');
      for (const p of room.players.values()) { p.alive = true; p.health = 100; p.ready = false; p.role = 'survivor'; p.adminZone = false; p.adminReturn = null; }
      roomSend(room, 'returnedToLobby', {});
      broadcastRoomState(room);
      return;
    }
    if (msg.type === 'playerState') {
      const room = rooms.get(ws.roomCode); const p = room && room.players.get(ws.playerId);
      if (!p || room.paused || !p.alive) return;
      const cave = room.mode === 'solo_mines';
      const bound = p.adminZone ? 190 : cave ? 196 : 55;
      const depth = p.adminZone ? 190 : cave ? 246 : 50;
      p.x = safeNumber(msg.x, p.x, -bound, bound); p.y = safeNumber(msg.y, p.y, 0, 8);
      p.z = safeNumber(msg.z, p.z, -depth, depth); p.yaw = safeNumber(msg.yaw, p.yaw, -100, 100);
      return;
    }
    if (msg.type === 'mine') {
      const room = rooms.get(ws.roomCode); const p = room && room.players.get(ws.playerId);
      if (!room || !p || room.phase !== 'playing') return;
      if (room.mode === 'sandbox') {
        const node = room.mineNodes.find(n => n.id === Number(msg.nodeId));
        if (!node || node.mined || Math.hypot(node.x - p.x, node.z - p.z) > 3.2) return send(ws, 'mineResult', { ok: false, message: 'Move closer to an unmined crystal.' });
        node.mined = true; p.ores += 1;
        send(ws, 'mineResult', { ok: true, ores: p.ores, xp: 12, message: 'Crystal mined! +12 XP' });
        roomSend(room, 'mineChanged', { nodeId: node.id, mined: true }); broadcastRoomState(room); return;
      }
      if (room.mode !== 'solo_mines') return;
      const node = room.mineNodes.find(n => n.id === Number(msg.nodeId));
      if (!node || node.mined || Math.hypot(node.x - p.x, node.z - p.z) > 5.2) return send(ws, 'mineResult', { ok: false, message: 'Move closer to an untouched ore deposit.' });
      const tool = PICKAXES[p.mining.activePickaxe];
      if (!tool || !p.mining.owned[p.mining.activePickaxe]) return send(ws, 'mineResult', { ok: false, message: 'Buy and equip a pickaxe at the entrance shop first.' });
      if (!tool.mines.includes(node.ore)) return send(ws, 'mineResult', { ok: false, message: 'Your Stone Pickaxe cannot mine this ore. You need a Diamond Pickaxe.' });
      node.mined = true; p.mining.inventory[node.ore] = (p.mining.inventory[node.ore] || 0) + 1;
      send(ws, 'mineResult', { ok: true, ore: node.ore, xp: 18, message: node.ore.toUpperCase() + ' mined!', mining: p.mining });
      roomSend(room, 'mineChanged', { nodeId: node.id, mined: true }); broadcastRoomState(room); return;
    }
    if (msg.type === 'buyMonster') {
      const room = rooms.get(ws.roomCode), p = room && room.players.get(ws.playerId);
      const index = Math.floor(safeNumber(msg.monsterIndex, -1, 0, 9));
      if (!p || index < 0) return send(ws, 'miningUpdate', { ok: false, message: 'Choose a valid monster.' });
      if (p.mining.ownedMonsters.includes(index)) return send(ws, 'miningUpdate', { ok: false, message: 'You already own this monster.', mining: p.mining });
      const price = index + 1;
      if (p.mining.lucidDiamonds < price) return send(ws, 'miningUpdate', { ok: false, message: 'You need ' + (price - p.mining.lucidDiamonds) + ' more Lucid Diamonds.', mining: p.mining });
      p.mining.lucidDiamonds -= price; p.mining.ownedMonsters.push(index);
      send(ws, 'miningUpdate', { ok: true, message: 'Monster unlocked with Lucid Diamonds!', mining: p.mining, selectedMonster: index });
      broadcastRoomState(room); return;
    }
    if (msg.type === 'buyCosmetic') {
      const room = rooms.get(ws.roomCode), p = room && room.players.get(ws.playerId), id = String(msg.cosmetic || '');
      if (!p || !COSMETICS[id]) return send(ws, 'miningUpdate', { ok: false, message: 'Unknown cosmetic.' });
      if (p.mining.ownedCosmetics.includes(id)) return send(ws, 'miningUpdate', { ok: false, message: 'You already own this cosmetic.', mining: p.mining });
      const price = COSMETICS[id].price;
      if (p.mining.lucidDiamonds < price) return send(ws, 'miningUpdate', { ok: false, message: 'You need ' + (price - p.mining.lucidDiamonds) + ' more Lucid Diamonds.', mining: p.mining });
      p.mining.lucidDiamonds -= price; p.mining.ownedCosmetics.push(id);
      p.mining.selectedCosmetic = id;
      send(ws, 'miningUpdate', { ok: true, message: 'Cosmetic unlocked and equipped!', mining: p.mining });
      broadcastRoomState(room); return;
    }
    if (msg.type === 'equipCosmetic') {
      const room = rooms.get(ws.roomCode), p = room && room.players.get(ws.playerId), id = String(msg.cosmetic || 'none');
      if (!p || (id !== 'none' && !p.mining.ownedCosmetics.includes(id))) return send(ws, 'miningUpdate', { ok: false, message: 'You do not own that cosmetic.', mining: p?.mining });
      p.mining.selectedCosmetic = id;
      send(ws, 'miningUpdate', { ok: true, message: id === 'none' ? 'Cosmetic unequipped.' : 'Cosmetic equipped!', mining: p.mining });
      broadcastRoomState(room); return;
    }
    if (msg.type === 'buyPickaxe') {
      const room = rooms.get(ws.roomCode), p = room && room.players.get(ws.playerId), id = String(msg.pickaxe || '');
      if (!room || !p || room.mode !== 'solo_mines') return send(ws, 'miningUpdate', { ok: false, message: 'Enter Solo Mines to use the mining shop.' });
      if (!PICKAXES[id]) return send(ws, 'miningUpdate', { ok: false, message: 'Unknown pickaxe.' });
      if (p.mining.owned[id]) return send(ws, 'miningUpdate', { ok: false, message: 'You already own that pickaxe.', mining: p.mining });
      if (Math.hypot(p.x, p.z - 188) > 24) return send(ws, 'miningUpdate', { ok: false, message: 'Walk to the Pickaxe Shop at the cave entrance first.', mining: p.mining });
      const price = PICKAXES[id].price;
      if (p.mining.hollowCoins < price) return send(ws, 'miningUpdate', { ok: false, message: 'You need ' + (price - p.mining.hollowCoins) + ' more coins.', mining: p.mining });
      p.mining.hollowCoins -= price; p.mining.owned[id] = true; p.mining.activePickaxe = id;
      send(ws, 'miningUpdate', { ok: true, message: (id === 'stone' ? 'Stone' : 'Diamond') + ' Pickaxe purchased and equipped!', mining: p.mining });
      broadcastRoomState(room); return;
    }
    if (msg.type === 'equipPickaxe') {
      const room = rooms.get(ws.roomCode), p = room && room.players.get(ws.playerId), id = String(msg.pickaxe || '');
      if (!room || !p || room.mode !== 'solo_mines' || !PICKAXES[id] || !p.mining.owned[id]) return send(ws, 'miningUpdate', { ok: false, message: 'You do not own that pickaxe.', mining: p?.mining });
      p.mining.activePickaxe = id;
      send(ws, 'miningUpdate', { ok: true, message: (id === 'stone' ? 'Stone' : 'Diamond') + ' Pickaxe equipped.', mining: p.mining });
      broadcastRoomState(room); return;
    }
    if (msg.type === 'sellOres') {
      const room = rooms.get(ws.roomCode), p = room && room.players.get(ws.playerId);
      if (!room || !p || room.phase !== 'playing' || room.mode !== 'solo_mines') return send(ws, 'sellResult', { ok: false, message: 'Open the crusher during a Solo Mines run.' });
      if (Math.hypot(p.x - CRUSHER_POSITION.x, p.z - CRUSHER_POSITION.z) > 12) return send(ws, 'sellResult', { ok: false, message: 'Walk to the Ore Crusher at the cave entrance to sell.' });
      let total = 0, count = 0;
      for (const [ore, amount] of Object.entries(p.mining.inventory)) { total += (ORE_VALUES[ore] || 0) * amount; count += amount; p.mining.inventory[ore] = 0; }
      if (!count) return send(ws, 'sellResult', { ok: false, message: 'Your bag is empty. Mine some ores first.', mining: p.mining });
      p.mining.hollowCoins += total;
      send(ws, 'sellResult', { ok: true, total, count, mining: p.mining, message: 'Crusher sold ' + count + ' ores for ' + total.toLocaleString('en-US') + ' Hollow Coins!' });
      broadcastRoomState(room); return;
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
      if (!safeSecretEqual(msg.key, ADMIN_KEY)) return send(ws, 'adminAuth', { ok: false, message: 'Incorrect first admin key.' });
      if (!ADMIN_CONFIRM_KEY) return send(ws, 'adminAuth', { ok: false, message: 'The second admin key is not configured. Add ADMIN_CONFIRM_KEY in Railway Variables.' });
      ws.adminPendingConfirm = true;
      return send(ws, 'adminAuth', { ok: false, pending: true, message: 'First check passed. Enter your separate ADMIN_CONFIRM_KEY to unlock admin.' });
    }
    if (msg.type === 'adminConfirm') {
      if (!ws.adminPendingConfirm || !ADMIN_CONFIRM_KEY) return send(ws, 'adminAuth', { ok: false, message: 'Start admin authentication again.' });
      ws.adminConfirmAttempts = (ws.adminConfirmAttempts || 0) + 1;
      if (ws.adminConfirmAttempts > 5) { ws.adminPendingConfirm = false; return send(ws, 'adminAuth', { ok: false, message: 'Too many confirmation attempts. Reconnect and try again.' }); }
      if (!safeSecretEqual(msg.confirmKey, ADMIN_CONFIRM_KEY)) return send(ws, 'adminAuth', { ok: false, pending: true, message: 'Second confirmation key incorrect.' });
      ws.adminPendingConfirm = false; ws.isAdmin = true; adminSockets.add(ws);
      send(ws, 'adminAuth', { ok: true, message: 'Two-step global admin confirmed.' });
      return publishAdminRooms();
    }
    if (msg.type === 'adminRefresh') {
      if (!ws.isAdmin) return;
      return publishAdminRooms();
    }
    if (msg.type === 'adminAction') {
      if (!ws.isAdmin) return send(ws, 'adminNotice', { message: 'Admin authentication required.' });
      const action = String(msg.action || '');
      if (action === 'grantCurrency') {
        const code = String(msg.code || '').toUpperCase();
        const room = rooms.get(code);
        const target = room && room.players.get(String(msg.playerId || ''));
        const currency = String(msg.currency || '');
        const amount = Math.floor(safeNumber(msg.amount, 0, 0, 1000000000));
        if (!target || !CURRENCY_KEYS.has(currency) || amount <= 0) return send(ws, 'adminNotice', { message: 'Choose a player, currency and positive amount.' });
        target.mining[currency] = Math.min(1000000000, target.mining[currency] + amount);
        send(target.ws, 'currencyUpdate', { mining: target.mining, message: 'An administrator added ' + amount.toLocaleString('en-US') + ' ' + currency + '.' });
        broadcastRoomState(room);
        return send(ws, 'adminNotice', { message: 'Granted ' + amount.toLocaleString('en-US') + ' ' + currency + ' to ' + target.name + '.' });
      }
      if (action === 'grantCosmetic') {
        const code = String(msg.code || '').toUpperCase();
        const room = rooms.get(code);
        const target = room && room.players.get(String(msg.playerId || ''));
        const cosmetic = String(msg.cosmetic || '');
        if (!target || !ADMIN_COSMETICS.has(cosmetic)) return send(ws, 'adminNotice', { message: 'Choose a player and a valid admin cosmetic.' });
        if (!target.mining.ownedCosmetics.includes(cosmetic)) target.mining.ownedCosmetics.push(cosmetic);
        target.mining.selectedCosmetic = cosmetic;
        send(target.ws, 'currencyUpdate', { mining: target.mining, message: 'Admin cosmetic unlocked: ' + cosmetic.replace('admin_', '').replace('_', ' ') + '.' });
        broadcastRoomState(room);
        return send(ws, 'adminNotice', { message: 'Granted ' + cosmetic + ' to ' + target.name + '.' });
      }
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
