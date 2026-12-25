(function () {
  'use strict';

  const Rules = window.TLMN.Rules;
  const AI = window.TLMN.AI;
  const CardStyles = window.TLMN.CardStyles;
  const Audio = window.TLMN.Audio;
  const Atmosphere = window.TLMN.Atmosphere;
  const Network = window.TLMN.Network;
  const SharedConfig = window.TLMN.Config;

  let activeGameConfig = SharedConfig ? SharedConfig.cloneDefaults() : null;

  const STORAGE_PROFILE = 'tlmn_player_profile_v1';
  const STORAGE_DIFF = 'tlmn_ai_difficulty_v1';

  // State
  let atmosphere = null;
  let roomState = null;
  let selectedIds = new Set();
  let hintedIds = new Set();
  let sortMode = 'value'; // 'value' | 'group'
  let lastEventTs = 0;
  let lastRenderedTableKey = '';
  let lastRenderedHandKey = '';
  let pendingAutoStartOnline = false;
  let shownResultsRound = -1;
  let isDraggingSelect = false;
  let dragTargetState = true;
  let dragSeenIds = new Set();
  let activeEmotes = new Map(); // seatIndex -> { text, timeoutId }

  // Load saved profile & difficulty
  const savedProfile = (() => {
    try {
      const p = JSON.parse(localStorage.getItem(STORAGE_PROFILE) || '{}');
      return {
        name: (p.name || 'Khách Miền Tây').slice(0, 18),
        avatar: p.avatar || '😊'
      };
    } catch (_) {
      return { name: 'Khách Miền Tây', avatar: '😊' };
    }
  })();

  let selectedDifficulty = (() => {
    try {
      const d = localStorage.getItem(STORAGE_DIFF);
      return ['easy', 'medium', 'hard'].includes(d) ? d : 'medium';
    } catch (_) {
      return 'medium';
    }
  })();

  // DOM helper
  const $ = (id) => document.getElementById(id);

  // Views
  function showView(viewId) {
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
    const target = $(viewId);
    if (target) target.classList.add('active');
  }

  function showToast(msg, kind) {
    const container = $('toastContainer');
    const el = document.createElement('div');
    el.className = `toast ${kind || ''}`;
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 2800);
  }

  function showDramaticBanner(title, sub, slashColor) {
    const banner = $('dramaticBanner');
    $('dramaticTitle').textContent = title;
    $('dramaticSub').textContent = sub || '';
    banner.classList.remove('hidden');
    // Reset CSS animation
    banner.style.animation = 'none';
    void banner.offsetWidth;
    banner.style.animation = '';
    if (atmosphere) atmosphere.triggerSlash(slashColor || '#d6ecff');
    clearTimeout(showDramaticBanner._timer);
    showDramaticBanner._timer = setTimeout(() => banner.classList.add('hidden'), 1900);
  }

  function openModal(id) {
    const el = $(id);
    if (el) el.classList.remove('hidden');
  }

  function closeModal(id) {
    const el = $(id);
    if (el) el.classList.add('hidden');
  }

  // Network setup
  const net = Network.createNetworkClient({
    onStatus(status) {
      const badge = $('connBadgeHome');
      badge.classList.toggle('online', status.mode === 'online');
      badge.querySelector('.status-text').textContent = status.label;
      $('liveRoomsSection').classList.toggle('hidden', status.mode !== 'online');
    },
    onRoomList(list) {
      const wrap = $('liveRoomsList');
      wrap.innerHTML = '';
      if (!list || list.length === 0) {
        wrap.innerHTML = '<div class="muted-text tiny">Chưa có bàn nào đang mở. Hãy bấm "Tạo bàn chơi"!</div>';
        return;
      }
      list.forEach((r) => {
        const row = document.createElement('div');
        row.className = 'room-row-item';
        row.innerHTML = `
          <div>
            <strong>${escapeHtml(r.title)}</strong>
            <small>#${r.code} • ${r.players}/4</small>
          </div>
          <button class="btn btn-outline btn-sm" type="button" ${r.phase === 'playing' ? 'disabled' : ''}>
            ${r.phase === 'playing' ? 'Đang chơi' : 'Vào'}
          </button>
        `;
        const btn = row.querySelector('button');
        if (r.phase !== 'playing') {
          btn.addEventListener('click', () => {
            syncProfile();
            net.joinRoom(r.code);
          });
        }
        wrap.appendChild(row);
      });
    },
    onRoomState(state) {
      const prevPhase = roomState ? roomState.phase : null;
      const prevTurn = roomState && roomState.game ? roomState.game.currentTurn : null;
      roomState = state;

      // If quickPlayVsAI created an online room, start it immediately
      if (pendingAutoStartOnline && state.phase === 'lobby' && state.hostId === net.getClientId()) {
        pendingAutoStartOnline = false;
        net.startGame();
        return;
      }

      if (state.phase === 'lobby') {
        shownResultsRound = -1;
        closeModal('modalResults');
        showView('viewLobby');
        renderLobby();
      } else {
        if (prevPhase !== 'playing' && state.phase === 'playing') {
          selectedIds.clear();
          hintedIds.clear();
          lastRenderedTableKey = '';
          lastRenderedHandKey = '';
          closeModal('modalResults');
          Audio.sfxDeal();
        }
        showView('viewTable');
        renderTable(prevTurn);
        handleLastEventSound();

        if (state.phase === 'ended' && state.game && state.game.results && shownResultsRound !== state.roundNumber) {
          shownResultsRound = state.roundNumber;
          setTimeout(() => showResultsModal(state), 750);
        }
      }
    },
    onEmote(evt) {
      showSeatBubble(evt.seatIndex, evt.text);
    },
    onError(msg) {
      Audio.sfxError();
      showToast(msg, 'error');
    },
    onLeftRoom() {
      roomState = null;
      selectedIds.clear();
      hintedIds.clear();
      lastRenderedTableKey = '';
      lastRenderedHandKey = '';
      closeModal('modalResults');
      showView('viewHome');
      net.refreshRooms();
    }
  });

  function escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, (m) => {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m];
    });
  }

  function syncProfile() {
    const name = ($('playerNameInput').value || '').trim().slice(0, 18) || 'Khách Miền Tây';
    savedProfile.name = name;
    try {
      localStorage.setItem(STORAGE_PROFILE, JSON.stringify(savedProfile));
    } catch (_) {}
    net.setProfile(savedProfile);
  }

  function getViewerSeatIndex() {
    if (!roomState) return 0;
    return roomState.viewerSeatIndex >= 0 ? roomState.viewerSeatIndex : 0;
  }

  function getViewerSeat() {
    if (!roomState) return null;
    return roomState.seats[getViewerSeatIndex()] || null;
  }

  function isMyTurn() {
    return (
      roomState &&
      roomState.phase === 'playing' &&
      roomState.game &&
      roomState.game.currentTurn === getViewerSeatIndex()
    );
  }

  // Handle SFX and dramatic banners for latest game event
  function handleLastEventSound() {
    const g = roomState && roomState.game;
    if (!g || !g.lastEvent || g.lastEvent.ts === lastEventTs) return;
    lastEventTs = g.lastEvent.ts;

    switch (g.lastEvent.kind) {
      case 'play':
        Audio.sfxCardPlay(g.tableCombo ? g.tableCombo.length : 1);
        if (g.cutInSeat !== null && g.cutInSeat !== undefined) {
          showDramaticBanner('CẮT VÒNG!', g.lastEvent.text, '#8be9ff');
        }
        break;
      case 'chop':
        Audio.sfxChop();
        showDramaticBanner('CHẶT ĐẸP!', g.lastEvent.text, '#ffd177');
        break;
      case 'instant_win':
        Audio.sfxWin();
        showDramaticBanner('TỚI TRẮNG!', g.lastEvent.text, '#ffd177');
        break;
      case 'pass':
        Audio.sfxPass();
        break;
      case 'round_end': {
        const myIdx = getViewerSeatIndex();
        if (g.results && g.results[0] && g.results[0].seatIndex === myIdx) Audio.sfxWin();
        else Audio.sfxLose();
        break;
      }
      default:
        break;
    }
  }

  // =========================================================
  // RENDER: Lobby
  // =========================================================
  function renderLobby() {
    if (!roomState) return;
    const isHost = roomState.hostId === net.getClientId();
    $('lobbyRoomTitle').textContent = roomState.title;
    $('lobbyRoomCode').textContent = roomState.code;

    const notice = $('lobbyModeNotice');
    if (net.getMode() === 'online') {
      notice.innerHTML =
        'Đang kết nối <strong>Trực tuyến</strong>. Chia sẻ mã bàn hoặc link cho bạn bè cùng mạng Wi-Fi để vào chơi chung!';
    } else {
      notice.innerHTML =
        'Đang ở chế độ <strong>Offline / Local</strong>. Bạn có thể bấm <em>+ Thêm máy</em> để chơi ngay, hoặc mở bàn bằng <code>node server.js</code> để chơi cùng bạn bè qua mạng.';
    }

    const grid = $('lobbySeatsGrid');
    grid.innerHTML = '';
    for (let i = 0; i < 4; i++) {
      const s = roomState.seats[i];
      const div = document.createElement('div');
      if (!s) {
        div.className = 'lobby-seat empty';
        div.innerHTML = `
          <div class="lobby-seat-avatar">＋</div>
          <div class="lobby-seat-info">
            <strong>Ghế trống #${i + 1}</strong>
            <small>Chờ người vào hoặc thêm máy</small>
          </div>
        `;
      } else {
        const isSeatHost = s.playerId === roomState.hostId;
        div.className = `lobby-seat ${isSeatHost ? 'is-host' : ''}`;
        div.innerHTML = `
          <div class="lobby-seat-avatar">${escapeHtml(s.avatar || '🧑')}</div>
          <div class="lobby-seat-info">
            <strong>${escapeHtml(s.name)} ${isSeatHost ? '👑' : ''}</strong>
            <small>${s.isBot ? 'Máy (AI)' : isSeatHost ? 'Chủ bàn' : 'Người chơi'}</small>
          </div>
        `;
        if (isHost && s.isBot) {
          const rm = document.createElement('button');
          rm.className = 'btn btn-ghost btn-sm';
          rm.type = 'button';
          rm.textContent = 'Gỡ';
          rm.addEventListener('click', () => net.removeSeat(i));
          div.appendChild(rm);
        }
      }
      grid.appendChild(div);
    }

    // Rule checkboxes
    const allowChop = $('ruleAllowChop');
    const instantWin = $('ruleInstantWin');
    const req3S = $('ruleRequire3S');
    allowChop.checked = roomState.rules.allowChop !== false;
    instantWin.checked = roomState.rules.allowInstantWin !== false;
    req3S.checked = roomState.rules.require3SFirstGame !== false;
    allowChop.disabled = !isHost;
    instantWin.disabled = !isHost;
    req3S.disabled = !isHost;

    $('btnAddBotLobby').disabled = !isHost || roomState.seats.every(Boolean);
    $('btnStartGame').disabled = !isHost;
    $('btnStartGame').textContent = isHost ? 'Bắt đầu ván bài' : 'Chờ chủ bàn...';
  }

  // =========================================================
  // RENDER: Game Table
  // =========================================================
  function renderTable(prevTurn) {
    if (!roomState || !roomState.game) return;
    const g = roomState.game;
    const myIdx = getViewerSeatIndex();

    $('hudRoomCode').textContent = roomState.code;
    $('hudRoundNum').textContent = String(roomState.roundNumber || 1);

    // Notify subtle chime when it becomes viewer's turn
    if (prevTurn !== null && prevTurn !== myIdx && g.currentTurn === myIdx && roomState.phase === 'playing') {
      Audio.sfxYourTurn();
    }

    // Relative mapping: bottom = myIdx, right = (myIdx+1)%4, top = (myIdx+2)%4, left = (myIdx+3)%4
    const oppMap = [
      { id: 'seatRight', seatIdx: (myIdx + 1) % 4 },
      { id: 'seatTop', seatIdx: (myIdx + 2) % 4 },
      { id: 'seatLeft', seatIdx: (myIdx + 3) % 4 }
    ];

    for (const item of oppMap) {
      renderOpponentSeat($(item.id), roomState.seats[item.seatIdx], item.seatIdx, g);
    }

    // Self badge
    const me = getViewerSeat();
    const selfBadge = $('selfSeatBadge');
    selfBadge.classList.toggle('is-turn', g.currentTurn === myIdx && roomState.phase === 'playing');
    if (me) {
      selfBadge.innerHTML = `
        <div class="seat-avatar">${escapeHtml(me.avatar || '🧑')}</div>
        <div class="seat-meta">
          <div class="seat-name">${escapeHtml(me.name)}</div>
          <div class="seat-score">${me.score >= 0 ? '+' : ''}${me.score} điểm${me.finishRank ? ` • Về #${me.finishRank}` : ''}</div>
        </div>
      `;
      const activeBubble = activeEmotes.get(myIdx);
      if (activeBubble) {
        const b = document.createElement('div');
        b.className = 'seat-bubble';
        b.textContent = activeBubble.text;
        selfBadge.appendChild(b);
      }
    }

    // Center table cards & status text
    $('tableEventText').textContent =
      (g.lastEvent && g.lastEvent.text) ||
      (g.currentTurn === myIdx ? 'Lượt của bạn!' : `Lượt của ${roomState.seats[g.currentTurn].name}`);

    const comboWrap = $('tableComboCards');
    const comboLabel = $('tableComboLabel');
    const styleId = CardStyles.getCurrentStyleId();
    const tableKey =
      g.tableCombo && g.tableCombo.cards && g.tableCombo.cards.length > 0
        ? `${styleId}|${g.tableOwner}|${g.tableCombo.cards.map((c) => c.id).join(',')}`
        : '';

    // Only re-render center cards (and play drop animation) when the played combo actually changes
    if (tableKey !== lastRenderedTableKey) {
      lastRenderedTableKey = tableKey;
      comboWrap.innerHTML = '';
      if (g.tableCombo && g.tableCombo.cards && g.tableCombo.cards.length > 0) {
        const cards = g.tableCombo.cards;
        cards.forEach((c, idx) => {
          const el = CardStyles.createCardElement(c, { size: 'table' });
          const tilt = (idx - (cards.length - 1) / 2) * 3.5;
          el.style.setProperty('--tilt', `${tilt}deg`);
          el.style.transform = `rotate(${tilt}deg)`;
          comboWrap.appendChild(el);
        });
        comboLabel.textContent = g.tableCombo.label;
        comboLabel.classList.remove('hidden');
      } else {
        comboLabel.classList.add('hidden');
      }
    }

    renderHand();
    updateActionControls();
  }

  function renderOpponentSeat(container, seat, seatIdx, g) {
    container.innerHTML = '';
    if (!seat) return;

    const isTurn = roomState.phase === 'playing' && g.currentTurn === seatIdx;
    const cardBox = document.createElement('div');
    cardBox.className = `seat-card ${isTurn ? 'is-turn' : ''} ${seat.passed ? 'is-passed' : ''}`;
    cardBox.innerHTML = `
      <div class="seat-avatar">${escapeHtml(seat.avatar || '🧑')}</div>
      <div class="seat-meta">
        <div class="seat-name">${escapeHtml(seat.name)}</div>
        <div class="seat-score">${seat.score >= 0 ? '+' : ''}${seat.score} đ</div>
      </div>
    `;

    const bubble = activeEmotes.get(seatIdx);
    if (bubble) {
      const bEl = document.createElement('div');
      bEl.className = 'seat-bubble';
      bEl.textContent = bubble.text;
      cardBox.appendChild(bEl);
    }
    container.appendChild(cardBox);

    if (seat.cardCount > 0) {
      const row = document.createElement('div');
      row.className = 'seat-cards-row';
      const stack = document.createElement('div');
      stack.className = 'seat-mini-stack';
      const showCount = Math.min(seat.cardCount, 5);
      for (let i = 0; i < showCount; i++) {
        stack.appendChild(CardStyles.createCardBackElement({ size: 'mini' }));
      }
      const badge = document.createElement('span');
      badge.className = 'seat-count-badge';
      badge.textContent = `${seat.cardCount} lá`;
      row.appendChild(stack);
      row.appendChild(badge);
      container.appendChild(row);
    }

    if (seat.finishRank) {
      const tag = document.createElement('div');
      tag.className = 'seat-action-tag win';
      tag.textContent = `Về #${seat.finishRank}`;
      container.appendChild(tag);
    } else if (seat.passed) {
      const tag = document.createElement('div');
      tag.className = 'seat-action-tag pass';
      tag.textContent = 'Bỏ lượt';
      container.appendChild(tag);
    } else if (seat.lastActionText) {
      const tag = document.createElement('div');
      tag.className = 'seat-action-tag';
      tag.textContent = seat.lastActionText;
      container.appendChild(tag);
    }
  }

  function getSortedHand(hand) {
    if (!hand) return [];
    return sortMode === 'group' ? Rules.sortByGroup(hand) : Rules.sortByValue(hand);
  }

  function renderHand(force) {
    const me = getViewerSeat();
    const wrap = $('handCards');
    if (!me || !me.hand) {
      wrap.innerHTML = '';
      lastRenderedHandKey = '';
      return;
    }

    const hand = getSortedHand(me.hand);
    // Clean stale selections
    const validIdSet = new Set(hand.map((c) => c.id));
    for (const id of Array.from(selectedIds)) {
      if (!validIdSet.has(id)) selectedIds.delete(id);
    }

    const styleId = CardStyles.getCurrentStyleId();
    const handKey = `${styleId}|${sortMode}|${hand.map((c) => c.id).join(',')}`;
    // Avoid rebuilding player hand DOM on pass/emote/turn changes (just sync selection/hint classes)
    if (!force && handKey === lastRenderedHandKey && wrap.children.length === hand.length) {
      wrap.querySelectorAll('.playing-card').forEach((el) => {
        const id = el.dataset.cardId;
        el.classList.toggle('selected', selectedIds.has(id));
        el.classList.toggle('hinted', hintedIds.has(id));
      });
      return;
    }
    lastRenderedHandKey = handKey;
    wrap.innerHTML = '';

    // Dynamically adjust overlap to fit screen cleanly with zero horizontal scrollbar
    const count = hand.length;
    const availWidth = Math.min(window.innerWidth - 72, 900);
    const cardW = window.innerWidth <= 760 ? 64 : 78;
    let overlap = -26;
    if (count > 1) {
      const step = Math.min(cardW - 18, Math.max(20, (availWidth - cardW) / (count - 1)));
      overlap = Math.floor(step - cardW);
    }
    wrap.style.setProperty('--card-overlap', `${overlap}px`);
    wrap.style.setProperty('--card-overlap-mobile', `${overlap}px`);

    hand.forEach((card, idx) => {
      const el = CardStyles.createCardElement(card, {
        size: 'normal',
        selected: selectedIds.has(card.id),
        hinted: hintedIds.has(card.id)
      });
      el.style.zIndex = String(idx + 1);

      // Click / drag multi-select
      el.addEventListener('pointerdown', (e) => {
        if (e.button !== undefined && e.button !== 0) return;
        Audio.unlock();
        isDraggingSelect = true;
        dragSeenIds = new Set([card.id]);
        dragTargetState = !selectedIds.has(card.id);
        hintedIds.clear();
        toggleCardSelection(card.id, dragTargetState);
      });

      el.addEventListener('pointerenter', () => {
        if (!isDraggingSelect || dragSeenIds.has(card.id)) return;
        dragSeenIds.add(card.id);
        toggleCardSelection(card.id, dragTargetState);
      });

      // Double-click shortcut: play single card immediately if legal
      el.addEventListener('dblclick', () => {
        if (!isMyTurn()) return;
        const g = roomState.game;
        const check = Rules.validatePlay([card], g.tableCombo, {
          mustInclude3S: g.mustInclude3S,
          allowChop: roomState.rules.allowChop,
          hasPassedRound: me.passed
        });
        if (check.ok) {
          selectedIds.clear();
          net.playCards([card.id]);
        }
      });

      wrap.appendChild(el);
    });
  }

  function toggleCardSelection(cardId, forceState) {
    const next = forceState !== undefined ? forceState : !selectedIds.has(cardId);
    if (next) selectedIds.add(cardId);
    else selectedIds.delete(cardId);
    Audio.sfxSelect();

    document.querySelectorAll('#handCards .playing-card').forEach((el) => {
      const id = el.dataset.cardId;
      el.classList.toggle('selected', selectedIds.has(id));
      el.classList.remove('hinted');
    });
    updateActionControls();
  }

  function getSelectedCards() {
    const me = getViewerSeat();
    if (!me || !me.hand) return [];
    return me.hand.filter((c) => selectedIds.has(c.id));
  }

  function updateActionControls() {
    const g = roomState && roomState.game;
    const me = getViewerSeat();
    const myTurn = isMyTurn();
    const reasonEl = $('playHintReason');
    const btnPlay = $('btnPlay');
    const btnPass = $('btnPass');
    const btnHint = $('btnHint');

    if (!g || !me || roomState.phase !== 'playing') {
      btnPlay.disabled = true;
      btnPass.disabled = true;
      btnHint.disabled = true;
      reasonEl.textContent = '';
      return;
    }

    const canCutIn =
      !myTurn &&
      roomState.rules.allowChop &&
      g.tableCombo &&
      Rules.hasFourPairSeqCutIn(me.hand || [], g.tableCombo, roomState.rules);

    const selected = getSelectedCards();
    const check =
      selected.length > 0
        ? Rules.validatePlay(selected, g.tableCombo, {
            mustInclude3S: g.mustInclude3S && myTurn,
            allowChop: roomState.rules.allowChop,
            hasPassedRound: me.passed
          })
        : null;

    btnPass.disabled = !myTurn || !g.tableCombo;
    btnHint.disabled = !myTurn && !canCutIn;

    if (myTurn) {
      if (selected.length === 0) {
        btnPlay.disabled = true;
        reasonEl.className = 'play-hint-reason';
        reasonEl.textContent = g.mustInclude3S
          ? 'Lượt của bạn — ván đầu phải đánh có lá 3♠'
          : g.tableCombo
          ? 'Lượt của bạn — chọn bài để đè hoặc Bỏ lượt'
          : 'Bạn đang cầm cái — chọn bộ bài để mở vòng';
      } else if (check && check.ok) {
        btnPlay.disabled = false;
        reasonEl.className = 'play-hint-reason ok';
        reasonEl.textContent = check.isChop
          ? `🔥 ${check.chopText || `Chặt bằng ${check.combo.label}!`}`
          : `✓ Hợp lệ: ${check.combo.label}`;
      } else {
        btnPlay.disabled = true;
        reasonEl.className = 'play-hint-reason err';
        reasonEl.textContent = (check && check.reason) || 'Bộ bài chưa hợp lệ';
      }
    } else if (canCutIn) {
      reasonEl.className = 'play-hint-reason ok';
      if (check && check.ok && check.combo.type === 'four_pair_seq') {
        btnPlay.disabled = false;
        reasonEl.textContent = '⚡ Bấm Đánh bài để CẮT VÒNG bằng 4 Đôi Thông!';
      } else {
        btnPlay.disabled = true;
        reasonEl.textContent = '⚡ Bạn có 4 Đôi Thông — có thể cắt vòng ngay!';
      }
    } else {
      btnPlay.disabled = true;
      reasonEl.className = 'play-hint-reason';
      const curSeat = roomState.seats[g.currentTurn];
      reasonEl.textContent = curSeat ? `Đang chờ ${curSeat.name} đánh...` : '';
    }
  }

  function showSeatBubble(seatIndex, text) {
    if (activeEmotes.has(seatIndex)) {
      clearTimeout(activeEmotes.get(seatIndex).timeoutId);
    }
    const timeoutId = setTimeout(() => {
      activeEmotes.delete(seatIndex);
      if (roomState && roomState.phase !== 'lobby') renderTable(roomState.game.currentTurn);
    }, 3000);
    activeEmotes.set(seatIndex, { text, timeoutId });
    if (roomState && roomState.phase !== 'lobby') renderTable(roomState.game.currentTurn);
  }

  // =========================================================
  // MODALS: Results & Card Style Studio
  // =========================================================
  function showResultsModal(state) {
    const g = state.game;
    if (!g || !g.results) return;
    $('resultsTitle').textContent = g.instantWin ? g.instantWin.label : `Kết Quả Ván ${state.roundNumber}`;

    const list = $('resultsList');
    list.innerHTML = '';
    g.results.forEach((r) => {
      const row = document.createElement('div');
      row.className = `result-row rank-${r.rank}`;
      const tagsHtml = (r.tags || []).map((t) => `<span class="result-tag">${escapeHtml(t)}</span>`).join('');
      row.innerHTML = `
        <div class="result-rank">${r.rank}</div>
        <div class="seat-avatar">${escapeHtml(r.avatar || '🧑')}</div>
        <div class="result-info">
          <strong>${escapeHtml(r.name)} ${r.remainingCards > 0 ? `<small style="opacity:0.7">(còn ${r.remainingCards} lá)</small>` : ''}</strong>
          <div class="result-tags">${tagsHtml}</div>
        </div>
        <div class="result-delta ${r.delta >= 0 ? 'pos' : 'neg'}">
          ${r.delta >= 0 ? '+' : ''}${r.delta}
          <div class="result-total">Tổng: ${r.totalScore}</div>
        </div>
      `;
      list.appendChild(row);
    });

    const isHost = state.hostId === net.getClientId();
    $('btnResultNext').disabled = !isHost;
    $('btnResultNext').textContent = isHost ? 'Ván mới' : 'Chờ chủ bàn...';
    openModal('modalResults');
  }

  function renderStylePreviewStrip() {
    const cur = CardStyles.getCurrentStyle();
    $('homeCurrentStyleName').textContent = cur.name;
    const strip = $('homeStylePreview');
    strip.innerHTML = '';
    const sampleCards = [
      Rules.createCard(12, 3), // 2♥
      Rules.createCard(11, 0), // A♠
      Rules.createCard(9, 2)   // Q♦
    ];
    sampleCards.forEach((c) => {
      strip.appendChild(CardStyles.createCardElement(c, { size: 'preview', styleId: cur.id }));
    });
  }

  function renderStyleGrid() {
    const grid = $('styleGrid');
    grid.innerHTML = '';
    const curId = CardStyles.getCurrentStyleId();
    const sampleCards = [
      Rules.createCard(12, 3), // 2♥
      Rules.createCard(10, 0), // K♠
      Rules.createCard(7, 2)   // 10♦
    ];

    CardStyles.getStyles().forEach((style) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `style-option ${style.id === curId ? 'active' : ''}`;
      btn.innerHTML = `
        <div class="style-option-head">
          <strong>${escapeHtml(style.name)}</strong>
          <span class="badge-pill">${escapeHtml(style.badge)}</span>
        </div>
        <p>${escapeHtml(style.subtitle)}</p>
        <div class="style-option-cards"></div>
      `;
      const row = btn.querySelector('.style-option-cards');
      sampleCards.forEach((c) => {
        row.appendChild(CardStyles.createCardElement(c, { size: 'preview', styleId: style.id }));
      });
      row.appendChild(CardStyles.createCardBackElement({ size: 'preview', styleId: style.id }));
      btn.addEventListener('click', () => {
        CardStyles.setStyle(style.id);
        renderStyleGrid();
        renderStylePreviewStrip();
        showToast(`Đã đổi sang bộ bài "${style.name}"`, 'ok');
      });
      grid.appendChild(btn);
    });
  }

  function applyPublicConfig(cfg) {
    if (!cfg || !SharedConfig) return;
    activeGameConfig = SharedConfig.mergeConfig(cfg);
    CardStyles.applyAdminConfig(activeGameConfig);

    // Branding
    if (activeGameConfig.branding) {
      if (activeGameConfig.branding.title && $('heroTitle')) {
        $('heroTitle').textContent = activeGameConfig.branding.title;
        document.title = `${activeGameConfig.branding.title} — Đêm Trăng Sông Nước Miền Tây`;
      }
      if (activeGameConfig.branding.subtitle && $('heroSubtitle')) {
        $('heroSubtitle').textContent = activeGameConfig.branding.subtitle;
      }
      if (activeGameConfig.branding.crestLabel && $('heroCrestLabel')) {
        $('heroCrestLabel').textContent = activeGameConfig.branding.crestLabel;
      }
      const ann = $('heroAnnouncement');
      if (ann) {
        if (activeGameConfig.branding.announcement) {
          ann.textContent = activeGameConfig.branding.announcement;
          ann.classList.remove('hidden');
        } else {
          ann.classList.add('hidden');
        }
      }
    }

    // Default difficulty (if user hasn't explicitly chosen one)
    if (!localStorage.getItem(STORAGE_DIFF) && activeGameConfig.defaultRules && activeGameConfig.defaultRules.difficulty) {
      selectedDifficulty = activeGameConfig.defaultRules.difficulty;
      document.querySelectorAll('#homeDifficultyGroup .seg-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.diff === selectedDifficulty);
      });
    }

    // Room creation & Emotes toggles
    if (activeGameConfig.defaultRules) {
      const allowRoom = activeGameConfig.defaultRules.allowCreateRoom !== false;
      $('btnCreateRoom').disabled = !allowRoom;
      $('btnCreateRoom').title = allowRoom ? '' : 'Admin đang tạm khóa tạo bàn mới';
      const allowEmotes = activeGameConfig.defaultRules.allowEmotes !== false;
      const emoteWrap = document.querySelector('.emote-wrap');
      if (emoteWrap) emoteWrap.classList.toggle('hidden', !allowEmotes);
    }

    renderStylePreviewStrip();
    if (!$('modalStyle').classList.contains('hidden')) renderStyleGrid();
  }

  // Load config published by Admin: try /api/config first, then Firestore REST API fallback
  async function loadPublishedConfig() {
    if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
      try {
        const res = await fetch('/api/config', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          if (data && data.version) {
            applyPublicConfig(data);
          }
        }
      } catch (_) {}
    }

    // Also pull latest published config from Firebase Firestore REST API (works even on static hosts!)
    if (SharedConfig && SharedConfig.FIREBASE_CONFIG && SharedConfig.FIRESTORE_DOC_PATH) {
      try {
        const fb = SharedConfig.FIREBASE_CONFIG;
        const p = SharedConfig.FIRESTORE_DOC_PATH;
        const url = `https://firestore.googleapis.com/v1/projects/${fb.projectId}/databases/(default)/documents/${p.collection}/${p.docId}?key=${fb.apiKey}`;
        const res = await fetch(url, { cache: 'no-store' });
        if (res.ok) {
          const doc = await res.json();
          const jsonStr = doc && doc.fields && doc.fields.payloadJson && doc.fields.payloadJson.stringValue;
          if (jsonStr) {
            const parsed = JSON.parse(jsonStr);
            if (!activeGameConfig.updatedAt || (parsed.updatedAt && parsed.updatedAt >= activeGameConfig.updatedAt)) {
              applyPublicConfig(parsed);
            }
          }
        }
      } catch (_) {}
    }
  }

  function syncAudioButtons() {
    const muted = Audio.isMuted();
    const amb = Audio.isAmbientEnabled();
    ['btnMuteHome', 'btnMuteLobby', 'btnMuteTable'].forEach((id) => {
      const el = $(id);
      if (el) {
        el.textContent = muted ? '🔇' : '🔊';
        el.classList.toggle('active', !muted);
      }
    });
    ['btnAmbientHome', 'btnAmbientTable'].forEach((id) => {
      const el = $(id);
      if (el) {
        el.classList.toggle('active', amb && !muted);
        el.title = amb ? 'Tắt tiếng sông đêm' : 'Bật tiếng sông đêm';
      }
    });
  }

  // =========================================================
  // Wire Event Listeners
  // =========================================================
  function bindEvents() {
    // Stop drag-select on pointerup anywhere
    window.addEventListener('pointerup', () => {
      isDraggingSelect = false;
      dragSeenIds.clear();
    });

    // Re-render hand overlap on resize
    window.addEventListener('resize', () => {
      if (roomState && roomState.phase === 'playing') renderHand(true);
    });

    // React to card style changes anywhere in the app
    window.addEventListener('tlmn:cardstylechange', () => {
      lastRenderedTableKey = '';
      lastRenderedHandKey = '';
      renderStylePreviewStrip();
      if (roomState && roomState.phase !== 'lobby') {
        renderTable(roomState.game ? roomState.game.currentTurn : null);
      }
    });

    // Profile inputs
    $('playerNameInput').value = savedProfile.name;
    document.querySelectorAll('#avatarPicker .avatar-btn').forEach((btn) => {
      btn.classList.toggle('selected', btn.dataset.avatar === savedProfile.avatar);
      btn.addEventListener('click', () => {
        document.querySelectorAll('#avatarPicker .avatar-btn').forEach((b) => b.classList.remove('selected'));
        btn.classList.add('selected');
        savedProfile.avatar = btn.dataset.avatar;
        syncProfile();
      });
    });

    // Difficulty selector
    document.querySelectorAll('#homeDifficultyGroup .seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.diff === selectedDifficulty);
      btn.addEventListener('click', () => {
        selectedDifficulty = btn.dataset.diff;
        try {
          localStorage.setItem(STORAGE_DIFF, selectedDifficulty);
        } catch (_) {}
        document.querySelectorAll('#homeDifficultyGroup .seg-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
      });
    });

    // Home primary actions
    $('btnQuickAI').addEventListener('click', () => {
      Audio.unlock();
      syncProfile();
      const def = (activeGameConfig && activeGameConfig.defaultRules) || {};
      const res = net.quickPlayVsAI({
        allowChop: def.allowChop !== false,
        allowInstantWin: def.allowInstantWin !== false,
        require3SFirstGame: def.require3SFirstGame !== false,
        difficulty: selectedDifficulty
      });
      if (res === 'online_pending') pendingAutoStartOnline = true;
    });

    $('btnCreateRoom').addEventListener('click', () => {
      Audio.unlock();
      syncProfile();
      pendingAutoStartOnline = false;
      const def = (activeGameConfig && activeGameConfig.defaultRules) || {};
      net.createRoom({
        title: `Bàn của ${savedProfile.name}`,
        rules: {
          allowChop: def.allowChop !== false,
          allowInstantWin: def.allowInstantWin !== false,
          require3SFirstGame: def.require3SFirstGame !== false,
          difficulty: selectedDifficulty
        },
        fillBots: false
      });
    });

    $('btnJoinRoom').addEventListener('click', () => {
      Audio.unlock();
      syncProfile();
      net.joinRoom($('joinCodeInput').value);
    });

    $('joinCodeInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') $('btnJoinRoom').click();
    });

    $('btnRefreshRooms').addEventListener('click', () => net.refreshRooms());

    // Lobby actions
    $('btnLeaveLobby').addEventListener('click', () => net.leaveRoom());
    $('btnAddBotLobby').addEventListener('click', () => net.addBot());
    $('btnStartGame').addEventListener('click', () => {
      Audio.unlock();
      net.startGame();
    });

    ['ruleAllowChop', 'ruleInstantWin', 'ruleRequire3S'].forEach((id) => {
      $(id).addEventListener('change', () => {
        net.updateRules({
          allowChop: $('ruleAllowChop').checked,
          allowInstantWin: $('ruleInstantWin').checked,
          require3SFirstGame: $('ruleRequire3S').checked
        });
      });
    });

    $('btnCopyCode').addEventListener('click', () => {
      if (!roomState) return;
      navigator.clipboard?.writeText(roomState.code).then(
        () => showToast(`Đã chép mã bàn: ${roomState.code}`, 'ok'),
        () => showToast(`Mã bàn: ${roomState.code}`)
      );
    });

    $('btnCopyLink').addEventListener('click', () => {
      if (!roomState) return;
      const url = `${window.location.origin}${window.location.pathname}?room=${roomState.code}`;
      navigator.clipboard?.writeText(url).then(
        () => showToast('Đã chép link mời bạn bè!', 'ok'),
        () => showToast(url)
      );
    });

    // Table actions
    $('btnLeaveTable').addEventListener('click', () => {
      if (roomState && roomState.phase === 'playing') {
        if (!confirm('Bạn muốn rời bàn và quay về sảnh?')) return;
      }
      net.leaveRoom();
    });

    $('btnSort').addEventListener('click', () => {
      sortMode = sortMode === 'value' ? 'group' : 'value';
      $('btnSort').textContent = sortMode === 'group' ? '⇅ Xếp giá trị' : '⇅ Xếp bộ';
      Audio.sfxSelect();
      renderHand();
    });

    $('btnHint').addEventListener('click', () => {
      const me = getViewerSeat();
      const g = roomState && roomState.game;
      if (!me || !g) return;
      const hint = AI.getHint(me.hand, g.tableCombo, {
        mustInclude3S: g.mustInclude3S && isMyTurn(),
        allowChop: roomState.rules.allowChop,
        hasPassedRound: me.passed
      });
      if (!hint || hint.length === 0) {
        showToast('Không có bài đủ lớn để đè — hãy Bỏ lượt!');
        return;
      }
      selectedIds = new Set(hint.map((c) => c.id));
      hintedIds = new Set(selectedIds);
      Audio.sfxSelect();
      renderHand();
      updateActionControls();
    });

    $('btnClearSel').addEventListener('click', () => {
      selectedIds.clear();
      hintedIds.clear();
      renderHand();
      updateActionControls();
    });

    $('btnPass').addEventListener('click', () => {
      Audio.unlock();
      selectedIds.clear();
      hintedIds.clear();
      net.passTurn();
    });

    $('btnPlay').addEventListener('click', () => {
      Audio.unlock();
      const ids = Array.from(selectedIds);
      if (ids.length === 0) return;
      selectedIds.clear();
      hintedIds.clear();
      net.playCards(ids);
    });

    // Emote popover
    $('btnToggleEmote').addEventListener('click', (e) => {
      e.stopPropagation();
      $('emotePopover').classList.toggle('hidden');
    });
    document.querySelectorAll('.emote-opt').forEach((btn) => {
      btn.addEventListener('click', () => {
        net.sendEmote(btn.dataset.text);
        $('emotePopover').classList.add('hidden');
      });
    });
    document.addEventListener('click', () => $('emotePopover').classList.add('hidden'));

    // Style & Rules modals
    ['btnOpenStyleHome', 'btnOpenStyleLobby', 'btnOpenStyleTable', 'btnChangeStyleStrip'].forEach((id) => {
      $(id).addEventListener('click', () => {
        renderStyleGrid();
        openModal('modalStyle');
      });
    });
    ['btnOpenRulesHome', 'btnOpenRulesTable'].forEach((id) => {
      $(id).addEventListener('click', () => openModal('modalRules'));
    });

    document.querySelectorAll('[data-close]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.close));
    });
    document.querySelectorAll('.modal-backdrop').forEach((bd) => {
      bd.addEventListener('click', (e) => {
        if (e.target === bd && bd.id !== 'modalResults') closeModal(bd.id);
      });
    });

    // Results modal actions
    $('btnResultNext').addEventListener('click', () => {
      closeModal('modalResults');
      net.startGame();
    });
    $('btnResultLeave').addEventListener('click', () => {
      closeModal('modalResults');
      net.leaveRoom();
    });

    // Audio buttons
    ['btnMuteHome', 'btnMuteLobby', 'btnMuteTable'].forEach((id) => {
      $(id).addEventListener('click', () => {
        Audio.unlock();
        Audio.toggleMute();
        syncAudioButtons();
      });
    });
    ['btnAmbientHome', 'btnAmbientTable'].forEach((id) => {
      $(id).addEventListener('click', () => {
        Audio.unlock();
        const on = Audio.toggleAmbient();
        syncAudioButtons();
        showToast(on ? 'Đã bật tiếng sông đêm miền Tây 🌙' : 'Đã tắt tiếng sông đêm');
      });
    });

    // Keyboard shortcuts
    window.addEventListener('keydown', (e) => {
      if (!roomState || roomState.phase !== 'playing') return;
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        if (!$('btnPlay').disabled) $('btnPlay').click();
      } else if (e.key === 'p' || e.key === 'P' || e.key === 'Escape') {
        if (!$('btnPass').disabled) $('btnPass').click();
      } else if (e.key === 'h' || e.key === 'H') {
        if (!$('btnHint').disabled) $('btnHint').click();
      } else if (e.key === 's' || e.key === 'S') {
        $('btnSort').click();
      }
    });
  }

  // Boot
  function init() {
    atmosphere = Atmosphere.initAtmosphere('atmosphereCanvas');
    renderStylePreviewStrip();
    syncAudioButtons();
    bindEvents();
    net.connectIfAvailable();
    loadPublishedConfig();

    // Check invite link ?room=XXXXXX
    try {
      const params = new URLSearchParams(window.location.search);
      const roomParam = params.get('room');
      if (roomParam) {
        $('joinCodeInput').value = roomParam.toUpperCase();
        showToast(`Đã điền mã bàn ${roomParam.toUpperCase()} — bấm "Vào bàn"!`, 'ok');
      }
    } catch (_) {}
  }

  document.addEventListener('DOMContentLoaded', init);
})();
