'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pipeline } = require('stream');

const Rules = require('./js/rules.js');
const AI = require('./js/ai.js');
const SharedConfig = require('./js/firebase-config.js');

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = __dirname;
const DATA_DIR = path.join(ROOT_DIR, 'data');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');

let gameConfig = loadGameConfig();

function loadGameConfig() {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
      return SharedConfig.mergeConfig(raw);
    }
  } catch (err) {
    console.warn('Could not read data/config.json, using defaults:', err.message);
  }
  return SharedConfig.cloneDefaults();
}

function saveGameConfig(nextCfg) {
  const merged = SharedConfig.mergeConfig(nextCfg);
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(merged, null, 2), 'utf8');
  gameConfig = merged;
  return merged;
}

async function verifyFirebaseIdToken(idToken) {
  if (!idToken) return null;
  const apiKey = SharedConfig.FIREBASE_CONFIG.apiKey;
  const url = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken }),
    signal: AbortSignal.timeout(10000)
  });
  if (!res.ok) return null;
  const data = await res.json();
  if (!data || !Array.isArray(data.users) || data.users.length === 0) return null;
  const user = data.users[0];
  return {
    uid: user.localId,
    email: (user.email || '').toLowerCase(),
    emailVerified: Boolean(user.emailVerified),
    displayName: user.displayName || ''
  };
}

// Gọi sau verifyFirebaseIdToken (token đã được Google xác nhận hợp lệ).
function getSignInProvider(idToken) {
  try {
    const payload = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString('utf8'));
    return (payload.firebase && payload.firebase.sign_in_provider) || '';
  } catch (_) {
    return '';
  }
}

// Đọc thử ADMIN_CHECK_PATH bằng chính token của người dùng; Firestore Rules quyết định.
// Được phép đọc thì Firestore trả 200 hoặc 404 (chưa có document). Lỗi khác là không có quyền.
async function isAdminUser(user, idToken) {
  if (!user.email || !user.emailVerified) return false;
  if (getSignInProvider(idToken) !== 'google.com') return false;
  const { projectId } = SharedConfig.FIREBASE_CONFIG;
  const url =
    `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/` +
    SharedConfig.ADMIN_CHECK_PATH;
  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
      signal: AbortSignal.timeout(10000)
    });
    if (res.ok) return true;
    if (res.status !== 404) return false;
    const body = await res.json();
    return String((body.error && body.error.message) || '').startsWith('Document ');
  } catch (_) {
    return false;
  }
}

