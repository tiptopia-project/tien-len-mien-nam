(function () {
  'use strict';

  const Rules = window.TLMN.Rules;
  const CardStyles = window.TLMN.CardStyles;
  const Audio = window.TLMN.Audio;
  const Atmosphere = window.TLMN.Atmosphere;
  const Network = window.TLMN.Network;
  const SharedConfig = window.TLMN.Config;

  let activeGameConfig = SharedConfig ? SharedConfig.cloneDefaults() : null;

  const STORAGE_PROFILE = 'tlmn_player_profile_v1';

  // State
  let atmosphere = null;
  let roomState = null;
  let selectedIds = new Set();
  let lastEventTs = 0;
  let lastRenderedTableKey = '';
  let lastRenderedHandKey = '';
  let pendingAutoStartOnline = false;
  let shownResultsKey = ''; // mã bàn + số ván đã hiện bảng tổng kết
  let isDraggingSelect = false;
  let dragTargetState = true;
  let dragSeenIds = new Set();

  // Load saved profile
  const savedProfile = (() => {
    try {
      const p = JSON.parse(localStorage.getItem(STORAGE_PROFILE) || '{}');
      return {
        // Tên mặc định cũ không được tính là tên đã nhập
        name: p.name && p.name !== 'Khách Miền Tây' ? p.name.slice(0, 10) : '',
        avatar: p.avatar || '😊'
      };
    } catch (_) {
      return { name: '', avatar: '😊' };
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
      // Huy hiệu trạng thái đã bỏ khỏi giao diện, phần còn lại vẫn phải chạy
      if (badge) {
        badge.classList.toggle('online', status.mode === 'online');
        badge.querySelector('.status-text').textContent = status.label;
      }
      $('liveRoomsSection').classList.toggle('hidden', status.mode !== 'online');
      // Kết nối xong mới cho vào bàn từ link mời
      $('btnInviteJoin').disabled = false;
      $('btnInviteJoin').textContent = 'Vào bàn';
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
            if (!requireName()) return;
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
      const leftMs = state.phase === 'playing' && state.game ? state.game.turnLeftMs : null;
      turnEndsAt = typeof leftMs === 'number' ? Date.now() + leftMs : 0;
      // Chờ vẽ bàn xong rồi mới gắn số giây vào người đang đến lượt
      setTimeout(showTurnClock, 0);
      playRankSound(prevPhase, state);
      closeModal('modalInvite');

      // If quickPlayVsAI created an online room, start it immediately
      if (pendingAutoStartOnline && state.phase === 'lobby' && state.hostId === net.getClientId()) {
        pendingAutoStartOnline = false;
        net.startGame();
        return;
      }

      if (state.phase === 'lobby') {
        shownResultsKey = '';
        closeModal('modalResults');
        showView('viewLobby');
        renderLobby();
      } else {
        if (prevPhase !== 'playing' && state.phase === 'playing') {
          selectedIds.clear();
          lastRenderedTableKey = null; // ép vẽ lại bàn, kể cả khi bàn trống
          lastRenderedHandKey = '';
          closeModal('modalResults');
          Audio.sfxDeal();
        }
        showView('viewTable');
        // Chủ bàn có thể đổi khi bảng tổng kết đang mở
        if (state.phase === 'ended') {
          const isHost = state.hostId === net.getClientId();
          $('btnResultNext').disabled = !isHost;
          $('btnResultNext').textContent = isHost ? 'Ván mới' : 'Chờ chủ bàn...';
        }
        renderTable(prevTurn);
        // Đang chiếu cảnh bắt bài thì tiếng và chữ của nước này chờ quân 2 hiện ra
        const announce = () => {
          if (!roomState || !roomState.game) return;
          handleLastEventSound();
          showChopSettle();
        };
        if (catchLeft()) setTimeout(announce, catchLeft());
        else announce();
        const ev0 = state.game && state.game.lastEvent;
        if (state.phase === 'playing' && ev0 && ev0.kind === 'deal' && ev0.ts !== dealtTs) {
          dealtTs = ev0.ts;
          playDealAnimation(state);
        }

        if (state.phase === 'ended' && state.game && state.game.results && shownResultsKey !== `${state.code}:${state.roundNumber}`) {
          const key = `${state.code}:${state.roundNumber}`;
          shownResultsKey = key;
          const ev = state.game.lastEvent;
          const wait = catchLeft() + (ev && ev.ngop ? (ev.unstoppable ? 3900 : 2000) : ev && ev.unstoppable ? 2000 : 750);
          setTimeout(() => {
            // Bỏ qua nếu trong lúc chờ đã rời bàn hoặc ván mới đã bắt đầu
            if (roomState && roomState.phase === 'ended' && `${roomState.code}:${roomState.roundNumber}` === key) {
              showResultsModal(roomState);
            }
          }, wait);
        }
      }
    },
    onError(msg) {
      Audio.sfxError();
      showToast(msg, 'error');
    },
    onLeftRoom() {
      roomState = null;
      stopCatch();
      tableLive = null;
      document.querySelectorAll('.deal-layer, .hopeless-text').forEach((el) => el.remove());
      shownResultsKey = '';
      heardRanks = { round: -1, count: 0 };
      selectedIds.clear();
      lastRenderedTableKey = null; // ép vẽ lại bàn, kể cả khi bàn trống
      lastRenderedHandKey = '';
      closeModal('modalResults');
      showView('viewHome');
      net.refreshRooms();
      // Đã rời bàn: bỏ mã mời khỏi địa chỉ để tải lại trang không hỏi lại
      if (window.location.search.includes('room=')) {
        window.history.replaceState(null, '', window.location.pathname);
      }
    }
  });

  // Đồng hồ đếm ngược trên người đang đến lượt
  let turnEndsAt = 0;
  function showTurnClock() {
    const left = turnEndsAt ? Math.min(30, Math.max(0, Math.ceil((turnEndsAt - Date.now()) / 1000))) : null;
    document.querySelectorAll('.seat-card, .self-seat-badge').forEach((el) => {
      const active = left !== null && el.classList.contains('is-turn');
      let clock = el.querySelector('.turn-clock');
      if (active) {
        if (!clock) {
          clock = document.createElement('span');
          clock.className = 'turn-clock';
          clock.innerHTML = '<i class="bi bi-clock"></i><b></b>';
          el.appendChild(clock);
        }
        clock.lastChild.textContent = `${left}s`;
      } else if (clock) {
        clock.remove();
      }
      el.classList.toggle('has-clock', active);
      el.classList.toggle('is-urgent', active && left <= 10);
    });
  }
  setInterval(showTurnClock, 250);

  function escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, (m) => {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m];
    });
  }

  function syncProfile() {
    const typed = ($('playerNameInput').value || '').trim().slice(0, 10);
    const name = typed || 'Khách Miền Tây';
    savedProfile.name = name;
    try {
      localStorage.setItem(STORAGE_PROFILE, JSON.stringify(savedProfile));
    } catch (_) {}
    net.setProfile(Object.assign({ styleId: CardStyles.getCurrentStyleId() }, savedProfile));
  }

  // Bắt buộc có tên trước khi tạo hoặc tham gia bàn
  function requireName() {
    const input = $('playerNameInput');
    const name = (input.value || '').trim();
    if (!name || name === 'Khách Miền Tây') {
      showToast('Vui lòng nhập tên của bạn trước khi tạo hoặc vào bàn.');
      input.focus();
      return false;
    }
    syncProfile();
    return true;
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
  // Số người đã về ở ván hiện tại, để biết lúc nào có người mới về nhất / nhì / ba
  let heardRanks = { round: -1, count: 0 };

  function playRankSound(prevPhase, state) {
    const g = state.game;
    if (state.phase === 'lobby' || !g) return;
    const count = g.instantWin ? 1 : g.finishedOrder.length;
    const before = heardRanks.round === state.roundNumber ? heardRanks.count : 0;
    heardRanks = { round: state.roundNumber, count };
    // prevPhase rỗng = mới vào / kết nối lại giữa ván: không phát lại
    if (!prevPhase || count <= before) return;
    // Tới trắng hoặc giết ngộp tất cả: dùng tiếng "Không thể cản" thay cho tiếng về Nhất
    const sweep = count === 1 && (g.instantWin || (g.lastEvent && g.lastEvent.ngopAll));
    if (sweep) Audio.sfxUnstoppable();
    else if (count <= 3) Audio.sfxRank(count);
  }

  // Banner tổng điểm chặt khi vòng khép lại (chờ hiệu ứng chặt / không thể cản chiếu xong)
  let lastSettleTs = 0;
  function showChopSettle() {
    const g = roomState && roomState.game;
    const settle = g && g.chopSettle;
    if (!settle || settle.ts === lastSettleTs) return;
    lastSettleTs = settle.ts;
    const ev = g.lastEvent || {};
    const delay = ev.kind === 'chop' && ev.unstoppable ? 3800 : ev.kind === 'chop' || ev.unstoppable ? 1900 : 0;
    setTimeout(() => showDramaticBanner('TỔNG ĐIỂM CHẶT', settle.text, '#ffd177'), delay);
  }

  let lastTripleKey = '';
  let lastPairAceKey = '';
  let lastLongKey = '';
  let lastBombKey = '';
  const isBombCombo = (combo) => !!combo && ['three_pair_seq', 'four_kind', 'four_pair_seq'].includes(combo.type);

  function handleLastEventSound() {
    const g = roomState && roomState.game;
    if (!g || !g.lastEvent || g.lastEvent.ts === lastEventTs) return;
    lastEventTs = g.lastEvent.ts;
    clearTimeout(showUnstoppable._timer);

    // Bộ bài mặc định không phát âm thanh riêng của lá hình và sám cô
    // Xét theo bộ bài của người vừa đánh (đúng bộ đang hiện giữa bàn)
    const ownerStyleId = getSeatStyleId(g.tableCombo ? g.tableOwner : g.shownOwner);
    const plainDeck = !!(CardStyles.getStyles().find((s) => s.id === ownerStyleId) || CardStyles.getCurrentStyle()).isBuiltin;

    const played = g.tableCombo || g.shownCombo;
    // Sảnh A đè sảnh đã có tiếng riêng
    const arriving = gatherKey !== null && gatherKey === lastRenderedTableKey;

    const ownerStyle = CardStyles.getStyles().find((s) => s.id === ownerStyleId) || CardStyles.getCurrentStyle();
    const animated = !plainDeck && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const hasImage = (c) => c.rank < 12 && Boolean(ownerStyle.cards[c.id]);
    // Combo của bộ admin đã có tiếng riêng (lá hình, đôi A, từ 6 lá) thì không kèm tiếng chạm bàn
    const ownSound =
      !plainDeck && !!played && played.length > 1 &&
      (played.length >= 6 ||
        (played.type === 'pair' && played.top.rank === 11) ||
        (animated && !played.cards.some((c) => c.rank === 12) && played.cards.some(hasImage)));

    if (played && played.type === 'triple') {
      const key = `${roomState.code}:${roomState.roundNumber}:${played.top.id}`;
      if (key !== lastTripleKey) {
        lastTripleKey = key;
        if (!plainDeck && !arriving && !g.lastEvent.unstoppable) Audio.sfxTriple(played.top.rank);
      }
    }

    if (played && played.type === 'pair' && played.top.rank === 11) {
      const key = `${roomState.code}:${roomState.roundNumber}:${played.top.id}`;
      if (key !== lastPairAceKey) {
        lastPairAceKey = key;
        if (!plainDeck && !g.lastEvent.unstoppable) Audio.sfxPairAce();
      }
    }

    // 3 đôi thông / tứ quý / 4 đôi thông: bộ admin chỉ có set2 (chặt thì thêm sanh6); bộ thường im lặng, không hiệu ứng
    const quietBomb = plainDeck && isBombCombo(played);
    let bombNow = false;
    if (isBombCombo(played) && !plainDeck) {
      const key = `${roomState.code}:${roomState.roundNumber}:${played.top.id}`;
      if (key !== lastBombKey) {
        lastBombKey = key;
        bombNow = true;
        // Chặt bằng lá cuối thì sự kiện là 'round_end', nhận ra qua chuỗi chặt
        const kind = g.lastEvent.kind;
        Audio.sfxBomb(kind === 'chop' || (kind === 'round_end' && g.chopChainCount > 0));
      }
    }

    // Sảnh từ 6 lá trở lên của bộ bài admin; "Không thể cản" thì nhường cho âm thanh riêng
    if (played && played.length >= 6 && !isBombCombo(played) && !plainDeck && !arriving) {
      const key = `${roomState.code}:${roomState.roundNumber}:${played.top.id}`;
      if (key !== lastLongKey) {
        lastLongKey = key;
        if (!g.lastEvent.unstoppable) Audio.sfxLongCombo();
      }
    }

    switch (g.lastEvent.kind) {
      case 'play':
        // Bộ bài thường không có tiếng riêng: nước nào cũng dùng tiếng lá bài chạm bàn
        if (!quietBomb && !bombNow && !arriving && !ownSound && (plainDeck || !played || played.type !== 'triple')) {
          const count = (played || { length: 1 }).length;
          // Đánh lẻ quân 3 đến 10 (rank 0..7) thì im lặng
          const quietSingle = !!played && count === 1 && played.top.rank <= 7;
          if (!quietSingle) Audio.sfxCardPlay(count);
        }
        if (!quietBomb && g.cutInSeat !== null && g.cutInSeat !== undefined) {
          showDramaticBanner('CẮT VÒNG!', g.lastEvent.text, '#8be9ff');
        }
        break;
      case 'chop':
        if (quietBomb) break;
        if (plainDeck) Audio.sfxCardPlay((played || { length: 1 }).length);
        else if (!bombNow) Audio.sfxChop();
        showDramaticBanner('CHẶT ĐẸP!', g.lastEvent.text, '#ffd177');
        break;
      case 'instant_win':
        Audio.sfxWin();
        showDramaticBanner('TỚI TRẮNG!', g.lastEvent.text, '#ffd177');
        break;
      case 'pass':
        // Tự bỏ lượt vì "Lực bất tòng tâm" thì không phát tiếng
        if (!(hopelessPass && g.lastEvent.seatIndex === getViewerSeatIndex())) Audio.sfxPass();
        hopelessPass = false;
        break;
      case 'round_end': {
        if (bombNow) break;
        const myIdx = getViewerSeatIndex();
        if (g.results && g.results[0] && g.results[0].seatIndex === myIdx) Audio.sfxWin();
        else Audio.sfxLose();
        break;
      }
      default:
        break;
    }

    if (g.lastEvent.unstoppable && !quietBomb) {
      // Đánh hết bài (về Nhất / Nhì / Ba) bằng "Không thể cản": chỉ phát tiếng về hạng
      const unstoppableSeat = g.tableCombo ? g.tableOwner : g.shownOwner;
      showUnstoppable(g.lastEvent, bombNow || g.finishedOrder.includes(unstoppableSeat));
    }
    if (g.lastEvent.ngop) showNgop(g.lastEvent);
  }

  // Giết ngộp: chiếu sau các hiệu ứng chặt / không thể cản
  function showNgop(ev) {
    const delay = (ev.kind === 'chop' ? 1900 : 0) + (ev.unstoppable ? 1900 : 0);
    setTimeout(() => showDramaticBanner('GIẾT NGỘP!', '', '#ff5a5a'), delay);
  }

  // Nếu vừa chặt vừa không thể cản thì chiếu lần lượt hai hiệu ứng
  function showUnstoppable(ev, silent) {
    const show = () => {
      if (!silent) Audio.sfxUnstoppable();
      showDramaticBanner('KHÔNG THỂ CẢN!', '', '#ff8a6b');
    };
    if (ev.kind === 'chop') showUnstoppable._timer = setTimeout(show, 1900);
    else show();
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
    // Trực tuyến thì không cần dòng nhắc, ẩn luôn cả khung
    notice.style.display = net.getMode() === 'online' ? 'none' : '';
    if (net.getMode() !== 'online') {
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
          <div class="lobby-seat-info">
            <strong>Ghế trống #${i + 1}</strong>
            <small>Chờ người vào hoặc thêm máy</small>
          </div>
        `;
      } else {
        const isSeatHost = s.playerId === roomState.hostId;
        div.className = `lobby-seat ${isSeatHost ? 'is-host' : ''}`;
        div.innerHTML = `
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
    const enoughPlayers = roomState.seats.filter(Boolean).length >= 2;
    $('btnStartGame').disabled = !isHost || !enoughPlayers;
    const startLabel = enoughPlayers ? 'Bắt đầu ván bài' : 'Cần ít nhất 2 người';
    $('btnStartGame').textContent = isHost ? startLabel : 'Chờ chủ bàn...';
  }

  // =========================================================
  // RENDER: Game Table
  // =========================================================
  // Ưu tiên bộ của admin (khác bộ người chơi), thiếu thì lấy ngẫu nhiên bộ mặc định.
  // Admin chỉ có 1 bộ thì máy dùng toàn bộ mặc định.
  let botStyleSalt = { code: '', value: 0 };
  function getBotStyleId(seatIdx) {
    // Mỗi bàn bốc một lần, giữ nguyên qua các lần vẽ lại
    if (botStyleSalt.code !== roomState.code) botStyleSalt = { code: roomState.code, value: Math.random() };
    const mine = CardStyles.getCurrentStyleId();
    const order = (id) => {
      let h = 2166136261;
      for (const ch of `${botStyleSalt.value}|${id}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
      return h >>> 0;
    };
    const shuffled = (list) => list.map((s) => s.id).filter((id) => id !== mine).sort((a, b) => order(a) - order(b));
    const styles = CardStyles.getStyles();
    const admin = styles.filter((s) => !s.isBuiltin);
    const pool = [
      ...(admin.length > 1 ? shuffled(admin) : []),
      ...shuffled(styles.filter((s) => s.isBuiltin))
    ];
    const botSeats = roomState.seats.map((s, i) => (s && s.isBot ? i : -1)).filter((i) => i >= 0);
    return pool.length ? pool[botSeats.indexOf(seatIdx) % pool.length] : mine;
  }

  // Bộ bài hiển thị cho một ghế: bài trên bàn và mặt sau lá bài của người đó
  function getSeatStyleId(seatIdx) {
    const seat = roomState.seats[seatIdx];
    if (seatIdx === getViewerSeatIndex() || !seat) return CardStyles.getCurrentStyleId();
    const fallback = CardStyles.getDefaultStyleId();
    if (seat.isBot) {
      // Chơi một mình với máy: mỗi máy một bộ khác người chơi. Bàn nhiều người: máy dùng bộ mặc định
      const humans = roomState.seats.filter((s) => s && !s.isBot).length;
      return roomState.vsAI && humans === 1 ? getBotStyleId(seatIdx) : fallback;
    }
    return CardStyles.getStyles().some((s) => s.id === seat.styleId) ? seat.styleId : fallback;
  }

  // Chia bài: lá úp bay từ giữa bàn về từng người; bài của mình nằm úp trên tay rồi mới lật ra.
  // Tổng ~2,6 giây; máy chờ thêm ở bannerDelay trước khi đánh nước đầu.
  let dealtTs = 0;

  function playDealAnimation(state) {
    document.querySelectorAll('.deal-layer').forEach((el) => el.remove());
    const hand = $('handCards');
    hand.classList.remove('is-dealing');
    if (!hand.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const myIdx = getViewerSeatIndex();
    const spots = ['handContainer', 'seatLeft', 'seatTop', 'seatRight'];
    const targets = [];
    for (let step = 0; step < 4; step++) {
      if (!state.seats[(myIdx + step) % 4]) continue;
      const r = $(spots[step]).getBoundingClientRect();
      targets.push({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
    }
    const c = $('tableComboCards').parentElement.getBoundingClientRect();
    const from = { x: c.left + c.width / 2, y: c.top + c.height / 2 };

    const layer = document.createElement('div');
    layer.className = 'deal-layer';
    document.body.appendChild(layer);
    hand.classList.add('is-dealing');

    const total = 13 * targets.length;
    const gap = 1600 / total;
    const styleId = CardStyles.getCurrentStyle().id;
    const slots = state.seats[myIdx] ? Array.from(hand.querySelectorAll('.playing-card')) : [];
    const backs = []; // lá úp nằm lại trên tay mình, chờ lật
    for (let i = 0; i < total; i++) {
      // targets[0] là tay mình: mỗi lá bay đúng vào vị trí của nó và nằm úp ở đó
      const slot = i % targets.length === 0 ? slots[i / targets.length] : null;
      if (slot) {
        const r = slot.getBoundingClientRect();
        const back = CardStyles.createCardBackElement({ size: 'seat', styleId });
        back.style.setProperty('--cw', `${r.width}px`);
        back.style.setProperty('--ch', `${r.height}px`);
        back.style.left = `${r.left}px`;
        back.style.top = `${r.top}px`;
        layer.appendChild(back);
        backs.push(back);
        const dx = from.x - (r.left + r.width / 2);
        const dy = from.y - (r.top + r.height / 2);
        back.animate(
          [
            { transform: `translate(${dx}px, ${dy}px) rotate(-12deg) scale(0.55)`, opacity: 1 },
            { transform: 'translate(0px, 0px) rotate(0deg) scale(1)', opacity: 1 }
          ],
          { duration: 420, delay: i * gap, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)', fill: 'forwards' }
        );
        continue;
      }
      const to = targets[i % targets.length];
      const card = CardStyles.createCardBackElement({ size: 'seat', styleId });
      card.style.left = `${from.x}px`;
      card.style.top = `${from.y}px`;
      layer.appendChild(card);
      card.animate(
        [
          { transform: 'translate(-50%, -50%) rotate(0deg) scale(0.85)', opacity: 1 },
          { opacity: 1, offset: 0.85 },
          { transform: `translate(-50%, -50%) translate(${to.x - from.x}px, ${to.y - from.y}px) rotate(${360 + (i % 5) * 6}deg) scale(0.55)`, opacity: 0 }
        ],
        { duration: 420, delay: i * gap, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)', fill: 'both' }
      );
    }

    setTimeout(() => {
      if (!layer.isConnected) return; // đã có lượt chia mới
      // Lật lần lượt: mặt sau thu hẹp lại, mặt trước mở ra
      const half = 140;
      const step = 20;
      backs.forEach((el, i) => {
        el.animate([{ scale: '1 1' }, { scale: '0 1' }], { duration: half, delay: i * step, easing: 'ease-in', fill: 'forwards' });
      });
      hand.classList.remove('is-dealing');
      slots.forEach((el, i) => {
        el.animate([{ scale: '0 1' }, { scale: '1 1' }], { duration: half, delay: half + i * step, easing: 'ease-out', fill: 'backwards' });
      });
      setTimeout(() => layer.remove(), half + backs.length * step);
    }, 2250);
  }

  // Cảnh bắt bài bằng 2: trên bàn còn bài cũ cho tới khi vỡ xong
  let tableLive = null; // bộ đang phải đỡ ở lần vẽ trước
  let catchUntil = 0;
  let catchTimer = null;
  let cancelSmash = null;
  const catchLeft = () => Math.max(0, catchUntil - Date.now());
  let gatherKey = null; // bộ đang trên bàn là sảnh A vừa đè sảnh khác

  function stopCatch() {
    clearTimeout(catchTimer);
    if (cancelSmash) cancelSmash();
    cancelSmash = null;
    catchUntil = 0;
  }

  // Bộ bài mặc định (không do admin phát hành): không hiệu ứng, không âm thanh khi đánh
  function isPlainDeck(styleId) {
    const style = CardStyles.getStyles().find((s) => s.id === styleId) || CardStyles.getCurrentStyle();
    return !!style.isBuiltin;
  }

  // entrance: 'smash' = 2 vừa bắt bài, 'storm' = sảnh A vừa đè sảnh
  // lead: nước này được đánh khi đang cầm cái
  function showTableCards(shown, styleId, entrance, lead) {
    const comboWrap = $('tableComboCards');
    comboWrap.innerHTML = '';
    if (!shown || !shown.cards || !shown.cards.length) return;
    const cards = shown.cards;
    cards.forEach((c, idx) => {
      const el = CardStyles.createCardElement(c, { size: 'table', styleId });
      const tilt = (idx - (cards.length - 1) / 2) * 3.5;
      el.style.setProperty('--tilt', `${tilt}deg`);
      el.style.transform = `rotate(${tilt}deg)`;
      comboWrap.appendChild(el);
    });
    fitTableCards();
    if (isPlainDeck(styleId)) return;
    Audio.endIntro();
    const aceLead =
      lead &&
      ((shown.type === 'straight' && cards.some((c) => c.rank === 11)) ||
        (shown.type === 'triple' && cards.every((c) => c.rank === 11)));
    if (aceLead) Audio.sfxAceIntro();
    const Effects = window.TLMN.Effects;
    const elements = Array.from(comboWrap.children);
    const g = roomState && roomState.game;
    const unstoppable = Boolean(g && g.lastEvent && g.lastEvent.unstoppable);
    if (entrance === 'storm') {
      // Cả bộ bay từ nhiều phía về hội tụ; "Không thể cản" thì nhường tiếng cho nó
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        // Sảnh theo chất của quân A; 3 lá A luôn dùng màu cơ
        const ace = shown.type === 'straight' && cards.find((c) => c.rank === 11);
        Effects.slamGroup(elements, ace ? ace.suitKey : 'hearts');
      }
      if (!unstoppable) Audio.sfxSanhAArrive();
      return;
    }
    // Quân 2 (lẻ, đôi, 3 lá) luôn rơi từ trên xuống
    if (cards.every((c) => c.rank === 12)) Effects.dropIn(elements, false); // lá rơi xuống, không kèm vệt sét
    Effects.play(cards, elements, styleId, shown.type, unstoppable, entrance === 'smash', lead);
  }

  function renderTable(prevTurn) {
    if (!roomState || !roomState.game) return;
    const g = roomState.game;
    const myIdx = getViewerSeatIndex();


    // Notify subtle chime when it becomes viewer's turn
    if (prevTurn !== null && prevTurn !== myIdx && g.currentTurn === myIdx && roomState.phase === 'playing') {
      Audio.sfxYourTurn();
    }

    // Vòng đánh thuận chiều kim đồng hồ: bottom = myIdx, left = (myIdx+1)%4, top = (myIdx+2)%4, right = (myIdx+3)%4
    const oppMap = [
      { id: 'seatLeft', seatIdx: (myIdx + 1) % 4 },
      { id: 'seatTop', seatIdx: (myIdx + 2) % 4 },
      { id: 'seatRight', seatIdx: (myIdx + 3) % 4 }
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
        <div class="seat-meta">
          <div class="seat-name">${escapeHtml(me.name)}</div>
          <div class="seat-score">${me.score >= 0 ? '+' : ''}${me.score} điểm${me.finishRank ? ` • Về #${me.finishRank}` : me.lastActionText === 'Ngộp' ? ' • Ngộp' : ''}</div>
        </div>
      `;
    }

    // Center table cards
    const comboWrap = $('tableComboCards');
    // Sau "Không thể cản" vòng đã reset nhưng vẫn giữ bài trên bàn cho mọi người xem
    const shown = g.tableCombo || g.shownCombo;
    const shownOwner = g.tableCombo ? g.tableOwner : g.shownOwner;
    const styleId = shown ? getSeatStyleId(shownOwner) : '';
    const tableKey =
      shown && shown.cards && shown.cards.length > 0
        ? `${styleId}|${shownOwner}|${shown.cards.map((c) => c.id).join(',')}`
        : '';

    // Lá bài bay vào từ phía người đánh
    const [fromX, fromY] = [[0, 90], [-140, 0], [0, -90], [140, 0]][(shownOwner - myIdx + 4) % 4] || [0, -28];
    comboWrap.style.setProperty('--from-x', `${fromX}px`);
    comboWrap.style.setProperty('--from-y', `${fromY}px`);

    // Only re-render center cards (and play drop animation) when the played combo actually changes
    const beaten = tableLive;
    tableLive = g.tableCombo || null;
    if (tableKey !== lastRenderedTableKey) {
      // Bàn vừa được vẽ lại từ đầu (ván mới, vào lại) thì không có gì để bắt
      const redraw = lastRenderedTableKey === null;
      lastRenderedTableKey = tableKey;
      stopCatch();
      const oldCards = Array.from(comboWrap.children);
      gatherKey = null;
      const delay =
        !redraw && oldCards.length && tableKey && !isPlainDeck(styleId) && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
          ? Rules.catchDelay(beaten, shown)
          : 0;
      if (delay) {
        // Chặt: tia sáng chém đứt bài. Sảnh A đè: sét nhiều phía. 2 bắt bài: sét đánh vỡ
        const effect = Rules.canBeatCombo(shown, beaten).isChop ? 'slash' : shown.type === 'straight' || (shown.type === 'triple' && shown.cards.every((c) => c.rank === 11)) ? 'storm' : 'smash';
        catchUntil = Date.now() + delay;
        cancelSmash = window.TLMN.Effects[effect](oldCards);
        if (effect === 'storm') gatherKey = tableKey;
        catchTimer = setTimeout(() => showTableCards(shown, styleId, effect), delay);
      } else {
        showTableCards(shown, styleId, undefined, !redraw && !beaten);
      }
    }

    renderTurnAndOwner(g, myIdx, shown && shown.cards && shown.cards.length ? shownOwner : null);
    renderHand();
    updateActionControls();
    autoPassIfHopeless();
  }

  // Đến lượt mình mà trên tay không có bộ nào đè được bài trên bàn: hiện chữ rồi tự bỏ lượt
  let hopelessKey = '';
  let hopelessPass = false;
  function hopelessTurnKey() {
    const g = roomState && roomState.game;
    const me = getViewerSeat();
    if (!g || !me || roomState.phase !== 'playing' || !isMyTurn()) return '';
    const combo = g.tableCombo;
    const hand = me.hand || [];
    if (!combo || !hand.length) return '';
    const moves = Rules.generateValidPlays(hand, combo, {
      allowChop: roomState.rules.allowChop,
      hasPassedRound: me.passed
    });
    if (moves.length) return '';
    return `${roomState.code}:${roomState.roundNumber}:${g.lastEvent && g.lastEvent.ts}`;
  }

  function autoPassIfHopeless() {
    const key = hopelessTurnKey();
    if (key === hopelessKey) return;
    hopelessKey = key;
    if (!key) return;

    // Bỏ lượt ngay; chỉ chờ khi đang có cảnh phá bài (chặt, sét đánh) để bài mới kịp lên bàn
    const wait = catchLeft();
    setTimeout(() => {
      if (hopelessTurnKey() !== key) return;
      selectedIds.clear();
      hopelessPass = true;
      net.passTurn();
      showHopelessText();
    }, wait);
  }

  // Hiệu ứng chạy sau khi đã bỏ lượt, tự biến mất
  function showHopelessText() {
    document.querySelectorAll('.hopeless-text').forEach((el) => el.remove());
    const el = document.createElement('div');
    el.className = 'hopeless-text';
    el.innerHTML = '<span>Lực bất tòng tâm</span>';
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 1600);
  }

  // Vàng = đang đến lượt ai, xanh ngọc = bài trên bàn là của ai
  function renderTurnAndOwner(g, myIdx, owner) {
    const playing = roomState.phase === 'playing';
    $('handContainer').classList.toggle('is-turn', playing && g.currentTurn === myIdx);

    const hasOwner = owner !== null && owner !== undefined;
    $('selfSeatBadge').classList.toggle('is-last', hasOwner && owner === myIdx);
  }

  // Xếp chồng các lá đánh ra sao cho sảnh dài vẫn nằm gọn trong bàn
  function fitTableCards() {
    const wrap = $('tableComboCards');
    const cards = Array.from(wrap.children);
    if (cards.length < 2) return;
    // Đo lại từ kích thước gốc (khi đổi cỡ màn hình)
    for (const el of cards) {
      el.style.removeProperty('--cw');
      el.style.removeProperty('--ch');
    }
    const cardW = cards[0].offsetWidth;
    const avail = wrap.clientWidth - 12;
    let w = cardW;
    // Nhóm toàn J, Q, K, A, 2: xếp tách ra nếu đủ chỗ để thấy trọn khung điện
    const allHigh = cards.every((el) => /^(j|q|k|a|2)_/i.test(el.dataset.cardId));
    // Điện thoại: đôi xếp cạnh nhau, không chồng lên nhau
    const pairApart = cards.length === 2 && window.matchMedia('(max-width: 760px), (max-height: 500px)').matches;
    let step = Math.min(w * (allHigh || pairApart ? 1.08 : 0.66), (avail - w) / (cards.length - 1));
    // Bàn hẹp quá thì thu nhỏ cả đôi cho vừa
    if (pairApart && step < w * 1.08) {
      w = avail / 2.08;
      step = w * 1.08;
      for (const el of cards) {
        el.style.setProperty('--cw', `${w}px`);
        el.style.setProperty('--ch', `${w * 1.44}px`);
      }
    }
    // Màn hình hẹp: thu nhỏ lá bài để vẫn đọc được số
    if (step < w * 0.3) {
      w = avail / (1 + 0.3 * (cards.length - 1));
      step = w * 0.3;
      for (const el of cards) {
        el.style.setProperty('--cw', `${w}px`);
        el.style.setProperty('--ch', `${w * 1.44}px`);
      }
    }
    for (let i = 1; i < cards.length; i++) cards[i].style.marginLeft = `${step - w}px`;
  }

  function renderOpponentSeat(container, seat, seatIdx, g) {
    container.innerHTML = '';
    if (!seat) return;

    const isTurn = roomState.phase === 'playing' && g.currentTurn === seatIdx;
    const cardBox = document.createElement('div');
    const tableOwner = g.tableCombo ? g.tableOwner : g.shownCombo ? g.shownOwner : null;
    cardBox.className = `seat-card ${isTurn ? 'is-turn' : ''} ${tableOwner === seatIdx ? 'is-last' : ''} ${seat.passed ? 'is-passed' : ''}`;
    cardBox.innerHTML = `
      <div class="seat-meta">
        <div class="seat-name">${escapeHtml(seat.name)}</div>
        <div class="seat-score">${seat.score >= 0 ? '+' : ''}${seat.score} đ</div>
      </div>
    `;

    container.appendChild(cardBox);

    if (seat.cardCount > 0) {
      const row = document.createElement('div');
      row.className = 'seat-cards-row';
      const styleId = getSeatStyleId(seatIdx);
      CardStyles.preloadStyle(styleId);
      const backCard = CardStyles.createCardBackElement({ size: 'seat', styleId });
      const badge = document.createElement('span');
      badge.className = 'seat-count-badge';
      badge.textContent = `${seat.cardCount} lá`;
      row.appendChild(backCard);
      row.appendChild(badge);
      container.appendChild(row);
    }

    if (seat.finishRank) {
      const tag = document.createElement('div');
      tag.className = 'seat-action-tag win';
      tag.textContent = `Về #${seat.finishRank}`;
      container.appendChild(tag);
    } else if (seat.lastActionText === 'Ngộp') {
      const tag = document.createElement('div');
      tag.className = 'seat-action-tag pass';
      tag.textContent = 'Ngộp';
      container.appendChild(tag);
    } else if (seat.passed) {
      const tag = document.createElement('div');
      tag.className = 'seat-action-tag pass';
      tag.textContent = 'Bỏ lượt';
      container.appendChild(tag);
    }
  }

  function getSortedHand(hand) {
    if (!hand) return [];
    return Rules.sortByValue(hand);
  }

  // Huy hiệu thay chỗ bài trên tay khi đã về Nhất (vàng) hoặc Nhì (bạc)
  function rankBadgeHtml(rank) {
    const [label, light, mid, dark] =
      rank === 1 ? ['NHẤT', '#fff6c2', '#f5b92e', '#8a5200'] : ['NHÌ', '#ffffff', '#b9c6d6', '#4d5b70'];
    return `
      <svg class="rank-badge" viewBox="0 0 240 160" role="img" aria-label="Về ${label}" style="--glow:${mid}">
        <defs>
          <linearGradient id="rankMetal" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stop-color="${light}"/><stop offset=".45" stop-color="${mid}"/>
            <stop offset=".62" stop-color="${light}"/><stop offset="1" stop-color="${dark}"/>
          </linearGradient>
        </defs>
        <g fill="url(#rankMetal)" stroke="${dark}" stroke-width="2.5" stroke-linejoin="round">
          <circle cx="120" cy="68" r="62"/>
          <circle cx="120" cy="68" r="50" fill="#0b1830"/>
          <path d="M120 24l9 19 21 3-15 14 4 21-19-10-19 10 4-21-15-14 21-3z"/>
          <path d="M14 92h212l-18 27 18 27H14l18-27z"/>
        </g>
        <text x="120" y="132" text-anchor="middle" font-size="38" font-weight="900" fill="${light}"
          stroke="${dark}" stroke-width="5" paint-order="stroke" letter-spacing="3">${label}</text>
      </svg>`;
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

    // Hết bài và về Nhất/Nhì: hiện huy hiệu. Chỉ vẽ một lần để hiệu ứng không chạy lại
    if (hand.length === 0 && (me.finishRank === 1 || me.finishRank === 2)) {
      const badgeKey = `rank-${me.finishRank}`;
      if (lastRenderedHandKey !== badgeKey) {
        lastRenderedHandKey = badgeKey;
        wrap.innerHTML = rankBadgeHtml(me.finishRank);
      }
      return;
    }

    const styleId = CardStyles.getCurrentStyleId();
    const handKey = `${styleId}|${hand.map((c) => c.id).join(',')}`;
    // Avoid rebuilding player hand DOM on pass/emote/turn changes (just sync selection classes)
    if (!force && handKey === lastRenderedHandKey && wrap.children.length === hand.length) {
      wrap.querySelectorAll('.playing-card').forEach((el) => {
        const id = el.dataset.cardId;
        el.classList.toggle('selected', selectedIds.has(id));
      });
      markBombCards(hand);
      return;
    }
    lastRenderedHandKey = handKey;
    wrap.innerHTML = '';

    hand.forEach((card, idx) => {
      const el = CardStyles.createCardElement(card, {
        size: 'normal',
        selected: selectedIds.has(card.id)
      });
      el.style.zIndex = String(idx + 1);

      // Click / drag multi-select
      el.addEventListener('pointerdown', (e) => {
        if (e.button !== undefined && e.button !== 0) return;
        Audio.unlock();
        if (!selectedIds.has(card.id) && trySmartSelect(card.id)) return;
        isDraggingSelect = true;
        dragSeenIds = new Set([card.id]);
        dragTargetState = !selectedIds.has(card.id);
        toggleCardSelection(card.id, dragTargetState);
      });

      el.addEventListener('pointerenter', () => {
        if (!isDraggingSelect || dragSeenIds.has(card.id)) return;
        dragSeenIds.add(card.id);
        toggleCardSelection(card.id, dragTargetState);
      });

      wrap.appendChild(el);
    });
    markBombCards(hand);
    layoutHand();
  }

  // Hiệu ứng tích điện trên các lá thuộc hàng chặt, để người chơi không đánh lẻ nhầm
  function markBombCards(hand) {
    const allowChop = !roomState || !roomState.rules || roomState.rules.allowChop !== false;
    const bombIds = allowChop ? Rules.findBombCardIds(hand) : new Set();
    $('handCards')
      .querySelectorAll('.playing-card')
      .forEach((el) => {
        const isBomb = bombIds.has(el.dataset.cardId);
        el.classList.toggle('is-bomb', isBomb);
        window.TLMN.Effects.setCharged(el, isBomb);
      });
  }

  // Xếp chồng bài trên tay vừa khít bề ngang, theo kích thước thật của lá
  function layoutHand() {
    const wrap = $('handCards');
    const count = wrap.children.length;
    if (count < 2) return;
    const cardW = wrap.firstElementChild.offsetWidth || 78;
    const availWidth = Math.min(window.innerWidth - 48, 1000);
    const step = Math.min(cardW * 0.72, (availWidth - cardW) / (count - 1));
    const overlap = `${Math.floor(step - cardW)}px`;
    wrap.style.setProperty('--card-overlap', overlap);
    wrap.style.setProperty('--card-overlap-mobile', overlap);
  }

  // Tìm bộ chứa các lá wantedIds, ưu tiên để lại ít bài rác nhất.
  // Có bài trên bàn: bộ phải đỡ được. Bàn trống: hai lá khác số gợi ý sảnh, hai lá cùng số gợi ý đôi / xám chi.
  function findSmartPick(hand, wantedIds, tableCombo, options) {
    const wanted = hand.reduce((m, c, i) => (wantedIds.includes(c.id) ? m | (1 << i) : m), 0);
    if (!wanted) return null;
    // Lá vừa chạm tự đỡ được thì chọn bình thường
    if (tableCombo && Rules.validatePlay(hand.filter((c) => wantedIds.includes(c.id)), tableCombo, options).ok) return null;

    const full = (1 << hand.length) - 1;
    const sameRank = new Set(hand.filter((c) => wantedIds.includes(c.id)).map((c) => c.rank)).size === 1;
    const openTypes = sameRank ? ['pair', 'triple'] : ['straight'];
    const pick = (mask) => hand.filter((_, i) => mask & (1 << i));
    const known = new Map();
    const isGroup = (mask) => {
      if (!known.has(mask)) known.set(mask, Boolean(Rules.validatePlay(pick(mask), null, {}).ok));
      return known.get(mask);
    };

    // Cách xếp phần bài còn lại thành bộ: [số lá rác, số lượt cần đánh]. Heo lẻ không tính là rác.
    const memo = new Map([[0, [0, 0]]]);
    const less = (a, b) => {
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
      return false;
    };
    const arrange = (mask) => {
      if (memo.has(mask)) return memo.get(mask);
      const low = mask & -mask;
      const rest = mask ^ low;
      const card = hand[31 - Math.clz32(low)];
      const alone = arrange(rest);
      let best = [alone[0] + (card.rank === 12 ? 0 : 1), alone[1] + 1];
      for (let sub = rest; sub > 0; sub = (sub - 1) & rest) {
        if (!isGroup(sub | low)) continue;
        const r = arrange(rest ^ sub);
        const next = [r[0], r[1] + 1];
        if (less(next, best)) best = next;
      }
      memo.set(mask, best);
      return best;
    };

    let bestScore = null;
    let bestMask = 0;
    for (let mask = 1; mask <= full; mask++) {
      if ((mask & wanted) !== wanted) continue;
      const cards = pick(mask);
      if (cards.length < 2) continue;
      const check = Rules.validatePlay(cards, tableCombo, options);
      if (!check.ok || (!tableCombo && !openTypes.includes(check.combo.type))) continue;
      // Không phí hàng chặt, ít rác, ít lượt, rồi mới tới bộ nhỏ nhất (giữ bài to)
      // Riêng sảnh có lá trùng số: lá cuối lấy chất lớn nhất (đè mạnh hơn),
      // các lá còn lại lấy chất nhỏ nhất (giữ lá to để đè rác). Chất: ♠ < ♣ < ♦ < ♥
      const isStraight = check.combo.type === 'straight';
      const topCard = cards.reduce((a, c) => (c.rank * 4 + c.suit > a.rank * 4 + a.suit ? c : a));
      const suitSum = cards.reduce((t, c) => t + c.suit, 0);
      // Bàn trống: cùng độ rác thì lấy sảnh dài hơn
      const score = [check.isChop ? 1 : 0, ...arrange(full ^ mask), tableCombo ? 0 : -cards.length, topCard.rank, cards.reduce((t, c) => t + c.rank, 0),
        isStraight ? -topCard.suit : topCard.suit, isStraight ? suitSum - topCard.suit : suitSum];
      if (!bestScore || less(score, bestScore)) {
        bestScore = score;
        bestMask = mask;
      }
    }
    return bestMask ? pick(bestMask).map((c) => c.id) : null;
  }

  let smartIds = []; // bộ vừa được gợi ý
  function trySmartSelect(cardId) {
    const g = roomState && roomState.game;
    const me = getViewerSeat();
    if (!g || !me || !me.hand || roomState.phase !== 'playing') return false;

    let wanted = [cardId];
    if (g.tableCombo) {
      // Chỉ gợi ý khi chưa chọn gì, hoặc đang giữ nguyên gợi ý trước (chạm lá khác để đổi bộ)
      const untouched = selectedIds.size === smartIds.length && smartIds.every((id) => selectedIds.has(id));
      if (selectedIds.size && !untouched) return false;
    } else {
      // Bàn trống: đã chọn đúng 1 lá, chạm thêm lá khác số (sảnh chứa cả hai) hoặc cùng số (đôi / xám chi)
      if (selectedIds.size !== 1) return false;
      const first = me.hand.find((c) => selectedIds.has(c.id));
      const second = me.hand.find((c) => c.id === cardId);
      if (!first || !second) return false;
      // Đôi heo giữ nguyên, không tự kéo thêm con heo thứ ba
      if (first.rank === second.rank && first.rank === 12) return false;
      wanted = [first.id, second.id];
    }

    const ids = findSmartPick(me.hand, wanted, g.tableCombo, {
      mustInclude3S: g.mustInclude3S && isMyTurn(),
      allowChop: roomState.rules.allowChop,
      hasPassedRound: me.passed
    });
    if (!ids) return false;
    selectedIds.clear();
    ids.forEach((id) => selectedIds.add(id));
    smartIds = ids;
    toggleCardSelection(cardId, true); // đồng bộ giao diện + tiếng chọn
    return true;
  }

  function toggleCardSelection(cardId, forceState) {
    const next = forceState !== undefined ? forceState : !selectedIds.has(cardId);
    if (next) selectedIds.add(cardId);
    else selectedIds.delete(cardId);
    Audio.sfxSelect();

    document.querySelectorAll('#handCards .playing-card').forEach((el) => {
      const id = el.dataset.cardId;
      el.classList.toggle('selected', selectedIds.has(id));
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
    const btnPlay = $('btnPlay');
    const btnPass = $('btnPass');

    if (!g || !me || roomState.phase !== 'playing') {
      btnPlay.disabled = true;
      btnPass.disabled = true;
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

    const allowed = myTurn || (canCutIn && check && check.combo && check.combo.type === 'four_pair_seq');
    btnPlay.disabled = !(check && check.ok && allowed);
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
        <div class="result-info">
          <strong>${escapeHtml(r.name)} ${r.remainingCards > 0 ? `<small style="opacity:0.7">(còn ${r.remainingCards} lá)</small>` : ''}</strong>
          <div class="result-tags">${tagsHtml}</div>
        </div>
        <div class="result-delta ${r.delta >= 0 ? 'pos' : 'neg'}">
          ${r.delta >= 0 ? '+' : ''}${r.delta}
          <div class="result-total">Tổng: ${r.totalScore}</div>
        </div>
      `;
      // Người về chót: lật bài còn lại trên tay
      if (r.cards && r.cards.length) {
        const hand = document.createElement('div');
        hand.className = 'result-hand';
        const styleId = CardStyles.getCurrentStyle().id;
        r.cards.forEach((card) => hand.appendChild(CardStyles.createCardElement(card, { size: 'preview', styleId })));
        row.appendChild(hand);
      }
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
    // Đại diện cho meta: lá 2♥ và mặt sau bài
    strip.appendChild(CardStyles.createCardElement(Rules.createCard(12, 3), { size: 'preview', styleId: cur.id }));
    strip.appendChild(CardStyles.createCardBackElement({ size: 'preview', styleId: cur.id }));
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

    // Room creation toggle
    if (activeGameConfig.defaultRules) {
      const allowRoom = activeGameConfig.defaultRules.allowCreateRoom !== false;
      $('btnCreateRoom').disabled = !allowRoom;
      $('btnCreateRoom').title = allowRoom ? '' : 'Admin đang tạm khóa tạo bàn mới';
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
      if (roomState && roomState.phase === 'playing') {
        renderHand(true);
        fitTableCards();
      }
    });

    // React to card style changes anywhere in the app
    window.addEventListener('tlmn:cardstylechange', () => {
      lastRenderedTableKey = null; // ép vẽ lại bàn, kể cả khi bàn trống
      lastRenderedHandKey = '';
      net.setStyle(CardStyles.getCurrentStyleId());
      renderStylePreviewStrip();
      if (roomState && roomState.phase !== 'lobby') {
        renderTable(roomState.game ? roomState.game.currentTurn : null);
      }
    });

    // Đóng tab / tắt trình duyệt = rời bàn
    window.addEventListener('pagehide', () => {
      if (roomState) net.leaveRoom();
    });

    // Popup khi vào bằng link mời: nhập tên rồi vào bàn luôn
    const joinFromInvite = () => {
      if ($('btnInviteJoin').disabled) return;
      const name = $('inviteNameInput').value.trim();
      if (!name) {
        showToast('Vui lòng nhập tên của bạn trước khi vào bàn.');
        $('inviteNameInput').focus();
        return;
      }
      Audio.unlock();
      $('playerNameInput').value = name;
      if (!requireName()) return;
      pendingAutoStartOnline = false;
      net.joinRoom($('inviteRoomCode').textContent);
    };
    $('btnInviteJoin').addEventListener('click', joinFromInvite);
    $('inviteNameInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') joinFromInvite();
    });

    // Profile inputs
    $('playerNameInput').value = savedProfile.name;

    // Home primary actions
    $('btnQuickAI').addEventListener('click', () => {
      Audio.unlock();
      openModal('modalBotMode');
    });

    const startVsAI = (hellBots) => {
      closeModal('modalBotMode');
      Audio.unlock();
      syncProfile();
      const def = (activeGameConfig && activeGameConfig.defaultRules) || {};
      const res = net.quickPlayVsAI({
        allowChop: def.allowChop !== false,
        allowInstantWin: def.allowInstantWin !== false,
        require3SFirstGame: def.require3SFirstGame !== false,
        hellBots
      });
      if (res === 'online_pending') pendingAutoStartOnline = true;
    };
    $('btnModeNormal').addEventListener('click', () => startVsAI(false));
    $('btnModeHell').addEventListener('click', () => startVsAI(true));

    $('btnCreateRoom').addEventListener('click', () => {
      Audio.unlock();
      if (!requireName()) return;
      pendingAutoStartOnline = false;
      const def = (activeGameConfig && activeGameConfig.defaultRules) || {};
      net.createRoom({
        title: `Bàn của ${savedProfile.name}`,
        rules: {
          allowChop: def.allowChop !== false,
          allowInstantWin: def.allowInstantWin !== false,
          require3SFirstGame: def.require3SFirstGame !== false
        },
        fillBots: false
      });
    });

    $('btnJoinRoom').addEventListener('click', () => {
      Audio.unlock();
      if (!requireName()) return;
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

    $('btnPass').addEventListener('click', () => {
      Audio.unlock();
      selectedIds.clear();
      net.passTurn();
    });

    $('btnPlay').addEventListener('click', () => {
      Audio.unlock();
      const ids = Array.from(selectedIds);
      if (ids.length === 0) return;
      selectedIds.clear();
      net.playCards(ids);
    });

    // Style & Rules modals
    ['btnOpenStyleLobby', 'btnChangeStyleStrip'].forEach((id) => {
      $(id).addEventListener('click', () => {
        renderStyleGrid();
        openModal('modalStyle');
      });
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

    // Keyboard shortcuts
    window.addEventListener('keydown', (e) => {
      if (!roomState || roomState.phase !== 'playing') return;
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if (e.key === 'p' || e.key === 'P' || e.key === 'Escape') {
        if (!$('btnPass').disabled) $('btnPass').click();
      }
    });
  }

  // Boot
  function init() {
    atmosphere = Atmosphere.initAtmosphere('atmosphereCanvas');
    renderStylePreviewStrip();
    bindEvents();
    net.connectIfAvailable();
    loadPublishedConfig();

    // Check invite link ?room=XXXXXX
    try {
      const params = new URLSearchParams(window.location.search);
      const roomParam = params.get('room');
      if (roomParam) {
        $('joinCodeInput').value = roomParam.toUpperCase();
        $('inviteRoomCode').textContent = roomParam.toUpperCase();
        $('inviteNameInput').value = savedProfile.name === 'Khách Miền Tây' ? '' : savedProfile.name || '';
        openModal('modalInvite');
        $('inviteNameInput').focus();
      }
    } catch (_) {}
  }

  document.addEventListener('DOMContentLoaded', init);
})();
