(function () {
  'use strict';

  const SharedConfig = window.TLMN.Config;
  const Rules = window.TLMN.Rules;
  const CardStyles = window.TLMN.CardStyles;

  const $ = (id) => document.getElementById(id);

  // Initialize Firebase
  // App riêng cho Admin, không lưu phiên: mỗi lần mở/tải lại trang đều phải đăng nhập lại.
  // Không ảnh hưởng phiên đăng nhập của trang game.
  const adminApp = firebase.initializeApp(SharedConfig.FIREBASE_CONFIG, 'tlmn-admin');
  const auth = adminApp.auth();
  auth.setPersistence(firebase.auth.Auth.Persistence.NONE);
  const db = adminApp.firestore();
  const configDocRef = db
    .collection(SharedConfig.FIRESTORE_DOC_PATH.collection)
    .doc(SharedConfig.FIRESTORE_DOC_PATH.docId);

  let currentUser = null;
  let config = SharedConfig.cloneDefaults();
  let activeDeckId = null;
  let activeSuitFilter = 'all';
  let pendingSingleCardId = null;
  let hasUnsaved = false;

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
    }, 3000);
  }

  function markDirty(dirty) {
    hasUnsaved = dirty !== false;
    $('unsavedBadge').classList.toggle('hidden', !hasUnsaved);
  }

  function showLoginError(msg) {
    const box = $('loginErrorBox');
    if (!msg) {
      box.classList.add('hidden');
      box.textContent = '';
      return;
    }
    box.textContent = msg;
    box.classList.remove('hidden');
  }

  function translateAuthError(err) {
    const code = (err && err.code) || '';
    switch (code) {
      case 'auth/popup-closed-by-user':
        return 'Bạn đã đóng cửa sổ đăng nhập Google.';
      case 'auth/operation-not-allowed':
        return 'Phương thức đăng nhập này chưa được bật trong Firebase Console → Authentication.';
      default:
        return (err && err.message) || 'Đăng nhập thất bại.';
    }
  }

  function slugify(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 28);
  }

  function getActiveDeck() {
    if (!activeDeckId) return null;
    return config.customDecks.find((d) => d.id === activeDeckId) || null;
  }

  // =========================================================
  // Cloudinary Upload Helper
  // =========================================================
  async function uploadToCloudinary(file, deckId, cardId) {
    const cc = SharedConfig.CLOUDINARY_CONFIG;
    const formData = new FormData();
    formData.append('file', file);
    formData.append('upload_preset', cc.uploadPreset);
    formData.append('folder', `${cc.defaultFolder}/${deckId}`);
    if (cardId) {
      formData.append('public_id', `${cardId}_${Date.now()}`);
    }

    const res = await fetch(cc.uploadUrl, {
      method: 'POST',
      body: formData
    });
    const data = await res.json();
    if (!res.ok || !data.secure_url) {
      throw new Error((data.error && data.error.message) || 'Upload Cloudinary thất bại.');
    }
    return data.secure_url;
  }

  // =========================================================
  // Load & Save Config (Firestore + Node server.js)
  // =========================================================
  async function checkAdmin(user) {
    const providerId = (await user.getIdTokenResult()).signInProvider;
    if (providerId !== 'google.com' || !user.email || !user.emailVerified) return false;
    try {
      // Đọc được (kể cả khi document không tồn tại) nghĩa là Rules công nhận Admin
      await db.doc(SharedConfig.ADMIN_CHECK_PATH).get({ source: 'server' });
      return true;
    } catch (err) {
      if (err.code === 'permission-denied') return false;
      throw err;
    }
  }

  async function loadConfigFromSources() {
    let loadedServer = null;
    let loadedFirestore = null;

    // 1) Try authenticated server.js endpoint
    if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
      try {
        const token = await currentUser.getIdToken();
        const res = await fetch('/api/admin/config', {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store'
        });
        if (res.status === 403) {
          const body = await res.json();
          showToast(body.error || 'Email này không có quyền Admin.', 'error');
        } else if (res.ok) {
          const data = await res.json();
          if (data && data.config) loadedServer = data.config;
        }
      } catch (_) {}
    }

    // 2) Try Firebase Firestore
    try {
      const snap = await configDocRef.get();
      if (snap.exists) {
        const d = snap.data();
        if (d && d.payloadJson) loadedFirestore = JSON.parse(d.payloadJson);
      }
    } catch (err) {
      console.warn('Firestore read warning:', err.message);
    }

    // Pick newest
    if (loadedFirestore && loadedServer) {
      const tFs = loadedFirestore.updatedAt ? Date.parse(loadedFirestore.updatedAt) : 0;
      const tSrv = loadedServer.updatedAt ? Date.parse(loadedServer.updatedAt) : 0;
      config = SharedConfig.mergeConfig(tFs >= tSrv ? loadedFirestore : loadedServer);
    } else if (loadedFirestore) {
      config = SharedConfig.mergeConfig(loadedFirestore);
    } else if (loadedServer) {
      config = SharedConfig.mergeConfig(loadedServer);
    } else {
      config = SharedConfig.cloneDefaults();
    }

    if (!activeDeckId && config.customDecks.length > 0) {
      activeDeckId = config.customDecks[0].id;
    }
    markDirty(false);
    renderAll();
  }

  async function saveAllConfig() {
    if (!currentUser) return;
    collectSettingsFromForm();
    config.updatedAt = new Date().toISOString();
    const payload = SharedConfig.mergeConfig(config);

    const btn = $('btnSaveAll');
    btn.disabled = true;
    btn.textContent = '⏳ Đang lưu...';

    let savedFs = false;
    let savedServer = false;
    const errors = [];

    // 1) Save to Firebase Firestore
    try {
      await configDocRef.set({
        payloadJson: JSON.stringify(payload),
        updatedAt: payload.updatedAt
      });
      savedFs = true;
    } catch (err) {
      errors.push(`Firestore: ${err.message}`);
    }

    // 2) Sync to local server.js (verified via Firebase ID token)
    if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
      try {
        const token = await currentUser.getIdToken(true);
        const res = await fetch('/api/config', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify(payload)
        });
        const body = await res.json();
        if (res.ok && body.ok) {
          savedServer = true;
          config = SharedConfig.mergeConfig(body.config);
        } else {
          errors.push(`Server: ${body.error || res.statusText}`);
        }
      } catch (err) {
        errors.push(`Server: ${err.message}`);
      }
    }

    btn.disabled = false;
    btn.textContent = '💾 Lưu & Xuất bản';

    if (savedFs || savedServer) {
      markDirty(false);
      const where = [savedFs ? 'Firestore' : null, savedServer ? 'Server' : null].filter(Boolean).join(' + ');
      showToast(`Đã lưu & xuất bản lên ${where}!`, 'ok');
      if (errors.length > 0) {
        $('saveStatusDetails').innerHTML = `Lần lưu gần nhất thành công (${where}), nhưng có cảnh báo: <code>${errors.join(' | ')}</code>`;
      } else {
        $('saveStatusDetails').innerHTML = `Đã đồng bộ thành công lên <strong>${where}</strong> lúc <code>${new Date(payload.updatedAt).toLocaleString('vi-VN')}</code>.`;
      }
      renderAll();
    } else {
      showToast(`Không thể lưu: ${errors.join(' | ')}`, 'error');
    }
  }

  // =========================================================
  // RENDERING
  // =========================================================
  // Test bài: xem thử 13 lá xếp sẵn bằng đúng hàm vẽ bài của game
  function renderTestStyleOptions() {
    const select = $('testStyleSelect');
    const current = select.value || getDefaultDeckId();
    // Chỉ xem thử bộ bài tự tạo, không liệt kê 3 bộ mặc định
    const styles = config.customDecks;
    select.innerHTML = styles
      .map((s) => `<option value="${escapeAttr(s.id)}">${escapeHtml(s.name)}</option>`)
      .join('');
    if (styles.length) {
      select.value = styles.some((s) => s.id === current) ? current : styles[0].id;
    }
  }

  function renderTestHand() {
    renderTestStyleOptions();
    // Bật tạm mọi bộ (kể cả bộ đang ẩn) để xem thử, không đổi cấu hình thật
    const preview = SharedConfig.mergeConfig(JSON.parse(JSON.stringify(config)));
    preview.customDecks.forEach((d) => (d.enabled = true));
    const pageStyle = document.body.dataset.cardStyle;
    CardStyles.applyAdminConfig(preview);
    document.body.dataset.cardStyle = pageStyle;

    const styleId = $('testStyleSelect').value;
    const suit = $('testHandSelect').value;
    const wrap = $('testHandCards');
    wrap.innerHTML = '';
    if (!styleId) {
      wrap.textContent = 'Chưa có bộ bài tự tạo nào để xem thử.';
      return;
    }
    for (let rank = 0; rank < 13; rank++) {
      // Tay hỗn hợp: xoay vòng 4 chất, riêng heo là heo Cơ
      const s = suit === 'mix' ? (rank === 12 ? 3 : rank % 4) : Number(suit);
      const el = CardStyles.createCardElement(Rules.createCard(rank, s), { styleId });
      el.addEventListener('click', () => el.classList.toggle('selected'));
      wrap.appendChild(el);
    }
  }

  function renderAll() {
    renderTestStyleOptions();
    renderBuiltinStyles();
    renderCustomDecksList();
    renderDeckEditor();
    populateSettingsForm();
  }

  // Bộ Admin chọn làm mặc định, nếu không có thì bộ tự tạo đang hiện đầu tiên
  function getDefaultDeckId() {
    const chosen = config.defaultStyleId;
    const builtin = config.builtinStyles[chosen];
    if (builtin && builtin.enabled !== false) return chosen;
    const visible = config.customDecks.filter((d) => d.enabled !== false);
    const deck = visible.find((d) => d.id === chosen) || visible[0];
    return deck ? deck.id : 'classic';
  }

  function renderBuiltinStyles() {
    const grid = $('builtinStylesGrid');
    grid.innerHTML = '';
    const ids = ['classic', 'moonlit', 'bamboo'];
    ids.forEach((id) => {
      const st = config.builtinStyles[id];
      const isDef = getDefaultDeckId() === id;
      const box = document.createElement('div');
      box.className = `builtin-style-box ${isDef ? 'is-default' : ''}`;
      box.innerHTML = `
        <div class="inline-check-row">
          <label class="toggle-item" style="font-weight:700;">
            <input type="checkbox" data-builtin-toggle="${id}" ${st.enabled !== false ? 'checked' : ''} />
            <span>${escapeHtml(st.name)}</span>
          </label>
          <button type="button" class="slot-btn" data-set-default="${id}">${isDef ? '★ Mặc định' : 'Đặt mặc định'}</button>
        </div>
        <div style="display:flex; gap:6px;">
          <input class="admin-input" style="padding:6px 9px; font-size:12.5px;" data-builtin-name="${id}" value="${escapeAttr(st.name)}" placeholder="Tên hiển thị" />
          <input class="admin-input" style="padding:6px 9px; font-size:12.5px; max-width:96px;" data-builtin-badge="${id}" value="${escapeAttr(st.badge)}" placeholder="Badge" />
        </div>
        <input class="admin-input" style="padding:6px 9px; font-size:12px;" data-builtin-sub="${id}" value="${escapeAttr(st.subtitle)}" placeholder="Mô tả" />
      `;

      box.querySelector(`[data-builtin-toggle="${id}"]`).addEventListener('change', (e) => {
        config.builtinStyles[id].enabled = e.target.checked;
        markDirty(true);
      });
      box.querySelector(`[data-builtin-name="${id}"]`).addEventListener('input', (e) => {
        config.builtinStyles[id].name = e.target.value;
        markDirty(true);
      });
      box.querySelector(`[data-builtin-badge="${id}"]`).addEventListener('input', (e) => {
        config.builtinStyles[id].badge = e.target.value;
        markDirty(true);
      });
      box.querySelector(`[data-builtin-sub="${id}"]`).addEventListener('input', (e) => {
        config.builtinStyles[id].subtitle = e.target.value;
        markDirty(true);
      });
      box.querySelector(`[data-set-default="${id}"]`).addEventListener('click', () => {
        config.defaultStyleId = id;
        config.builtinStyles[id].enabled = true;
        markDirty(true);
        renderBuiltinStyles();
        renderCustomDecksList();
      });

      grid.appendChild(box);
    });
  }

  function renderCustomDecksList() {
    const wrap = $('customDecksList');
    wrap.innerHTML = '';
    if (config.customDecks.length === 0) {
      wrap.innerHTML =
        '<div class="muted-text" style="grid-column:1/-1; padding:12px 0;">Chưa có bộ bài minh họa nào. Bấm <strong>+ Tạo bộ bài mới</strong> để bắt đầu upload ảnh lên Cloudinary!</div>';
      return;
    }

    config.customDecks.forEach((deck) => {
      const slotIds = getAllCardSlots().map((slot) => slot.id);
      const filled = slotIds.filter((k) => deck.cards && deck.cards[k]).length;
      const pct = Math.round((filled / slotIds.length) * 100);
      const isDef = getDefaultDeckId() === deck.id;
      const item = document.createElement('div');
      item.className = `deck-item ${deck.id === activeDeckId ? 'active' : ''}`;
      item.innerHTML = `
        <div class="deck-item-head">
          <strong>${escapeHtml(deck.name)} ${isDef ? '★' : ''}</strong>
          <span class="badge-pill">${deck.enabled ? 'Đang hiện' : 'Đang ẩn'}</span>
        </div>
        <p>${escapeHtml(deck.subtitle || '')}</p>
        <div class="deck-progress-bar"><div class="deck-progress-fill" style="width:${pct}%"></div></div>
        <small class="muted-text">${filled}/${slotIds.length} ảnh đã tải lên Cloudinary (${pct}%)</small>
      `;
      item.addEventListener('click', () => {
        activeDeckId = deck.id;
        renderCustomDecksList();
        renderDeckEditor();
      });
      wrap.appendChild(item);
    });
  }

  function renderDeckEditor() {
    const panel = $('deckEditorPanel');
    const deck = getActiveDeck();
    if (!deck) {
      panel.classList.add('hidden');
      return;
    }
    panel.classList.remove('hidden');

    $('editorDeckTitle').textContent = `${deck.name} (${deck.id})`;
    $('deckNameInput').value = deck.name;
    $('deckBadgeInput').value = deck.badge || '';
    $('deckThemeSelect').value = deck.themeClass || 'card-style-custom';
    $('deckSubtitleInput').value = deck.subtitle || '';
    $('deckEnabledCheck').checked = deck.enabled !== false;
    $('btnSetDeckDefault').textContent =
      getDefaultDeckId() === deck.id ? '★ Đang là mặc định' : '★ Đặt mặc định';

    renderCardSlots(deck);
  }

  function getAllCardSlots() {
    const list = [{ id: 'back', title: 'Mặt sau bài', suit: 'back', isBack: true }];
    for (let s = 0; s < 4; s++) {
      const sample = Rules.createCard(0, s);
      list.push({
        id: `num_${sample.suitKey}`,
        title: `Nền 3–10 ${sample.suitSymbol}`,
        suit: sample.suitKey,
        card: sample
      });
      // Chỉ J, Q, K, A, 2 có ảnh riêng; 3–10 dùng nền chung ở trên
      for (let r = 8; r < 13; r++) {
        const c = Rules.createCard(r, s);
        list.push({
          id: c.id,
          title: `${c.label}${c.suitSymbol}`,
          suit: c.suitKey,
          card: c
        });
      }
    }
    return list;
  }

  function renderCardSlots(deck) {
    const grid = $('cardSlotsGrid');
    grid.innerHTML = '';
    const slots = getAllCardSlots().filter((slot) => {
      const hasImg = Boolean(deck.cards && deck.cards[slot.id]);
      if (activeSuitFilter === 'all') return true;
      if (activeSuitFilter === 'missing') return !hasImg;
      return slot.suit === activeSuitFilter;
    });

    if (slots.length === 0) {
      grid.innerHTML = '<div class="muted-text" style="grid-column:1/-1;">Không có lá bài nào trong bộ lọc này!</div>';
      return;
    }

    slots.forEach((slot) => {
      const url = (deck.cards && deck.cards[slot.id]) || '';
      const el = document.createElement('div');
      el.className = `card-slot ${url ? 'has-image' : ''}`;
      el.dataset.slotId = slot.id;

      const thumb = document.createElement('div');
      thumb.className = 'card-slot-thumb';
      thumb.title = 'Bấm để tải / đổi ảnh lá bài này lên Cloudinary';
      if (url) {
        const img = document.createElement('img');
        // Ảnh xem trước dùng bản thu nhỏ, không tải ảnh gốc
        img.src = url.replace(
          /^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)/,
          '$1c_limit,w_240,h_346,f_auto,q_auto/'
        );
        img.loading = 'lazy';
        img.alt = slot.title;
        thumb.appendChild(img);
      } else {
        thumb.innerHTML = slot.isBack
          ? '<span style="font-size:22px; opacity:0.6;">✦</span>'
          : `<span style="font-size:16px; font-weight:800; color:${slot.card.suit >= 2 ? '#ff9b82' : '#cfe8ff'};">${slot.title}</span>`;
      }
      thumb.addEventListener('click', () => triggerSingleUpload(slot.id));

      const title = document.createElement('div');
      title.className = 'card-slot-title';
      title.textContent = slot.title;

      const idLabel = document.createElement('div');
      idLabel.className = 'card-slot-id';
      idLabel.textContent = slot.id;

      const actions = document.createElement('div');
      actions.className = 'card-slot-actions';

      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'slot-btn';
      upBtn.textContent = url ? 'Đổi' : 'Tải lên';
      upBtn.addEventListener('click', () => triggerSingleUpload(slot.id));
      actions.appendChild(upBtn);

      if (url) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'slot-btn danger';
        delBtn.textContent = 'Xóa';
        delBtn.addEventListener('click', () => {
          delete deck.cards[slot.id];
          markDirty(true);
          renderCustomDecksList();
          renderCardSlots(deck);
        });
        actions.appendChild(delBtn);
      }

      el.appendChild(thumb);
      el.appendChild(title);
      el.appendChild(idLabel);
      el.appendChild(actions);
      grid.appendChild(el);
    });
  }

  function triggerSingleUpload(cardId) {
    pendingSingleCardId = cardId;
    $('singleCardFileInput').value = '';
    $('singleCardFileInput').click();
  }

  async function handleBulkFiles(fileList) {
    const deck = getActiveDeck();
    if (!deck) return;
    const files = Array.from(fileList || []).filter((f) => f.type.startsWith('image/'));
    if (files.length === 0) return;

    const status = $('bulkUploadStatus');
    let okCount = 0;
    let skipCount = 0;
    let failCount = 0;

    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const cardId = CardStyles.normalizeFilenameToCardId(f.name);
      if (!cardId) {
        skipCount++;
        status.textContent = `Bỏ qua "${f.name}" (sai quy ước tên) — ${i + 1}/${files.length}`;
        continue;
      }
      status.textContent = `Đang tải ${f.name} → ${cardId} (${i + 1}/${files.length})...`;
      try {
        const url = await uploadToCloudinary(f, deck.id, cardId);
        deck.cards = deck.cards || {};
        deck.cards[cardId] = url;
        okCount++;
        markDirty(true);
        renderCardSlots(deck);
        renderCustomDecksList();
      } catch (err) {
        failCount++;
        console.error('Bulk upload failed for', f.name, err);
      }
    }

    status.textContent = `Hoàn tất: ${okCount} ảnh thành công, ${skipCount} sai tên, ${failCount} lỗi. Nhớ bấm "Lưu & Xuất bản"!`;
    showToast(`Đã upload ${okCount} ảnh lên Cloudinary!`, okCount > 0 ? 'ok' : 'error');
  }

  function populateSettingsForm() {
    $('cfgTitle').value = config.branding.title || '';
    $('cfgCrest').value = config.branding.crestLabel || '';
    $('cfgSubtitle').value = config.branding.subtitle || '';
    $('cfgAnnouncement').value = config.branding.announcement || '';

    $('cfgAllowChop').checked = config.defaultRules.allowChop !== false;
    $('cfgAllowInstantWin').checked = config.defaultRules.allowInstantWin !== false;
    $('cfgRequire3S').checked = config.defaultRules.require3SFirstGame !== false;
    $('cfgAllowCreateRoom').checked = config.defaultRules.allowCreateRoom !== false;
    $('cfgAllowEmotes').checked = config.defaultRules.allowEmotes !== false;
    $('cfgBotNames').value = (config.botNames || []).join('\n');
  }

  function collectSettingsFromForm() {
    config.branding.title = $('cfgTitle').value.trim() || 'Tiến Lên Miền Nam';
    config.branding.crestLabel = $('cfgCrest').value.trim() || 'ĐÊM TRĂNG SÔNG NƯỚC MIỀN TÂY';
    config.branding.subtitle = $('cfgSubtitle').value.trim();
    config.branding.announcement = $('cfgAnnouncement').value.trim();

    config.defaultRules.allowChop = $('cfgAllowChop').checked;
    config.defaultRules.allowInstantWin = $('cfgAllowInstantWin').checked;
    config.defaultRules.require3SFirstGame = $('cfgRequire3S').checked;
    config.defaultRules.allowCreateRoom = $('cfgAllowCreateRoom').checked;
    config.defaultRules.allowEmotes = $('cfgAllowEmotes').checked;

    const names = $('cfgBotNames')
      .value.split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    if (names.length > 0) config.botNames = names;
  }

  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  }

  function escapeAttr(s) {
    return escapeHtml(s);
  }

  // =========================================================
  // Event Wiring
  // =========================================================
  function bindEvents() {
    $('btnGoogleLogin').addEventListener('click', async () => {
      showLoginError('');
      try {
        const provider = new firebase.auth.GoogleAuthProvider();
        provider.setCustomParameters({ prompt: 'select_account' });
        await auth.signInWithPopup(provider);
      } catch (err) {
        showLoginError(translateAuthError(err));
      }
    });

    $('btnLogout').addEventListener('click', async () => {
      await auth.signOut();
    });

    // Test bài
    $('btnTestHand').addEventListener('click', renderTestHand);
    $('testStyleSelect').addEventListener('change', renderTestHand);
    $('testHandSelect').addEventListener('change', renderTestHand);

    // Save all
    $('btnSaveAll').addEventListener('click', saveAllConfig);

    // Tabs
    document.querySelectorAll('.admin-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.admin-tab').forEach((t) => t.classList.remove('active'));
        document.querySelectorAll('.tab-panel').forEach((p) => p.classList.add('hidden'));
        tab.classList.add('active');
        $(tab.dataset.tab).classList.remove('hidden');
      });
    });

    // New deck modal
    $('btnOpenNewDeck').addEventListener('click', () => {
      $('newDeckName').value = '';
      $('newDeckId').value = '';
      $('newDeckSubtitle').value = '';
      $('modalNewDeck').classList.remove('hidden');
    });
    $('newDeckName').addEventListener('input', () => {
      if (!$('newDeckId').dataset.manual) {
        $('newDeckId').value = slugify($('newDeckName').value);
      }
    });
    $('newDeckId').addEventListener('input', () => {
      $('newDeckId').dataset.manual = $('newDeckId').value ? '1' : '';
    });
    $('btnConfirmNewDeck').addEventListener('click', () => {
      const name = $('newDeckName').value.trim();
      const id = slugify($('newDeckId').value || name);
      if (!name || !id) {
        showToast('Vui lòng nhập tên bộ bài.', 'error');
        return;
      }
      if (config.customDecks.some((d) => d.id === id) || ['classic', 'moonlit', 'bamboo'].includes(id)) {
        showToast('Mã bộ bài đã tồn tại, hãy chọn mã khác.', 'error');
        return;
      }
      config.customDecks.push({
        id,
        name,
        subtitle: $('newDeckSubtitle').value.trim() || 'Bộ bài minh họa',
        badge: 'Minh họa',
        enabled: true,
        themeClass: 'card-style-custom',
        cards: {}
      });
      activeDeckId = id;
      markDirty(true);
      $('modalNewDeck').classList.add('hidden');
      renderCustomDecksList();
      renderDeckEditor();
      showToast(`Đã tạo bộ bài "${name}". Hãy upload ảnh lá bài!`, 'ok');
    });

    // Modal closes
    document.querySelectorAll('[data-close]').forEach((btn) => {
      btn.addEventListener('click', () => $(btn.dataset.close).classList.add('hidden'));
    });

    // Deck editor fields
    $('deckNameInput').addEventListener('input', (e) => {
      const d = getActiveDeck();
      if (!d) return;
      d.name = e.target.value;
      $('editorDeckTitle').textContent = `${d.name} (${d.id})`;
      markDirty(true);
      renderCustomDecksList();
    });
    $('deckBadgeInput').addEventListener('input', (e) => {
      const d = getActiveDeck();
      if (!d) return;
      d.badge = e.target.value;
      markDirty(true);
    });
    $('deckSubtitleInput').addEventListener('input', (e) => {
      const d = getActiveDeck();
      if (!d) return;
      d.subtitle = e.target.value;
      markDirty(true);
      renderCustomDecksList();
    });
    $('deckThemeSelect').addEventListener('change', (e) => {
      const d = getActiveDeck();
      if (!d) return;
      d.themeClass = e.target.value;
      markDirty(true);
    });
    $('deckEnabledCheck').addEventListener('change', (e) => {
      const d = getActiveDeck();
      if (!d) return;
      d.enabled = e.target.checked;
      markDirty(true);
      renderCustomDecksList();
    });
    $('btnSetDeckDefault').addEventListener('click', () => {
      const d = getActiveDeck();
      if (!d) return;
      config.defaultStyleId = d.id;
      d.enabled = true;
      markDirty(true);
      renderBuiltinStyles();
      renderCustomDecksList();
      renderDeckEditor();
      showToast(`Đã đặt "${d.name}" làm bộ mặc định (bấm Lưu để xuất bản).`, 'ok');
    });
    $('btnDeleteDeck').addEventListener('click', () => {
      const d = getActiveDeck();
      if (!d) return;
      if (!confirm(`Xóa bộ bài "${d.name}" khỏi cấu hình game?`)) return;
      config.customDecks = config.customDecks.filter((x) => x.id !== d.id);
      if (config.defaultStyleId === d.id) config.defaultStyleId = '';
      activeDeckId = config.customDecks[0] ? config.customDecks[0].id : null;
      markDirty(true);
      renderAll();
    });

    // Suit filter chips
    document.querySelectorAll('#suitFilterBar .filter-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        document.querySelectorAll('#suitFilterBar .filter-chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        activeSuitFilter = chip.dataset.filter;
        const d = getActiveDeck();
        if (d) renderCardSlots(d);
      });
    });

    // Single card upload
    $('singleCardFileInput').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      const deck = getActiveDeck();
      const cardId = pendingSingleCardId;
      if (!file || !deck || !cardId) return;

      const slotEl = document.querySelector(`.card-slot[data-slot-id="${cardId}"]`);
      if (slotEl) slotEl.classList.add('uploading');
      showToast(`Đang upload ${cardId} lên Cloudinary...`);
      try {
        const url = await uploadToCloudinary(file, deck.id, cardId);
        deck.cards = deck.cards || {};
        deck.cards[cardId] = url;
        markDirty(true);
        renderCardSlots(deck);
        renderCustomDecksList();
        showToast(`Upload ${cardId} thành công!`, 'ok');
      } catch (err) {
        showToast(`Lỗi upload: ${err.message}`, 'error');
      } finally {
        if (slotEl) slotEl.classList.remove('uploading');
      }
    });

    // Bulk upload
    $('bulkUploadInput').addEventListener('change', (e) => {
      handleBulkFiles(e.target.files);
      e.target.value = '';
    });
    const dz = $('bulkDropzone');
    dz.addEventListener('dragover', (e) => {
      e.preventDefault();
      dz.classList.add('dragover');
    });
    dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
    dz.addEventListener('drop', (e) => {
      e.preventDefault();
      dz.classList.remove('dragover');
      handleBulkFiles(e.dataTransfer.files);
    });

    // Settings dirty tracking
    [
      'cfgTitle',
      'cfgCrest',
      'cfgSubtitle',
      'cfgAnnouncement',
      'cfgAllowChop',
      'cfgAllowInstantWin',
      'cfgRequire3S',
      'cfgAllowCreateRoom',
      'cfgAllowEmotes',
      'cfgBotNames'
    ].forEach((id) => {
      $(id).addEventListener('input', () => markDirty(true));
      $(id).addEventListener('change', () => markDirty(true));
    });

    // Security tab helpers
    $('btnCopyRules').addEventListener('click', () => {
      const txt = $('firestoreRulesSnippet').textContent;
      navigator.clipboard?.writeText(txt).then(
        () => showToast('Đã chép Firestore Rules!', 'ok'),
        () => showToast('Không chép được, hãy bôi đen copy thủ công.')
      );
    });

    $('btnExportJson').addEventListener('click', () => {
      collectSettingsFromForm();
      const blob = new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `tlmn-config-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    });

    $('importJsonInput').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        config = SharedConfig.mergeConfig(parsed);
        activeDeckId = config.customDecks[0] ? config.customDecks[0].id : null;
        markDirty(true);
        renderAll();
        showToast('Đã nhập JSON! Nhớ bấm "Lưu & Xuất bản".', 'ok');
      } catch (_) {
        showToast('File JSON không hợp lệ.', 'error');
      }
      e.target.value = '';
    });

    // Warn before leaving with unsaved changes
    window.addEventListener('beforeunload', (e) => {
      if (hasUnsaved) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  }

  // Auth listener: chỉ mở dashboard sau khi xác nhận đúng tài khoản Admin
  function showLoginView() {
    $('adminLoginView').classList.remove('hidden');
    $('adminDashboardView').classList.add('hidden');
  }

  auth.onAuthStateChanged(async (user) => {
    currentUser = null;
    showLoginView();
    if (!user) return;

    let allowed = false;
    let failure = 'Tài khoản này không có quyền Admin.';
    try {
      allowed = await checkAdmin(user);
    } catch (err) {
      failure = `Không kiểm tra được quyền Admin: ${err.message}`;
    }
    if (auth.currentUser !== user) return;
    if (!allowed) {
      showLoginError(failure);
      await auth.signOut();
      return;
    }

    currentUser = user;
    showLoginError('');
    $('adminLoginView').classList.add('hidden');
    $('adminDashboardView').classList.remove('hidden');
    $('adminUserLabel').textContent = `Đăng nhập: ${user.displayName || 'Admin'}`;
    await loadConfigFromSources();
  });

  bindEvents();
})();