function readJsonBody(req, limitBytes) {
  return new Promise((resolve, reject) => {
    let body = '';
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > (limitBytes || 2 * 1024 * 1024)) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      body += chunk.toString('utf8');
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

const DEFAULT_BOT_NAMES = ['Út Miền Tây', 'Hai Lúa', 'Tư Bến Tre', 'Ba Cần Thơ', 'Năm Vĩnh Long', 'Sáu Đồng Tháp'];
const BOT_AVATARS = ['🛶', '🌾', '🥥', '🌸', '🌙', '🎣'];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8'
};

// =========================================================
// Minimal RFC-6455 WebSocket helpers (zero dependencies)
// =========================================================
function encodeWsFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81; // FIN + text
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function encodeWsPong(payload) {
  const data = payload || Buffer.alloc(0);
  const header = Buffer.from([0x8a, Math.min(data.length, 125)]);
  return Buffer.concat([header, data.subarray(0, 125)]);
}

function parseWsFrames(buffer, onMessage, onPing, onClose) {
  let offset = 0;
  while (offset + 2 <= buffer.length) {
    const b0 = buffer[offset];
    const b1 = buffer[offset + 1];
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let payloadLen = b1 & 0x7f;
    let cursor = offset + 2;

    if (payloadLen === 126) {
      if (cursor + 2 > buffer.length) break;
      payloadLen = buffer.readUInt16BE(cursor);
      cursor += 2;
    } else if (payloadLen === 127) {
      if (cursor + 8 > buffer.length) break;
      const big = buffer.readBigUInt64BE(cursor);
      if (big > BigInt(1024 * 1024)) {
        onClose();
        return Buffer.alloc(0);
      }
      payloadLen = Number(big);
      cursor += 8;
    }

    const maskLen = masked ? 4 : 0;
    if (cursor + maskLen + payloadLen > buffer.length) break;

    let payload;
    if (masked) {
      const mask = buffer.subarray(cursor, cursor + 4);
      cursor += 4;
      payload = Buffer.alloc(payloadLen);
      for (let i = 0; i < payloadLen; i++) {
        payload[i] = buffer[cursor + i] ^ mask[i % 4];
      }
    } else {
      payload = buffer.subarray(cursor, cursor + payloadLen);
    }

    offset = cursor + payloadLen;

    if (opcode === 0x8) {
      onClose();
      return Buffer.alloc(0);
    }
    if (opcode === 0x9) {
      onPing(payload);
    } else if (opcode === 0x1) {
      onMessage(payload.toString('utf8'));
    }
  }
  return buffer.subarray(offset);
}

// =========================================================
// Room & Game State Management
// =========================================================
const clients = new Map(); // clientId -> { id, socket, roomCode, name, avatar }
const rooms = new Map(); // roomCode -> Room

function randomCode(len) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < len; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function sendToClient(client, msgObj) {
  if (!client || !client.socket || client.socket.destroyed) return;
  try {
    client.socket.write(encodeWsFrame(JSON.stringify(msgObj)));
  } catch (_) {}
}

function pickBotProfile(usedNames) {
  const botNames = (gameConfig.botNames && gameConfig.botNames.length > 0) ? gameConfig.botNames : DEFAULT_BOT_NAMES;
  for (let i = 0; i < botNames.length; i++) {
    if (!usedNames.has(botNames[i])) {
      return { name: botNames[i], avatar: BOT_AVATARS[i % BOT_AVATARS.length] };
    }
  }
  const n = Math.floor(Math.random() * 90 + 10);
  return { name: `Máy ${n}`, avatar: '🤖' };
}

function createRoomRecord(hostClient, options) {
  let code = randomCode(6);
  while (rooms.has(code)) code = randomCode(6);
  const rules = Object.assign(
    {
      allowChop: gameConfig.defaultRules.allowChop !== false,
      allowInstantWin: gameConfig.defaultRules.allowInstantWin !== false,
      require3SFirstGame: gameConfig.defaultRules.require3SFirstGame !== false
    },
    (options && options.rules) || {}
  );
  const room = {
    code,
    title: String((options && options.title) || `Bàn của ${hostClient.name}`).slice(0, 32),
    hostId: hostClient.id,
    vsAI: Boolean(options && options.vsAI), // bàn "Chơi với máy"
    phase: 'lobby', // 'lobby' | 'playing' | 'ended'
    roundNumber: 0,
    lastWinnerSeat: null,
    rules,
    seats: [
      {
        seatIndex: 0,
        playerId: hostClient.id,
        name: hostClient.name,
        avatar: hostClient.avatar || '🧑',
        styleId: hostClient.styleId,
        isBot: false,
        connected: true,
        score: 0,
        hand: [],
        passed: false,
        finishRank: null,
        lastActionText: ''
      },
      null,
      null,
      null
    ],
    game: null,
    botTimer: null,
    createdAt: Date.now()
  };
  rooms.set(code, room);
  hostClient.roomCode = code;
  return room;
}

function buildPublicRoomState(room, viewerClientId) {
  const viewerSeatIndex = room.seats.findIndex((s) => s && s.playerId === viewerClientId);
  const seats = room.seats.map((seat, idx) => {
    if (!seat) return null;
    const revealAll = room.phase === 'ended';
    const isSelf = seat.playerId === viewerClientId;
    return {
      seatIndex: idx,
      playerId: seat.playerId,
      name: seat.name,
      avatar: seat.avatar,
      styleId: seat.styleId,
      isBot: seat.isBot,
      connected: seat.connected,
      score: seat.score,
      cardCount: seat.hand.length,
      hand: isSelf || revealAll ? seat.hand : undefined,
      passed: seat.passed,
      finishRank: seat.finishRank,
      lastActionText: seat.lastActionText
    };
  });

  return {
    code: room.code,
    title: room.title,
    hostId: room.hostId,
    phase: room.phase,
    roundNumber: room.roundNumber,
    rules: room.rules,
    vsAI: room.vsAI,
    viewerSeatIndex,
    seats,
    game: room.game
      ? {
          currentTurn: room.game.currentTurn,
          // Gửi số ms còn lại để không lệ thuộc đồng hồ của từng máy
          turnLeftMs: room.turnDeadline ? Math.max(0, room.turnDeadline - Date.now()) : null,
          tableCombo: room.game.tableCombo,
          tableOwner: room.game.tableOwner,
          shownCombo: room.game.shownCombo,
          shownOwner: room.game.shownOwner,
          mustInclude3S: room.game.mustInclude3S,
          lastEvent: room.game.lastEvent,
          chopChainCount: room.game.chopChainCount,
          finishedOrder: room.game.finishedOrder,
          results: room.game.results,
          instantWin: room.game.instantWin,
          cutInSeat: room.game.cutInSeat,
          chopSettle: room.game.chopSettle
        }
      : null
  };
}

// Mỗi người có 30 giây cho một lượt, quá giờ xem như bỏ lượt
const TURN_MS = 30000;

function clearTurnTimer(room) {
  clearTimeout(room.turnTimer);
  room.turnTimer = null;
  room.turnKey = '';
  room.turnDeadline = 0;
}

// Gọi mỗi lần gửi trạng thái; chỉ đếm lại từ đầu khi sang lượt mới (máy không cần đếm)
function armTurnTimer(room) {
  const g = room.game;
  const seat = g && room.seats[g.currentTurn];
  if (room.phase !== 'playing' || !seat || seat.isBot) {
    clearTurnTimer(room);
    return;
  }
  const key = `${room.roundNumber}:${g.currentTurn}:${g.lastEvent.ts}`;
  if (key === room.turnKey) return;
  clearTurnTimer(room);
  room.turnKey = key;
  // Chưa tính giờ trong lúc chia bài / chiếu hiệu ứng
  const wait = Math.max(g.lastEvent.kind === 'deal' ? 3000 : bannerDelay(room), (g.fxUntil || 0) - Date.now(), 0);
  room.turnDeadline = Date.now() + wait + TURN_MS;
  room.turnTimer = setTimeout(() => {
    try {
      handleTurnTimeout(room, key);
    } catch (err) {
      console.error('Lỗi hết giờ lượt:', err);
    }
  }, wait + TURN_MS);
}

function handleTurnTimeout(room, key) {
  if (rooms.get(room.code) !== room || room.phase !== 'playing' || room.turnKey !== key) return;
  const g = room.game;
  const idx = g.currentTurn;
  if (g.tableCombo) {
    applyPass(room, idx);
    return;
  }
  // Đang cầm cái mà hết giờ: mất lượt, người kế tiếp được đánh tự do
  g.mustInclude3S = false;
  resetTrickForLeader(room, findNextTurnSeat(room, idx, true));
  room.seats[idx].lastActionText = 'Bỏ lượt';
  g.lastEvent = { kind: 'pass', seatIndex: idx, text: `${room.seats[idx].name} hết giờ, bỏ lượt`, ts: Date.now() };
  broadcastRoom(room);
  scheduleBotIfNeeded(room);
}

function broadcastRoom(room) {
  armTurnTimer(room);
  for (const seat of room.seats) {
    if (seat && !seat.isBot) {
      const client = clients.get(seat.playerId);
      if (client) {
        sendToClient(client, {
          type: 'room_state',
          state: buildPublicRoomState(room, client.id)
        });
      }
    }
  }
}

function clearBotTimer(room) {
  if (room.botTimer) {
    clearTimeout(room.botTimer);
    room.botTimer = null;
  }
}

function fillEmptySeatsWithBots(room) {
  const used = new Set(room.seats.filter(Boolean).map((s) => s.name));
  for (let i = 0; i < 4; i++) {
    if (!room.seats[i]) {
      const prof = pickBotProfile(used);
      used.add(prof.name);
      room.seats[i] = {
        seatIndex: i,
        playerId: `bot_${room.code}_${i}_${Math.floor(Math.random() * 9999)}`,
        name: prof.name,
        avatar: prof.avatar,
        isBot: true,
        connected: true,
        score: 0,
        hand: [],
        passed: false,
        finishRank: null,
        lastActionText: ''
      };
    }
  }
}

function occupiedSeats(room) {
  return [0, 1, 2, 3].filter((i) => room.seats[i]);
}

function pickStarter(room, hands, occupied, isFirstGame) {
  if (isFirstGame && room.rules.require3SFirstGame) {
    const holder = hands.findIndex((h) => h.some((c) => c.rank === 0 && c.suit === 0));
    if (holder >= 0) return { starter: holder, mustInclude3S: true };
    // Không ai được chia 3♠ (bàn 2–3 người): người giữ lá nhỏ nhất đi trước
    const lowest = (i) => Math.min(...hands[i].map((c) => c.value));
    return { starter: occupied.reduce((a, i) => (lowest(i) < lowest(a) ? i : a)), mustInclude3S: false };
  }
  if (room.lastWinnerSeat !== null && room.seats[room.lastWinnerSeat]) {
    return { starter: room.lastWinnerSeat, mustInclude3S: false };
  }
  return { starter: occupied[Math.floor(Math.random() * occupied.length)], mustInclude3S: false };
}

function startGameInRoom(room) {
  const occupied = occupiedSeats(room);
  if (occupied.length < 2) return;
  clearBotTimer(room);

  room.roundNumber += 1;
  room.phase = 'playing';

  const isFirstGame = room.roundNumber === 1;
  const deck = Rules.shuffleDeck(Rules.createDeck());
  const hands = [[], [], [], []];
  for (let i = 0; i < occupied.length * 13; i++) {
    hands[occupied[i % occupied.length]].push(deck[i]);
  }

  for (const i of occupied) {
    const seat = room.seats[i];
    seat.hand = Rules.sortByValue(hands[i]);
    seat.passed = false;
    seat.cutInDeclined = null;
    seat.finishRank = null;
    seat.ngop = false;
    seat.lastActionText = '';
  }

  const { starter, mustInclude3S } = pickStarter(room, hands, occupied, isFirstGame);

  room.game = {
    currentTurn: starter,
    tableCombo: null,
    tableOwner: null,
    mustInclude3S,
    chopChainCount: 0,
    chopAccumUnits: 0,
    chopPayer: null,
    lastChopper: null,
    finishedOrder: [],
    results: null,
    instantWin: null,
    cutInSeat: null,
    lastEvent: {
      kind: 'deal',
      text: mustInclude3S
        ? `Ván ${room.roundNumber}: ${room.seats[starter].name} giữ 3♠ đi trước!`
        : `Ván ${room.roundNumber}: ${room.seats[starter].name} đi trước!`,
      ts: Date.now()
    }
  };

  // Check Tới Trắng
  if (room.rules.allowInstantWin) {
    for (let offset = 0; offset < 4; offset++) {
      const idx = (starter + offset) % 4;
        if (!room.seats[idx]) continue;
      const win = Rules.checkInstantWin(room.seats[idx].hand, {
        isFirstGame,
        allowInstantWin: true
      });
      if (win) {
        finishWithInstantWin(room, idx, win);
        broadcastRoom(room);
        return;
      }
    }
  }

  broadcastRoom(room);
  scheduleBotIfNeeded(room);
}

function finishWithInstantWin(room, winnerIdx, winInfo) {
  room.phase = 'ended';
  room.lastWinnerSeat = winnerIdx;
  const results = [];
  let totalWon = 0;
  for (let i = 0; i < 4; i++) {
    const s = room.seats[i];
    if (!s || i === winnerIdx) continue;
    const leftover = Rules.calculateLeftoverPenalty(s.hand);
    const loss = 12 + leftover.points;
    totalWon += loss;
    s.score -= loss;
    results.push({
      seatIndex: i,
      name: s.name,
      avatar: s.avatar,
      rank: occupiedSeats(room).length,
      delta: -loss,
      totalScore: s.score,
      remainingCards: s.hand.length,
      tags: ['Thua Tới Trắng'].concat(leftover.tags)
    });
  }
  const w = room.seats[winnerIdx];
  w.score += totalWon;
  w.finishRank = 1;
  results.unshift({
    seatIndex: winnerIdx,
    name: w.name,
    avatar: w.avatar,
    rank: 1,
    delta: totalWon,
    totalScore: w.score,
    remainingCards: w.hand.length,
    tags: [winInfo.label]
  });
  room.game.instantWin = { seatIndex: winnerIdx, label: winInfo.label };
  room.game.results = results;
  Rules.revealLastHands(room);
  room.game.lastEvent = { kind: 'instant_win', seatIndex: winnerIdx, text: `${w.name} ${winInfo.label}`, ts: Date.now() };
}

function finalizeRound(room, quitterIdx = -1) {
  Rules.settleChop(room);
  clearBotTimer(room);
  room.phase = 'ended';
  const order = room.game.finishedOrder.filter((i) => i !== quitterIdx);
  const unfinished = occupiedSeats(room).filter((i) => !order.includes(i) && i !== quitterIdx);
  const remaining = unfinished.filter((i) => !room.seats[i].ngop);
  const ngop = unfinished.filter((i) => room.seats[i].ngop);
  // Ít bài hơn đứng trên; bằng số bài thì ai tới lượt trước (tính từ người về Nhất) đứng trên
  const lead = order.length ? order[0] : 0;
  const turnDistance = (i) => (i - lead + 4) % 4;
  remaining.sort(
    (a, b) => room.seats[a].hand.length - room.seats[b].hand.length || turnDistance(a) - turnDistance(b)
  );
  // Người rời bàn giữa ván luôn đứng bét
  const fullOrder = order.concat(remaining, ngop, quitterIdx >= 0 ? [quitterIdx] : []);
  room.lastWinnerSeat = fullOrder[0];

  // Base placement points (fun virtual points)
  // Điểm theo thứ hạng, tùy số người trong bàn
  const basePoints = { 2: [6, -6], 3: [6, 0, -6], 4: [6, 2, -2, -6] }[fullOrder.length];
  const deltas = [0, 0, 0, 0];
  const tagsMap = [[], [], [], []];

  // Mọi người bị ngộp cùng nhận hạng chót
  const lastRank = fullOrder.length - (quitterIdx >= 0 ? 1 : 0);
  const rankOf = (seatIdx, pos) => (ngop.includes(seatIdx) ? lastRank : pos + 1);

  fullOrder.forEach((seatIdx, pos) => {
    room.seats[seatIdx].finishRank = rankOf(seatIdx, pos);
    deltas[seatIdx] += basePoints[pos];
    if (pos === 0) tagsMap[seatIdx].push('Nhất');
    else if (pos === fullOrder.length - 1) tagsMap[seatIdx].push('Bét');
    else tagsMap[seatIdx].push(pos === 1 ? 'Nhì' : 'Ba');
  });

  // Mọi người bị ngộp đều chịu điểm chót; phần trừ thêm cộng cho người về Nhất
  const lastPoints = basePoints[fullOrder.length - 1];
  ngop.forEach((seatIdx) => {
    const extra = basePoints[fullOrder.indexOf(seatIdx)] - lastPoints;
    deltas[seatIdx] -= extra;
    deltas[fullOrder[0]] += extra;
    tagsMap[seatIdx] = ['Ngộp'];
  });

  // Cóng & Thối penalties paid to winner (first place)
  const winner = fullOrder[0];
  for (let i = 0; i < 4; i++) {
    // Ván dừng sớm thì chỉ người rời bàn bị phạt cóng/thối
    if (i === winner || (quitterIdx >= 0 && i !== quitterIdx && !ngop.includes(i))) continue;
    const seat = room.seats[i];
    if (!seat) continue;
    if (seat.hand.length === 13) {
      deltas[i] -= 10;
      deltas[winner] += 10;
      tagsMap[i].push('Cóng (13 lá)');
    }
    const leftover = Rules.calculateLeftoverPenalty(seat.hand);
    if (leftover.points > 0) {
      deltas[i] -= leftover.points;
      deltas[winner] += leftover.points;
      tagsMap[i].push(...leftover.tags);
    }
  }

  if (quitterIdx >= 0) tagsMap[quitterIdx].push('Rời bàn');

  const results = fullOrder.map((seatIdx, pos) => {
    const s = room.seats[seatIdx];
    s.score += deltas[seatIdx];
    return {
      seatIndex: seatIdx,
      name: s.name,
      avatar: s.avatar,
      rank: rankOf(seatIdx, pos),
      delta: deltas[seatIdx],
      totalScore: s.score,
      remainingCards: s.hand.length,
      tags: tagsMap[seatIdx]
    };
  });

  room.game.results = results;
  Rules.revealLastHands(room);
  room.game.lastEvent = {
    kind: 'round_end',
    seatIndex: winner,
    text:
      quitterIdx >= 0
        ? `${room.seats[quitterIdx].name} rời bàn — ${room.seats[winner].name} về Nhất!`
        : `${room.seats[winner].name} về Nhất!`,
    ts: Date.now()
  };
}

// Còn bài và không bị giết ngộp
function isStillPlaying(seat) {
  return Boolean(seat) && !seat.ngop && seat.hand.length > 0;
}

function activeSeatsRemaining(room) {
  return room.seats.filter(isStillPlaying).map((s) => s.seatIndex);
}

function resetTrickForLeader(room, leaderIdx) {
  Rules.settleChop(room);
  room.game.tableCombo = null;
  room.game.tableOwner = null;
  for (const s of room.seats) {
    if (s) {
      s.cutInDeclined = null;
      s.passed = false;
      if (isStillPlaying(s)) s.lastActionText = '';
    }
  }
  let target = leaderIdx;
  if (!isStillPlaying(room.seats[target])) {
    target = findNextTurnSeat(room, target, true);
  }
  room.game.currentTurn = target;
}

function findNextTurnSeat(room, fromSeat, ignorePassed) {
  for (let step = 1; step <= 4; step++) {
    const idx = (fromSeat + step) % 4;
    const s = room.seats[idx];
    if (!isStillPlaying(s)) continue;
    if (ignorePassed || !s.passed) return idx;
  }
  return fromSeat;
}

function advanceTurn(room, justPlayedSeat) {
  const g = room.game;
  const active = activeSeatsRemaining(room);
  if (active.length <= 1) {
    finalizeRound(room);
    return;
  }

  // Vòng sắp khép mà còn người giữ 4 đôi thông chặt được (kể cả đã bỏ lượt): cho họ quyền đánh
  const open = active.filter((i) => i === g.tableOwner || !room.seats[i].passed);
  const closing =
    open.length === 0 ||
    (open.length === 1 && open[0] === g.tableOwner) ||
    findNextTurnSeat(room, justPlayedSeat, false) === g.tableOwner;
  const cutInSeat = closing ? Rules.findCutInSeat(room) : null;
  if (cutInSeat !== null) {
    g.currentTurn = cutInSeat;
    return;
  }
  // How many active players (excluding tableOwner) have not passed?
  const contenders = active.filter((idx) => idx === g.tableOwner || !room.seats[idx].passed);
  if (contenders.length === 1 && contenders[0] === g.tableOwner) {
    resetTrickForLeader(room, g.tableOwner);
    g.lastEvent = {
      kind: 'new_round',
      seatIndex: g.currentTurn,
      text: `${room.seats[g.currentTurn].name} cầm cái vòng mới!`,
      ts: Date.now()
    };
    return;
  }
  // Người đánh bài lớn nhất đã về: người kế sau họ được hưởng sái
  if (contenders.length === 0) {
    resetTrickForLeader(room, g.tableOwner);
    return;
  }

  const next = findNextTurnSeat(room, justPlayedSeat, false);
  if (next === g.tableOwner) {
    resetTrickForLeader(room, g.tableOwner);
    g.lastEvent = {
      kind: 'new_round',
      seatIndex: g.currentTurn,
      text: `${room.seats[g.currentTurn].name} cầm cái vòng mới!`,
      ts: Date.now()
    };
  } else {
    g.currentTurn = next;
  }
}

function applyUnstoppable(room, seatIndex) {
  const g = room.game;
  const combo = g.tableCombo;
  const text = `${room.seats[seatIndex].name} đánh ${combo.label} — không ai cản được!`;

  // Còn dưới 2 người có bài thì ván kết thúc
  if (activeSeatsRemaining(room).length <= 1) {
    advanceTurn(room, seatIndex);
  } else {
    // Mọi người khác coi như bỏ lượt. Người đánh cầm cái vòng mới;
    // nếu vừa hết bài thì người kế tiếp theo vòng được đánh.
    resetTrickForLeader(room, seatIndex);
    room.seats.forEach((s, idx) => {
      if (idx !== seatIndex && isStillPlaying(s)) s.lastActionText = 'Bỏ lượt';
    });
    g.shownCombo = combo;
    g.shownOwner = seatIndex;
  }
  g.lastEvent.unstoppable = text;
}

function applyPlay(room, seatIndex, cardIds) {
  if (room.phase !== 'playing' || !room.game) return { ok: false, error: 'Ván chơi chưa bắt đầu.' };
  const seat = room.seats[seatIndex];
  if (!seat) return { ok: false, error: 'Không tìm thấy ghế.' };
  if (seat.ngop) return { ok: false, error: 'Bạn đã bị giết ngộp.' };
  const g = room.game;

  const isCurrentTurn = g.currentTurn === seatIndex;
  const selected = [];
  const handIds = new Map(seat.hand.map((c) => [c.id, c]));
  for (const id of cardIds || []) {
    if (!handIds.has(id)) return { ok: false, error: 'Lá bài không có trong tay.' };
    selected.push(handIds.get(id));
  }

  // Allow out-of-turn cut-in ONLY with 4 đôi thông chopping an active table combo
  const check = Rules.validatePlay(selected, g.tableCombo, {
    mustInclude3S: g.mustInclude3S && isCurrentTurn,
    allowChop: room.rules.allowChop,
    hasPassedRound: seat.passed
  });

  if (!isCurrentTurn) {
    if (
      room.rules.allowChop &&
      g.tableCombo &&
      check.ok &&
      check.combo.type === 'four_pair_seq' &&
      check.isChop
    ) {
      // Valid 4 đôi thông cut-in!
      seat.passed = false;
    } else {
      return { ok: false, error: 'Chưa tới lượt của bạn.' };
    }
  }

  if (!check.ok) {
    return { ok: false, error: check.reason || 'Nước đánh không hợp lệ.' };
  }

  // Remove cards from hand
  const removeSet = new Set(check.combo.cards.map((c) => c.id));
  seat.hand = seat.hand.filter((c) => !removeSet.has(c.id));
  seat.lastActionText = check.combo.label;

  // Chop scoring immediately (instant chop transfer!)
  let chopBanner = null;
  if (check.isCutIn) seat.passed = false;
  const pot = Rules.trackChop(g, seatIndex, check.isChop);
  if (check.isChop && pot > 0) {
    const victim = room.seats[g.chopPayer];
    chopBanner = `${seat.name}: ${check.chopText || `chặt chồng ${victim.name}!`} (dồn ${pot})`;
  }

  // Vòng trước kết thúc bằng "Không thể cản": xóa nhãn "Bỏ lượt" còn treo
  if (g.shownCombo) {
    for (const s of room.seats) {
      if (s && s.lastActionText === 'Bỏ lượt') s.lastActionText = '';
    }
  }
  g.shownCombo = null;
  g.shownOwner = null;
  // Bắt bài bằng 2: máy chờ thêm cảnh vỡ bài và sấm chớp
  const catchMs = Rules.catchDelay(g.tableCombo, check.combo);
  g.tableCombo = check.combo;
  // Bộ mặc định không có hiệu ứng nên máy không phải chờ
  const plainDeck = Rules.PLAIN_STYLE_IDS.includes(seat.styleId);
  g.fxUntil = plainDeck ? 0 : Date.now() + Rules.effectDuration(check.combo) + (catchMs ? catchMs + 900 : 0);
  g.tableOwner = seatIndex;
  g.mustInclude3S = false;
  g.cutInSeat = !isCurrentTurn ? seatIndex : null;

  g.lastEvent = {
    kind: check.isChop ? 'chop' : 'play',
    seatIndex,
    comboLabel: check.combo.label,
    text: chopBanner || `${seat.name} đánh ${check.combo.label}`,
    ts: Date.now()
  };

  let justNgop = false;
  if (seat.hand.length === 0 && !g.finishedOrder.includes(seatIndex)) {
    g.finishedOrder.push(seatIndex);
    seat.finishRank = g.finishedOrder.length;
    seat.lastActionText = `Về #${seat.finishRank}`;

    // Giết ngộp: có người về Nhất mà người khác chưa đánh được lá nào
    if (seat.finishRank === 1) {
      for (const s of room.seats) {
        if (s && s.hand.length === 13) {
          s.ngop = true;
          s.lastActionText = 'Ngộp';
          justNgop = true;
        }
      }
    }
  }

  const opponentCounts = room.seats
    .filter((s, idx) => s && idx !== seatIndex)
    .map((s) => (s.ngop ? 0 : s.hand.length));
  // Giết ngộp: người bị ngộp dừng chơi và về chót, ván vẫn tiếp tục với những người đã ra được bài
  // Nhớ các lá A và 2 đã ra trong ván (g tạo mới mỗi ván nên tự xóa)
  g.playedHigh = g.playedHigh || [];
  g.playedHigh.push(...check.combo.cards.filter((c) => c.rank >= 11).map((c) => c.value));

  if (
    Rules.isUnstoppable(check.combo, opponentCounts) ||
    Rules.isTopByHistory(check.combo, g.playedHigh, opponentCounts, room.rules.allowChop)
  ) {
    applyUnstoppable(room, seatIndex);
  } else {
    advanceTurn(room, seatIndex);
  }
  if (justNgop) {
    g.lastEvent.ngop = true;
    g.lastEvent.ngopAll = room.seats.every((s, i) => !s || i === seatIndex || s.ngop);
  }
  // Đánh xong mà vòng reset ngay (những người khác đã bỏ lượt): vẫn giữ bài trên bàn
  if (!g.tableCombo) {
    g.shownCombo = check.combo;
    g.shownOwner = seatIndex;
  }
  broadcastRoom(room);
  if (room.phase === 'playing') scheduleBotIfNeeded(room);
  return { ok: true };
}

function applyPass(room, seatIndex) {
  if (room.phase !== 'playing' || !room.game) return { ok: false, error: 'Ván chơi chưa bắt đầu.' };
  const g = room.game;
  if (g.currentTurn !== seatIndex) return { ok: false, error: 'Chưa tới lượt của bạn.' };
  if (!g.tableCombo) return { ok: false, error: 'Đang cầm cái, không được bỏ lượt.' };

  const seat = room.seats[seatIndex];
  seat.passed = true;
  seat.cutInDeclined = Rules.comboKey(g.tableCombo);
  seat.lastActionText = 'Bỏ lượt';
  g.lastEvent = {
    kind: 'pass',
    seatIndex,
    text: `${seat.name} bỏ lượt`,
    ts: Date.now()
  };

  const beaten = { combo: g.tableCombo, owner: g.tableOwner };
  advanceTurn(room, seatIndex);
  // Vòng vừa reset: vẫn giữ bài lớn nhất trên bàn (máy cầm cái cũng chờ thêm một nhịp)
  if (!g.tableCombo) {
    g.shownCombo = beaten.combo;
    g.shownOwner = beaten.owner;
  }
  broadcastRoom(room);
  if (room.phase === 'playing') scheduleBotIfNeeded(room);
  return { ok: true };
}

function bannerDelay(room) {
  const ev = room.game.lastEvent;
  if (ev && ev.kind === 'deal') return 1200; // chờ chia bài xong
  const ngopMs = ev && ev.ngop ? 1900 : 0;
  if (!ev || !ev.unstoppable) {
    if (ngopMs) return ngopMs;
    // Máy cầm cái thì chờ một nhịp để mọi người kịp thấy bài vừa đánh
    return !room.game.tableCombo && room.game.shownCombo ? 1200 : 0;
  }
  return (ev.kind === 'chop' ? 3800 : 1900) + ngopMs;
}

function scheduleBotIfNeeded(room) {
  clearBotTimer(room);
  if (room.phase !== 'playing' || !room.game) return;
  const seatIdx = room.game.currentTurn;
  const seat = room.seats[seatIdx];
  if (!seat || !seat.isBot) return;

  room.botTimer = setTimeout(() => {
    try {
      if (room.phase !== 'playing' || !room.game || room.game.currentTurn !== seatIdx) return;
      const oppCounts = room.seats
        .filter((s, i) => i !== seatIdx && isStillPlaying(s))
        .map((s) => s.hand.length);

      const move = AI.chooseMove(seat.hand, room.game.tableCombo, {
        mustInclude3S: room.game.mustInclude3S,
        allowChop: room.rules.allowChop,
        hasPassedRound: seat.passed,
        opponentCounts: oppCounts.length ? oppCounts : [13],
        room,
        seat: seatIdx
      });

      if (move && move.length > 0) {
        applyPlay(room, seatIdx, move.map((c) => c.id));
      } else if (room.game.tableCombo) {
        applyPass(room, seatIdx);
      }
    } catch (err) {
      console.error('Lỗi lượt của máy:', err);
    }
  }, Math.max(bannerDelay(room) + 1400 + Math.floor(Math.random() * 200), (room.game.fxUntil || 0) - Date.now()));
}

function handleLeaveRoom(client) {
  if (!client.roomCode) return;
  const room = rooms.get(client.roomCode);
  client.roomCode = null;
  if (!room) return;

  const idx = room.seats.findIndex((s) => s && s.playerId === client.id);
  if (idx === -1) return;

  // Không còn người thật (chỉ còn máy hoặc trống) thì hủy bàn
  if (!room.seats.some((s, i) => s && !s.isBot && i !== idx)) {
    clearBotTimer(room);
    clearTurnTimer(room);
    rooms.delete(room.code);
    return;
  }

  // Rời giữa ván: kết thúc ván ngay, người rời bị xử thua
  if (room.phase === 'playing') {
    finalizeRound(room, idx);
    room.game.tableCombo = null;
    room.game.tableOwner = null;
  }
  room.seats[idx] = null;

  // Chủ bàn rời: trao quyền cho một người chơi ngẫu nhiên
  if (room.hostId === client.id) {
    const humans = room.seats.filter((s) => s && !s.isBot);
    room.hostId = humans[Math.floor(Math.random() * humans.length)].playerId;
  }
  broadcastRoom(room);
}

function handleClientMessage(client, raw) {
  let msg;
  try {
    msg = JSON.parse(raw);
  } catch (_) {
    return;
  }
  if (!msg || typeof msg !== 'object') return;

  if (msg.name) client.name = String(msg.name).trim().slice(0, 10) || 'Khách';
  if (msg.avatar) client.avatar = String(msg.avatar).slice(0, 4);
  if (msg.styleId) client.styleId = String(msg.styleId).replace(/[^a-z0-9_-]/gi, '').slice(0, 40);

  switch (msg.type) {
    case 'create_room': {
      if (gameConfig.defaultRules && gameConfig.defaultRules.allowCreateRoom === false && !msg.fillBots) {
        sendToClient(client, { type: 'error', message: 'Admin hiện đang tạm khóa tính năng tạo bàn mới.' });
        return;
      }
      handleLeaveRoom(client);
      const room = createRoomRecord(client, {
        title: msg.title,
        rules: msg.rules,
        vsAI: Boolean(msg.fillBots)
      });
      if (msg.fillBots) fillEmptySeatsWithBots(room);
      sendToClient(client, { type: 'room_joined', code: room.code });
      broadcastRoom(room);
      break;
    }
    case 'join_room': {
      const code = String(msg.code || '').trim().toUpperCase();
      const room = rooms.get(code);
      if (!room) {
        sendToClient(client, { type: 'error', message: `Không tìm thấy bàn "${code}".` });
        return;
      }
      if (room.phase === 'playing') {
        sendToClient(client, { type: 'error', message: 'Bàn này đang trong ván đấu.' });
        return;
      }
      let openIdx = room.seats.findIndex((s) => s === null);
      if (openIdx === -1) {
        // Replace a bot slot if available
        openIdx = room.seats.findIndex((s) => s && s.isBot);
      }
      if (openIdx === -1) {
        sendToClient(client, { type: 'error', message: 'Bàn đã đủ 4 người chơi.' });
        return;
      }
      handleLeaveRoom(client);
      room.seats[openIdx] = {
        seatIndex: openIdx,
        playerId: client.id,
        name: client.name,
        avatar: client.avatar || '🧑',
        styleId: client.styleId,
        isBot: false,
        connected: true,
        score: 0,
        hand: [],
        passed: false,
        finishRank: null,
        lastActionText: ''
      };
      client.roomCode = code;
      sendToClient(client, { type: 'room_joined', code });
      broadcastRoom(room);
      break;
    }
    case 'add_bot': {
      const room = rooms.get(client.roomCode);
      if (!room || room.hostId !== client.id || room.phase === 'playing') return;
      const openIdx = room.seats.findIndex((s) => s === null);
      if (openIdx === -1) return;
      const used = new Set(room.seats.filter(Boolean).map((s) => s.name));
      const prof = pickBotProfile(used);
      room.seats[openIdx] = {
        seatIndex: openIdx,
        playerId: `bot_${room.code}_${openIdx}_${Math.floor(Math.random() * 9999)}`,
        name: prof.name,
        avatar: prof.avatar,
        isBot: true,
        connected: true,
        score: 0,
        hand: [],
        passed: false,
        finishRank: null,
        lastActionText: ''
      };
      broadcastRoom(room);
      break;
    }
    case 'remove_seat': {
      const room = rooms.get(client.roomCode);
      if (!room || room.hostId !== client.id || room.phase === 'playing') return;
      const idx = Number(msg.seatIndex);
      if (idx >= 0 && idx < 4 && room.seats[idx] && room.seats[idx].isBot) {
        room.seats[idx] = null;
        broadcastRoom(room);
      }
      break;
    }
    case 'set_style': {
      const room = rooms.get(client.roomCode);
      const seat = room && room.seats.find((s) => s && s.playerId === client.id);
      if (!seat) return;
      seat.styleId = client.styleId;
      broadcastRoom(room);
      break;
    }
    case 'update_rules': {
      const room = rooms.get(client.roomCode);
      if (!room || room.hostId !== client.id) return;
      room.rules = Object.assign({}, room.rules, msg.rules || {});
      broadcastRoom(room);
      break;
    }
    case 'start_game': {
      const room = rooms.get(client.roomCode);
      if (!room || room.hostId !== client.id || room.phase === 'playing') return;
      if (occupiedSeats(room).length < 2) {
        // Còn một mình: về phòng chờ để thêm máy hoặc đợi người khác
        room.phase = 'lobby';
        room.game = null;
        broadcastRoom(room);
        sendToClient(client, { type: 'error', message: 'Cần ít nhất 2 người chơi để bắt đầu.' });
        return;
      }
      startGameInRoom(room);
      break;
    }
    case 'play_cards': {
      const room = rooms.get(client.roomCode);
      if (!room) return;
      const idx = room.seats.findIndex((s) => s && s.playerId === client.id);
      if (idx === -1) return;
      const res = applyPlay(room, idx, msg.cardIds);
      if (!res.ok) sendToClient(client, { type: 'error', message: res.error });
      break;
    }
    case 'pass_turn': {
      const room = rooms.get(client.roomCode);
      if (!room) return;
      const idx = room.seats.findIndex((s) => s && s.playerId === client.id);
      if (idx === -1) return;
      const res = applyPass(room, idx);
      if (!res.ok) sendToClient(client, { type: 'error', message: res.error });
      break;
    }
    case 'leave_room': {
      handleLeaveRoom(client);
      sendToClient(client, { type: 'left_room' });
      break;
    }
    case 'list_rooms': {
      const list = [];
      for (const r of rooms.values()) {
        const occupied = r.seats.filter(Boolean).length;
        list.push({
          code: r.code,
          title: r.title,
          phase: r.phase,
          players: occupied,
          humans: r.seats.filter((s) => s && !s.isBot).length
        });
      }
      sendToClient(client, { type: 'room_list', rooms: list });
      break;
    }
  }
}

// =========================================================
// HTTP Static Server + WebSocket Upgrade
// =========================================================
async function handleRequest(req, res) {
  const urlPath = (req.url || '/').split('?')[0];

  // Đường dẫn nhẹ cho cron giữ server thức
  if (urlPath === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
    res.end('ok');
    return;
  }

  // Public game configuration
  if (urlPath === '/api/config' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(JSON.stringify(gameConfig));
    return;
  }

  // Authenticated admin config read
  if (urlPath === '/api/admin/config' && req.method === 'GET') {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const user = await verifyFirebaseIdToken(token);
    if (!user) {
      res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Chưa xác thực Firebase.' }));
      return;
    }
    if (!(await isAdminUser(user, token))) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Tài khoản này không có quyền Admin.' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(JSON.stringify({ config: gameConfig }));
    return;
  }

  // Authenticated admin config write (verified via Firebase ID token)
  if (urlPath === '/api/config' && (req.method === 'POST' || req.method === 'PUT')) {
    try {
      const authHeader = req.headers.authorization || '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const user = await verifyFirebaseIdToken(token);
      if (!user) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Chưa đăng nhập Firebase hoặc phiên đã hết hạn.' }));
        return;
      }
      if (!(await isAdminUser(user, token))) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Tài khoản này không có quyền Admin.' }));
        return;
      }
      const body = await readJsonBody(req);
      body.updatedAt = new Date().toISOString();
      const saved = saveGameConfig(body);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, config: saved }));
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: err.message || 'Lỗi lưu cấu hình.' }));
    }
    return;
  }

  if (urlPath === '/api/custom-cards') {
    const customDir = path.join(ROOT_DIR, 'assets', 'cards', 'custom');
    fs.readdir(customDir, (err, files) => {
      if (err) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ files: [] }));
        return;
      }
      const imgFiles = files.filter((f) => /\.(png|jpg|jpeg|webp|svg)$/i.test(f));
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(JSON.stringify({ files: imgFiles }));
    });
    return;
  }
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(urlPath);
  } catch (_) {
    res.writeHead(400);
    res.end('Bad request');
    return;
  }
  if (decodedPath.includes('\0')) {
    res.writeHead(400);
    res.end('Bad request');
    return;
  }
  if (decodedPath === '/') decodedPath = '/index.html';
  if (decodedPath === '/admin' || decodedPath === '/admin/') decodedPath = '/admin.html';
  const filePath = path.join(ROOT_DIR, decodedPath);

  // Chỉ phục vụ file giao diện; chặn data/, .git/, server.js...
  const parts = path.relative(ROOT_DIR, filePath).split(path.sep);
  const isPublic =
    !parts.some((p) => p.startsWith('.')) &&
    (['css', 'js', 'assets'].includes(parts[0]) ||
      (parts.length === 1 && ['index.html', 'admin.html'].includes(parts[0])));
  if (!isPublic) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    // Ảnh lưu cache 7 ngày; HTML/CSS/JS luôn hỏi lại server, không đổi thì trả 304
    const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
    const headers = {
      'Cache-Control': /^\.(png|jpe?g|webp|svg|ico|gif|mp3)$/.test(ext) ? 'public, max-age=604800' : 'no-cache',
      ETag: etag,
      'Last-Modified': stat.mtime.toUTCString()
    };
    if ((req.headers['if-none-match'] || '').split(',').some((t) => t.trim() === etag)) {
      res.writeHead(304, headers);
      res.end();
      return;
    }
    res.writeHead(200, {
      ...headers,
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Content-Length': stat.size
    });
    // pipeline đóng file cả khi trình duyệt ngắt giữa chừng (pipe() thì không)
    pipeline(fs.createReadStream(filePath), res, (e) => {
      if (e && e.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error('Lỗi gửi file:', e);
    });
  });
}

