(function (root) {
  'use strict';

  const Rules = root.TLMN.Rules;
  const AI = root.TLMN.AI;

  const BOT_NAMES = ['Út Miền Tây', 'Hai Lúa', 'Tư Bến Tre', 'Ba Cần Thơ', 'Năm Vĩnh Long', 'Sáu Đồng Tháp'];
  const BOT_AVATARS = ['🛶', '🌾', '🥥', '🌸', '🌙', '🎣'];

  function randomCode(len) {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let out = '';
    for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)];
    return out;
  }

  // Unified networking layer:
  // 1) If served by server.js -> connects over WebSocket (/ws) for true multi-device rooms.
  // 2) If opened offline / static file -> runs authoritative local engine + BroadcastChannel for multi-tab rooms!
  function createNetworkClient(callbacks) {
    const cb = callbacks || {};
    let mode = 'local'; // 'online' | 'local'
    let ws = null;
    let clientId = 'local_' + Math.random().toString(36).slice(2, 9);
    let profile = { name: 'Bạn', avatar: '😊' };

    // Local engine state
    let localRoom = null;
    let localBotTimer = null;
    let broadcastChannel = null;

    if (typeof BroadcastChannel !== 'undefined') {
      try {
        broadcastChannel = new BroadcastChannel('tlmn_mien_tay_rooms_v1');
        broadcastChannel.onmessage = handleBroadcastMessage;
      } catch (_) {}
    }

    function setProfile(p) {
      profile = Object.assign({}, profile, p);
    }

    function connectIfAvailable() {
      if (window.location.protocol !== 'http:' && window.location.protocol !== 'https:') {
        mode = 'local';
        if (cb.onStatus) cb.onStatus({ mode: 'local', label: 'Chế độ Offline / Chơi nhanh' });
        return;
      }
      const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${wsProto}//${window.location.host}/ws`;
      let settled = false;
      try {
        const socket = new WebSocket(url);
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            try { socket.close(); } catch (_) {}
            mode = 'local';
            if (cb.onStatus) cb.onStatus({ mode: 'local', label: 'Chế độ Offline / Local' });
          }
        }, 4500);

        socket.onopen = () => {
          settled = true;
          clearTimeout(timer);
          ws = socket;
          mode = 'online';
          if (cb.onStatus) cb.onStatus({ mode: 'online', label: 'Trực tuyến (Multi-player)' });
          sendWs({ type: 'list_rooms' });
        };

        socket.onmessage = (evt) => {
          let msg;
          try {
            msg = JSON.parse(evt.data);
          } catch (_) {
            return;
          }
          if (msg.type === 'welcome') {
            clientId = msg.clientId;
            if (cb.onWelcome) cb.onWelcome(clientId);
          } else if (msg.type === 'room_state') {
            if (cb.onRoomState) cb.onRoomState(msg.state);
          } else if (msg.type === 'room_list') {
            if (cb.onRoomList) cb.onRoomList(msg.rooms || []);
          } else if (msg.type === 'error') {
            if (cb.onError) cb.onError(msg.message);
          } else if (msg.type === 'left_room') {
            if (cb.onLeftRoom) cb.onLeftRoom();
          }
        };

        socket.onclose = () => {
          if (ws === socket) {
            ws = null;
            mode = 'local';
            if (cb.onStatus) cb.onStatus({ mode: 'local', label: 'Mất kết nối — Đang nối lại...' });
            // Server đã xem như rời bàn: đưa về sảnh rồi kết nối lại
            if (cb.onLeftRoom) cb.onLeftRoom();
            setTimeout(connectIfAvailable, 2000);
          }
        };

        socket.onerror = () => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            mode = 'local';
            if (cb.onStatus) cb.onStatus({ mode: 'local', label: 'Chế độ Offline / Local' });
          }
        };
      } catch (_) {
        mode = 'local';
        if (cb.onStatus) cb.onStatus({ mode: 'local', label: 'Chế độ Offline / Local' });
      }
    }

    function sendWs(payload) {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(Object.assign({}, payload, profile)));
        return true;
      }
      return false;
    }

    // =========================================================
    // Local / BroadcastChannel Engine (identical TLMN rules!)
    // =========================================================
    function clearLocalBotTimer() {
      if (localBotTimer) {
        clearTimeout(localBotTimer);
        localBotTimer = null;
      }
    }

    function pickBotProfile(usedNames) {
      for (let i = 0; i < BOT_NAMES.length; i++) {
        if (!usedNames.has(BOT_NAMES[i])) {
          return { name: BOT_NAMES[i], avatar: BOT_AVATARS[i % BOT_AVATARS.length] };
        }
      }
      return { name: `Máy ${Math.floor(Math.random() * 90 + 10)}`, avatar: '🤖' };
    }

    function localFillBots(room) {
      const used = new Set(room.seats.filter(Boolean).map((s) => s.name));
      for (let i = 0; i < 4; i++) {
        if (!room.seats[i]) {
          const prof = pickBotProfile(used);
          used.add(prof.name);
          room.seats[i] = {
            seatIndex: i,
            playerId: `bot_${i}_${Math.floor(Math.random() * 9999)}`,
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

    function buildLocalPublicState(room, viewerId) {
      const viewerSeatIndex = room.seats.findIndex((s) => s && s.playerId === viewerId);
      const revealAll = room.phase === 'ended';
      return {
        code: room.code,
        title: room.title,
        hostId: room.hostId,
        phase: room.phase,
        roundNumber: room.roundNumber,
        rules: room.rules,
        vsAI: Boolean(room.soloOnly),
        viewerSeatIndex,
        seats: room.seats.map((s, idx) =>
          s
            ? {
                seatIndex: idx,
                playerId: s.playerId,
                name: s.name,
                avatar: s.avatar,
                styleId: s.styleId,
                isBot: s.isBot,
                connected: true,
                score: s.score,
                cardCount: s.hand.length,
                hand: s.playerId === viewerId || revealAll ? s.hand : undefined,
                passed: s.passed,
                finishRank: s.finishRank,
                lastActionText: s.lastActionText
              }
            : null
        ),
        game: room.game
          ? {
              currentTurn: room.game.currentTurn,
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

    function emitLocalState() {
      if (!localRoom) return;
      if (cb.onRoomState) cb.onRoomState(buildLocalPublicState(localRoom, clientId));
      if (broadcastChannel && localRoom.hostId === clientId && !localRoom.soloOnly) {
        broadcastChannel.postMessage({
          kind: 'state_sync',
          roomCode: localRoom.code,
          room: localRoom
        });
      }
    }

    function handleBroadcastMessage(evt) {
      const data = evt.data;
      if (!data || mode === 'online') return;
      if (data.kind === 'join_request' && localRoom && localRoom.hostId === clientId && localRoom.code === data.code) {
        let openIdx = localRoom.seats.findIndex((s) => s === null);
        if (openIdx === -1) openIdx = localRoom.seats.findIndex((s) => s && s.isBot);
        if (openIdx === -1 || localRoom.phase === 'playing') {
          broadcastChannel.postMessage({ kind: 'join_denied', targetId: data.clientId, message: 'Bàn đã đầy hoặc đang chơi.' });
          return;
        }
        localRoom.seats[openIdx] = {
          seatIndex: openIdx,
          playerId: data.clientId,
          name: data.name,
          avatar: data.avatar,
          styleId: data.styleId,
          isBot: false,
          connected: true,
          score: 0,
          hand: [],
          passed: false,
          finishRank: null,
          lastActionText: ''
        };
        emitLocalState();
      } else if (data.kind === 'state_sync' && localRoom && localRoom.hostId !== clientId && localRoom.code === data.roomCode) {
        localRoom = data.room;
        if (cb.onRoomState) cb.onRoomState(buildLocalPublicState(localRoom, clientId));
        // Vừa được trao quyền chủ bàn: tiếp tục điều khiển máy
        if (localRoom.hostId === clientId) localScheduleBot(localRoom);
      } else if (data.kind === 'state_sync' && !localRoom && data.pendingJoinCode === data.roomCode) {
        localRoom = data.room;
        if (cb.onRoomState) cb.onRoomState(buildLocalPublicState(localRoom, clientId));
      } else if (data.kind === 'join_denied' && data.targetId === clientId) {
        if (cb.onError) cb.onError(data.message);
      } else if (data.kind === 'client_action' && localRoom && localRoom.hostId === clientId && localRoom.code === data.code) {
        const idx = localRoom.seats.findIndex((s) => s && s.playerId === data.clientId);
        if (idx === -1) return;
        if (data.action === 'play') localApplyPlay(localRoom, idx, data.cardIds);
        else if (data.action === 'pass') localApplyPass(localRoom, idx);
        else if (data.action === 'leave') localRemoveSeat(idx);
        else if (data.action === 'style') {
          localRoom.seats[idx].styleId = data.styleId;
          emitLocalState();
        }
      }
    }

    // Chủ bàn xử lý việc một người (kể cả chính mình) rời bàn
    function localRemoveSeat(idx) {
      const humans = localRoom.seats.filter((s, i) => s && !s.isBot && i !== idx);
      if (humans.length === 0) return;
      const leavingId = localRoom.seats[idx].playerId;
      if (localRoom.phase === 'playing') {
        localFinalizeRound(localRoom, idx);
        localRoom.game.tableCombo = null;
        localRoom.game.tableOwner = null;
      }
      localRoom.seats[idx] = null;
      if (localRoom.hostId === leavingId) {
        localRoom.hostId = humans[Math.floor(Math.random() * humans.length)].playerId;
        // Gửi trạng thái cho chủ bàn mới trước khi tab này thoát
        if (broadcastChannel) {
          broadcastChannel.postMessage({ kind: 'state_sync', roomCode: localRoom.code, room: localRoom });
        }
        return;
      }
      emitLocalState();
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

    function localStartGame(room) {
      const occupied = occupiedSeats(room);
      if (occupied.length < 2) {
        room.phase = 'lobby';
        room.game = null;
        emitLocalState();
        if (cb.onError) cb.onError('Cần ít nhất 2 người chơi để bắt đầu.');
        return;
      }
      clearLocalBotTimer();
      room.roundNumber += 1;
      room.phase = 'playing';

      const isFirstGame = room.roundNumber === 1;
      const deck = Rules.shuffleDeck(Rules.createDeck());
      const hands = [[], [], [], []];
      for (let i = 0; i < occupied.length * 13; i++) {
        hands[occupied[i % occupied.length]].push(deck[i]);
      }

      for (const i of occupied) {
        room.seats[i].hand = Rules.sortByValue(hands[i]);
        room.seats[i].passed = false;
        room.seats[i].cutInDeclined = null;
        room.seats[i].finishRank = null;
        room.seats[i].lastActionText = '';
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

      if (room.rules.allowInstantWin) {
        for (let offset = 0; offset < 4; offset++) {
          const idx = (starter + offset) % 4;
            if (!room.seats[idx]) continue;
          const win = Rules.checkInstantWin(room.seats[idx].hand, { isFirstGame, allowInstantWin: true });
          if (win) {
            localFinishInstantWin(room, idx, win);
            emitLocalState();
            return;
          }
        }
      }

      emitLocalState();
      localScheduleBot(room);
    }

    function localFinishInstantWin(room, winnerIdx, winInfo) {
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

    function localFinalizeRound(room, quitterIdx = -1) {
      Rules.settleChop(room);
      clearLocalBotTimer();
      room.phase = 'ended';
      const order = room.game.finishedOrder.filter((i) => i !== quitterIdx);
      const remaining = occupiedSeats(room).filter((i) => !order.includes(i) && i !== quitterIdx);
      remaining.sort((a, b) => room.seats[a].hand.length - room.seats[b].hand.length);
      // Người rời bàn giữa ván luôn đứng bét
      const fullOrder = order.concat(remaining, quitterIdx >= 0 ? [quitterIdx] : []);
      room.lastWinnerSeat = fullOrder[0];

      // Điểm theo thứ hạng, tùy số người trong bàn
      const basePoints = { 2: [6, -6], 3: [6, 0, -6], 4: [6, 2, -2, -6] }[fullOrder.length];
      const deltas = [0, 0, 0, 0];
      const tagsMap = [[], [], [], []];

      fullOrder.forEach((idx, pos) => {
        room.seats[idx].finishRank = pos + 1;
        deltas[idx] += basePoints[pos];
        const isLast = pos > 0 && pos === fullOrder.length - 1;
        tagsMap[idx].push(isLast ? 'Bét' : ['Nhất', 'Nhì', 'Ba'][pos]);
      });

      const winner = fullOrder[0];
      for (let i = 0; i < 4; i++) {
        // Ván dừng sớm thì chỉ người rời bàn bị phạt cóng/thối
        if (i === winner || (quitterIdx >= 0 && i !== quitterIdx)) continue;
        const s = room.seats[i];
        if (!s) continue;
        if (s.hand.length === 13) {
          deltas[i] -= 10;
          deltas[winner] += 10;
          tagsMap[i].push('Cóng (13 lá)');
        }
        const leftover = Rules.calculateLeftoverPenalty(s.hand);
        if (leftover.points > 0) {
          deltas[i] -= leftover.points;
          deltas[winner] += leftover.points;
          tagsMap[i].push(...leftover.tags);
        }
      }

      if (quitterIdx >= 0) tagsMap[quitterIdx].push('Rời bàn');

      room.game.results = fullOrder.map((idx, pos) => {
        const s = room.seats[idx];
        s.score += deltas[idx];
        return {
          seatIndex: idx,
          name: s.name,
          avatar: s.avatar,
          rank: pos + 1,
          delta: deltas[idx],
          totalScore: s.score,
          remainingCards: s.hand.length,
          tags: tagsMap[idx]
        };
      });
      Rules.revealLastHands(room);
      room.game.lastEvent = { kind: 'round_end', seatIndex: winner, text: `${room.seats[winner].name} về Nhất!`, ts: Date.now() };
    }

    function localFindNext(room, from, ignorePassed) {
      for (let step = 1; step <= 4; step++) {
        const idx = (from + step) % 4;
        const s = room.seats[idx];
        if (!s || s.hand.length === 0) continue;
        if (ignorePassed || !s.passed) return idx;
      }
      return from;
    }

    function localResetTrick(room, leaderIdx) {
      Rules.settleChop(room);
      room.game.tableCombo = null;
      room.game.tableOwner = null;
      for (const s of room.seats) {
        if (s) {
          s.cutInDeclined = null;
          s.passed = false;
          if (s.hand.length > 0) s.lastActionText = '';
        }
      }
      let target = leaderIdx;
      if (!room.seats[target] || room.seats[target].hand.length === 0) {
        target = localFindNext(room, target, true);
      }
      room.game.currentTurn = target;
    }

    function localAdvance(room, justPlayedSeat) {
      const g = room.game;
      const active = room.seats.filter((s) => s && s.hand.length > 0).map((s) => s.seatIndex);
      if (active.length <= 1) {
        localFinalizeRound(room);
        return;
      }
      // Vòng sắp khép mà còn người giữ 4 đôi thông chặt được (kể cả đã bỏ lượt): cho họ quyền đánh
      const open = active.filter((i) => i === g.tableOwner || !room.seats[i].passed);
      const closing =
        open.length === 0 ||
        (open.length === 1 && open[0] === g.tableOwner) ||
        localFindNext(room, justPlayedSeat, false) === g.tableOwner;
      const cutInSeat = closing ? Rules.findCutInSeat(room) : null;
      if (cutInSeat !== null) {
        g.currentTurn = cutInSeat;
        return;
      }
      const contenders = active.filter((i) => i === g.tableOwner || !room.seats[i].passed);
      if (contenders.length === 1 && contenders[0] === g.tableOwner) {
        localResetTrick(room, g.tableOwner);
        g.lastEvent = { kind: 'new_round', seatIndex: g.currentTurn, text: `${room.seats[g.currentTurn].name} cầm cái vòng mới!`, ts: Date.now() };
        return;
      }
      // Người đánh bài lớn nhất đã về: người kế sau họ được hưởng sái
      if (contenders.length === 0) {
        localResetTrick(room, g.tableOwner);
        return;
      }
      const next = localFindNext(room, justPlayedSeat, false);
      if (next === g.tableOwner) {
        localResetTrick(room, g.tableOwner);
        g.lastEvent = { kind: 'new_round', seatIndex: g.currentTurn, text: `${room.seats[g.currentTurn].name} cầm cái vòng mới!`, ts: Date.now() };
      } else {
        g.currentTurn = next;
      }
    }

    function applyUnstoppable(room, seatIndex) {
      const g = room.game;
      const combo = g.tableCombo;
      const text = `${room.seats[seatIndex].name} đánh ${combo.label} — không ai cản được!`;

      // Còn dưới 2 người có bài thì ván kết thúc
      if (room.seats.filter((s) => s && s.hand.length > 0).length <= 1) {
        localAdvance(room, seatIndex);
      } else {
        // Mọi người khác coi như bỏ lượt. Người đánh cầm cái vòng mới;
        // nếu vừa hết bài thì người kế tiếp theo vòng được đánh.
        localResetTrick(room, seatIndex);
        room.seats.forEach((s, idx) => {
          if (s && idx !== seatIndex && s.hand.length > 0) s.lastActionText = 'Bỏ lượt';
        });
        g.shownCombo = combo;
        g.shownOwner = seatIndex;
      }
      g.lastEvent.unstoppable = text;
    }

    function localApplyPlay(room, seatIndex, cardIds) {
      const g = room.game;
      if (!g || room.phase !== 'playing') return;
      const seat = room.seats[seatIndex];
      const isCurrentTurn = g.currentTurn === seatIndex;
      const handMap = new Map(seat.hand.map((c) => [c.id, c]));
      const selected = (cardIds || []).map((id) => handMap.get(id)).filter(Boolean);

      const check = Rules.validatePlay(selected, g.tableCombo, {
        mustInclude3S: g.mustInclude3S && isCurrentTurn,
        allowChop: room.rules.allowChop,
        hasPassedRound: seat.passed
      });

      if (!isCurrentTurn) {
        if (room.rules.allowChop && g.tableCombo && check.ok && check.combo.type === 'four_pair_seq' && check.isChop) {
          seat.passed = false;
        } else {
          if (cb.onError) cb.onError('Chưa tới lượt của bạn.');
          return;
        }
      }
      if (!check.ok) {
        if (cb.onError) cb.onError(check.reason || 'Nước đánh không hợp lệ.');
        return;
      }

      const removeSet = new Set(check.combo.cards.map((c) => c.id));
      seat.hand = seat.hand.filter((c) => !removeSet.has(c.id));
      seat.lastActionText = check.combo.label;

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

      if (seat.hand.length === 0 && !g.finishedOrder.includes(seatIndex)) {
        g.finishedOrder.push(seatIndex);
        seat.finishRank = g.finishedOrder.length;
        seat.lastActionText = `Về #${seat.finishRank}`;
      }

      const opponentCounts = room.seats
        .filter((s, idx) => s && idx !== seatIndex)
        .map((s) => s.hand.length);
      // Nhớ các lá A và 2 đã ra trong ván (g tạo mới mỗi ván nên tự xóa)
      g.playedHigh = g.playedHigh || [];
      g.playedHigh.push(...check.combo.cards.filter((c) => c.rank >= 11).map((c) => c.value));

      if (
        Rules.isUnstoppable(check.combo, opponentCounts) ||
        Rules.isTopByHistory(check.combo, g.playedHigh, opponentCounts, room.rules.allowChop)
      ) {
        applyUnstoppable(room, seatIndex);
      } else {
        localAdvance(room, seatIndex);
      }
      // Đánh xong mà vòng reset ngay (những người khác đã bỏ lượt): vẫn giữ bài trên bàn
      if (!g.tableCombo) {
        g.shownCombo = check.combo;
        g.shownOwner = seatIndex;
      }
      emitLocalState();
      if (room.phase === 'playing') localScheduleBot(room);
    }

    function localApplyPass(room, seatIndex) {
      const g = room.game;
      if (!g || room.phase !== 'playing') return;
      if (g.currentTurn !== seatIndex) {
        if (cb.onError) cb.onError('Chưa tới lượt của bạn.');
        return;
      }
      if (!g.tableCombo) {
        if (cb.onError) cb.onError('Đang cầm cái, không được bỏ lượt.');
        return;
      }
      const seat = room.seats[seatIndex];
      seat.passed = true;
      seat.cutInDeclined = Rules.comboKey(g.tableCombo);
      seat.lastActionText = 'Bỏ lượt';
      g.lastEvent = { kind: 'pass', seatIndex, text: `${seat.name} bỏ lượt`, ts: Date.now() };
      const beaten = { combo: g.tableCombo, owner: g.tableOwner };
      localAdvance(room, seatIndex);
      // Vòng vừa reset: vẫn giữ bài lớn nhất trên bàn (máy cầm cái cũng chờ thêm một nhịp)
      if (!g.tableCombo) {
        g.shownCombo = beaten.combo;
        g.shownOwner = beaten.owner;
      }
      emitLocalState();
      if (room.phase === 'playing') localScheduleBot(room);
    }

    function bannerDelay(room) {
      const ev = room.game.lastEvent;
      if (ev && ev.kind === 'deal') return 1200; // chờ chia bài xong
      if (!ev || !ev.unstoppable) {
        // Máy cầm cái thì chờ một nhịp để mọi người kịp thấy bài vừa đánh
        return !room.game.tableCombo && room.game.shownCombo ? 1200 : 0;
      }
      return ev.kind === 'chop' ? 3800 : 1900;
    }

    function localScheduleBot(room) {
      clearLocalBotTimer();
      if (room.phase !== 'playing' || !room.game) return;
      const seatIdx = room.game.currentTurn;
      const seat = room.seats[seatIdx];
      if (!seat || !seat.isBot) return;

      localBotTimer = setTimeout(() => {
        if (!localRoom || localRoom.phase !== 'playing' || localRoom.game.currentTurn !== seatIdx) return;
        const oppCounts = localRoom.seats
          .filter((s, i) => s && i !== seatIdx && s.hand.length > 0)
          .map((s) => s.hand.length);
        const move = AI.chooseMove(seat.hand, localRoom.game.tableCombo, {
          mustInclude3S: localRoom.game.mustInclude3S,
          allowChop: localRoom.rules.allowChop,
          hasPassedRound: seat.passed,
          opponentCounts: oppCounts.length ? oppCounts : [13],
          room: localRoom,
          seat: seatIdx
        });
        if (move && move.length > 0) {
          localApplyPlay(localRoom, seatIdx, move.map((c) => c.id));
        } else if (localRoom.game.tableCombo) {
          localApplyPass(localRoom, seatIdx);
        }
      }, Math.max(bannerDelay(room) + 1400 + Math.floor(Math.random() * 200), (room.game.fxUntil || 0) - Date.now()));
    }

    // =========================================================
    // Public API
    // =========================================================
    function createRoom(options) {
      const opts = options || {};
      if (mode === 'online' && sendWs({ type: 'create_room', title: opts.title, rules: opts.rules, fillBots: opts.fillBots })) {
        return;
      }
      clearLocalBotTimer();
      const code = randomCode(6);
      localRoom = {
        code,
        title: opts.title || `Bàn của ${profile.name}`,
        hostId: clientId,
        soloOnly: Boolean(opts.soloOnly),
        phase: 'lobby',
        roundNumber: 0,
        lastWinnerSeat: null,
        rules: Object.assign(
          { allowChop: true, allowInstantWin: true, require3SFirstGame: true },
          opts.rules || {}
        ),
        seats: [
          {
            seatIndex: 0,
            playerId: clientId,
            name: profile.name,
            avatar: profile.avatar,
            styleId: profile.styleId,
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
        game: null
      };
      if (opts.fillBots) localFillBots(localRoom);
      if (opts.autoStart) localStartGame(localRoom);
      else emitLocalState();
    }

    function quickPlayVsAI(rules) {
      // Even in online mode, play-vs-AI runs cleanly through local engine OR server room!
      if (mode === 'online') {
        sendWs({ type: 'create_room', title: `Bàn đấu máy (${profile.name})`, rules, fillBots: true });
        // Give server a moment then auto-start if we receive lobby state via app.js flag
        return 'online_pending';
      }
      createRoom({
        title: `Bàn đấu máy (${profile.name})`,
        rules,
        fillBots: true,
        soloOnly: true,
        autoStart: true
      });
      return 'started';
    }

    function joinRoom(code) {
      const normalized = String(code || '').trim().toUpperCase();
      if (!normalized) {
        if (cb.onError) cb.onError('Vui lòng nhập mã bàn.');
        return;
      }
      if (mode === 'online' && sendWs({ type: 'join_room', code: normalized })) {
        return;
      }
      if (broadcastChannel) {
        broadcastChannel.postMessage({
          kind: 'join_request',
          code: normalized,
          clientId,
          name: profile.name,
          avatar: profile.avatar,
          styleId: profile.styleId
        });
        if (cb.onError) cb.onError('Chế độ Offline: hãy mở bàn ở tab khác cùng trình duyệt, hoặc chạy node server.js để chơi qua mạng.');
      } else if (cb.onError) {
        cb.onError('Chế độ Offline chưa kết nối server. Hãy chạy node server.js để tạo/vào bàn online.');
      }
    }

    function addBot() {
      if (mode === 'online' && sendWs({ type: 'add_bot' })) return;
      if (!localRoom || localRoom.phase === 'playing') return;
      const openIdx = localRoom.seats.findIndex((s) => s === null);
      if (openIdx === -1) return;
      const used = new Set(localRoom.seats.filter(Boolean).map((s) => s.name));
      const prof = pickBotProfile(used);
      localRoom.seats[openIdx] = {
        seatIndex: openIdx,
        playerId: `bot_${openIdx}_${Math.floor(Math.random() * 9999)}`,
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
      emitLocalState();
    }

    function removeSeat(seatIndex) {
      if (mode === 'online' && sendWs({ type: 'remove_seat', seatIndex })) return;
      if (!localRoom || localRoom.phase === 'playing') return;
      if (localRoom.seats[seatIndex] && localRoom.seats[seatIndex].isBot) {
        localRoom.seats[seatIndex] = null;
        emitLocalState();
      }
    }

    // Đổi bộ bài: báo cho cả bàn để mọi người thấy đúng bộ mình chọn
    function setStyle(styleId) {
      if (profile.styleId === styleId) return;
      profile.styleId = styleId;
      if (mode === 'online' && sendWs({ type: 'set_style' })) return;
      if (!localRoom) return;
      const seat = localRoom.seats.find((s) => s && s.playerId === clientId);
      if (!seat) return;
      if (localRoom.hostId === clientId) {
        seat.styleId = styleId;
        emitLocalState();
      } else if (broadcastChannel) {
        broadcastChannel.postMessage({ kind: 'client_action', code: localRoom.code, clientId, action: 'style', styleId });
      }
    }

    function updateRules(rules) {
      if (mode === 'online' && sendWs({ type: 'update_rules', rules })) return;
      if (!localRoom) return;
      localRoom.rules = Object.assign({}, localRoom.rules, rules);
      emitLocalState();
    }

    function startGame() {
      if (mode === 'online' && sendWs({ type: 'start_game' })) return;
      if (!localRoom || localRoom.phase === 'playing') return;
      localStartGame(localRoom);
    }

    function playCards(cardIds) {
      if (mode === 'online' && sendWs({ type: 'play_cards', cardIds })) return;
      if (!localRoom) return;
      const idx = localRoom.seats.findIndex((s) => s && s.playerId === clientId);
      if (idx === -1) return;
      if (localRoom.hostId === clientId) localApplyPlay(localRoom, idx, cardIds);
      else if (broadcastChannel) {
        broadcastChannel.postMessage({ kind: 'client_action', code: localRoom.code, clientId, action: 'play', cardIds });
      }
    }

    function passTurn() {
      if (mode === 'online' && sendWs({ type: 'pass_turn' })) return;
      if (!localRoom) return;
      const idx = localRoom.seats.findIndex((s) => s && s.playerId === clientId);
      if (idx === -1) return;
      if (localRoom.hostId === clientId) localApplyPass(localRoom, idx);
      else if (broadcastChannel) {
        broadcastChannel.postMessage({ kind: 'client_action', code: localRoom.code, clientId, action: 'pass' });
      }
    }

    function refreshRooms() {
      if (mode === 'online') sendWs({ type: 'list_rooms' });
    }

    function leaveRoom() {
      clearLocalBotTimer();
      if (mode !== 'online' && localRoom && !localRoom.soloOnly) {
        const idx = localRoom.seats.findIndex((s) => s && s.playerId === clientId);
        if (idx !== -1 && localRoom.hostId === clientId) localRemoveSeat(idx);
        else if (idx !== -1 && broadcastChannel) {
          broadcastChannel.postMessage({ kind: 'client_action', code: localRoom.code, clientId, action: 'leave' });
        }
      }
      localRoom = null;
      if (mode === 'online' && sendWs({ type: 'leave_room' })) return;
      if (cb.onLeftRoom) cb.onLeftRoom();
    }

    return {
      connectIfAvailable,
      setProfile,
      setStyle,
      getMode: () => mode,
      getClientId: () => clientId,
      createRoom,
      quickPlayVsAI,
      joinRoom,
      addBot,
      removeSeat,
      updateRules,
      startGame,
      playCards,
      passTurn,
      refreshRooms,
      leaveRoom
    };
  }

  root.TLMN.Network = { createNetworkClient };
})(typeof globalThis !== 'undefined' ? globalThis : window);