// Lỗi trong lúc xử lý request (vd. gọi Firebase thất bại) chỉ trả 500, không làm sập server
const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((err) => {
    console.error('Lỗi xử lý request:', err);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
});

server.on('upgrade', (req, socket) => {
  const urlPath = (req.url || '').split('?')[0];
  if (urlPath !== '/ws') {
    socket.destroy();
    return;
  }
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return;
  }
  const accept = crypto
    .createHash('sha1')
    .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');

  socket.write(
    [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '',
      ''
    ].join('\r\n')
  );

  const clientId = crypto.randomBytes(8).toString('hex');
  const client = { id: clientId, socket, roomCode: null, name: 'Khách', avatar: '🧑' };
  client.lastSeen = Date.now();
  clients.set(clientId, client);
  setImmediate(() => {
    if (clients.has(clientId)) sendToClient(client, { type: 'welcome', clientId });
  });

  let buffer = Buffer.alloc(0);
  socket.on('data', (chunk) => {
    client.lastSeen = Date.now(); // pong của trình duyệt cũng đi qua đây
    buffer = Buffer.concat([buffer, chunk]);
    buffer = parseWsFrames(
      buffer,
      (text) => {
        // Một tin nhắn lỗi không được làm sập cả server
        try {
          handleClientMessage(client, text);
        } catch (err) {
          console.error('Lỗi xử lý tin nhắn:', err);
        }
      },
      (pingPayload) => {
        if (!socket.destroyed) socket.write(encodeWsPong(pingPayload));
      },
      () => {
        socket.end();
      }
    );
  });

  const cleanup = () => {
    if (!clients.has(clientId)) return;
    // Lỗi khi xử lý người rớt mạng giữa ván không được làm sập server
    try {
      handleLeaveRoom(client);
    } catch (err) {
      console.error('Lỗi khi người chơi rời bàn:', err);
    } finally {
      clients.delete(clientId);
    }
  };
  socket.on('close', cleanup);
  socket.on('error', cleanup);
});

// Ping định kỳ; quá 30 giây không phản hồi thì coi như đã rời bàn
setInterval(() => {
  for (const client of clients.values()) {
    if (Date.now() - client.lastSeen > 30000) client.socket.destroy();
    else if (!client.socket.destroyed) client.socket.write(Buffer.from([0x89, 0x00]));
  }
}, 10000);

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.error(`\n[!] Cổng ${PORT} đang được sử dụng (có thể server đang chạy sẵn ở cửa sổ khác).`);
    console.error(`    Bạn có thể mở ngay http://localhost:${PORT} hoặc chạy với cổng khác:`);
    console.error(`    CMD:        set PORT=${PORT + 1} && node server.js`);
    console.error(`    PowerShell: $env:PORT=${PORT + 1}; node server.js\n`);
    process.exit(1);
  }
  throw err;
});

// Tránh 502 chập chờn khi chạy sau proxy của Render
server.keepAliveTimeout = 120000;
server.headersTimeout = 121000;

server.listen(PORT);
