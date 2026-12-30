(function (root) {
  'use strict';

  const Rules = root.TLMN.Rules;
  const SharedConfig = root.TLMN.Config;

  const STORAGE_KEY = 'tlmn_card_style_v1';

  // Built-in vector card styles (Admin can toggle visibility, rename, or choose default)
  const BASE_BUILTIN_STYLES = [
    {
      id: 'classic',
      name: 'Cổ Điển',
      subtitle: 'Mặt bài trắng ngà truyền thống, rõ nét',
      badge: 'Mặc định',
      themeClass: 'card-style-classic',
      previewSuit: 'hearts',
      isBuiltin: true,
      enabled: true,
      cards: {}
    },
    {
      id: 'moonlit',
      name: 'Đêm Trăng',
      subtitle: 'Xanh đêm ánh bạc & vàng đèn dầu miền Tây',
      badge: 'Hợp cảnh',
      themeClass: 'card-style-moonlit',
      previewSuit: 'spades',
      isBuiltin: true,
      enabled: true,
      cards: {}
    }
  ];

  // Dynamic style registry driven strictly by Admin config (no user uploads)
  let availableStyles = BASE_BUILTIN_STYLES.slice();
  let defaultStyleId = 'classic';
  // Chỉ có giá trị khi người chơi đã tự chọn bộ bài
  let currentStyleId = loadSavedStyleId();

  function loadSavedStyleId() {
    try {
      return localStorage.getItem(STORAGE_KEY);
    } catch (_) {
      return null;
    }
  }

  function applyAdminConfig(cfg) {
    const merged = SharedConfig ? SharedConfig.mergeConfig(cfg) : cfg;
    const nextList = [];

    // Built-in styles toggled by admin
    for (const base of BASE_BUILTIN_STYLES) {
      const override = merged.builtinStyles && merged.builtinStyles[base.id];
      const enabled = override ? override.enabled !== false : true;
      if (enabled) {
        nextList.push(
          Object.assign({}, base, {
            name: (override && override.name) || base.name,
            subtitle: (override && override.subtitle) || base.subtitle,
            badge: (override && override.badge) || base.badge,
            enabled: true,
            cards: {}
          })
        );
      }
    }

    // Admin-published illustrated decks (Cloudinary URLs)
    if (Array.isArray(merged.customDecks)) {
      for (const deck of merged.customDecks) {
        if (!deck || deck.enabled === false) continue;
        nextList.push({
          id: deck.id,
          name: deck.name,
          subtitle: deck.subtitle || 'Bộ bài minh họa',
          badge: deck.badge || 'Minh họa',
          themeClass:
            deck.themeClass && deck.themeClass !== 'card-style-bamboo' ? deck.themeClass : 'card-style-custom',
          isBuiltin: false,
          enabled: true,
          numberStyle: deck.numberStyle,
          darkBg: deck.darkBg === true,
          cards: deck.cards || {}
        });
      }
    }

    // Mặc định: bộ Admin chọn, nếu không có thì bộ đầu tiên Admin tạo
    if (nextList.length === 0) nextList.push(Object.assign({}, BASE_BUILTIN_STYLES[0]));
    // Bộ của Admin đứng trước các bộ mặc định
    nextList.sort((x, y) => Number(x.isBuiltin) - Number(y.isBuiltin));
    availableStyles = nextList;
    const fallback = availableStyles.find((s) => !s.isBuiltin) || availableStyles[0];
    defaultStyleId = availableStyles.some((s) => s.id === merged.defaultStyleId)
      ? merged.defaultStyleId
      : fallback.id;

    if (typeof document !== 'undefined') {
      document.body.dataset.cardStyle = getCurrentStyle().id;
    }
    preloadCurrentStyle();
    window.dispatchEvent(new CustomEvent('tlmn:cardstylechange', { detail: getCurrentStyle() }));
  }

  function getStyles() {
    return availableStyles.slice();
  }

  function getCurrentStyle() {
    return (
      availableStyles.find((s) => s.id === currentStyleId) ||
      availableStyles.find((s) => s.id === defaultStyleId) ||
      availableStyles[0]
    );
  }

  function getCurrentStyleId() {
    return getCurrentStyle().id;
  }

  function setStyle(styleId) {
    const found = availableStyles.find((s) => s.id === styleId);
    if (!found) return false;
    currentStyleId = found.id;
    try {
      localStorage.setItem(STORAGE_KEY, currentStyleId);
    } catch (_) {}
    document.body.dataset.cardStyle = currentStyleId;
    preloadCurrentStyle();
    window.dispatchEvent(new CustomEvent('tlmn:cardstylechange', { detail: found }));
    return true;
  }

  function getCardImageUrl(cardId, styleObj) {
    const style = styleObj || getCurrentStyle();
    if (!style || !style.cards) return null;
    const url = style.cards[cardId];
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return null;
    // Cloudinary thu nhỏ sẵn và làm nét, đẹp hơn để trình duyệt tự thu ảnh gốc
    return url.replace(
      /^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)/,
      '$1c_fill,w_312,h_450,f_auto,q_auto:best,e_sharpen:60/'
    );
  }

  // Tải trước ảnh của bộ bài đang dùng để lá bài hiện hình ngay khi ra bàn
  const preloadedImages = new Map();

  function preloadCurrentStyle() {
    preloadStyle(getCurrentStyle().id);
  }

  function preloadStyle(styleId) {
    // Chỉ cần ở trang chơi, trang admin không cần
    if (typeof document === 'undefined' || !document.getElementById('handCards')) return;
    const style = availableStyles.find((s) => s.id === styleId);
    if (!style || !style.cards) return;
    for (const cardId of Object.keys(style.cards)) {
      // Lá 3–10 dùng nền chung num_*, không cần tải ảnh riêng
      if (/^([3-9]|10)_/.test(cardId)) continue;
      const url = getCardImageUrl(cardId, style);
      if (!url || preloadedImages.has(url)) continue;
      const img = new Image();
      img.addEventListener('error', () => preloadedImages.delete(url));
      img.src = url;
      preloadedImages.set(url, img);
    }
  }

  // Helper also reused by Admin bulk uploader
  function normalizeFilenameToCardId(filename) {
    const base = String(filename || '')
      .replace(/^.*[\\/]/, '')
      .replace(/\.(png|jpg|jpeg|webp|svg)$/i, '')
      .trim()
      .toLowerCase();

    if (base === 'back' || base === 'card_back' || base === 'mat_sau' || base === 'lung') {
      return 'back';
    }

    // Nền chung cho các lá 3–10 của một chất: num_spades, num_hearts...
    if (/^num_(all|spades|clubs|diamonds|hearts)$/.test(base)) return base;

    const direct = base.match(/^(3|4|5|6|7|8|9|10|j|q|k|a|2)[_-](spades|clubs|diamonds|hearts)$/);
    // Lá 3–10 chỉ dùng nền chung, không nhận ảnh riêng
    if (direct) return /^([3-9]|10)$/.test(direct[1]) ? null : `${direct[1]}_${direct[2]}`;

    const shortMap = { s: 'spades', c: 'clubs', d: 'diamonds', h: 'hearts', b: 'spades', t: 'clubs', r: 'diamonds' };
    const shorthand = base.match(/^(3|4|5|6|7|8|9|10|j|q|k|a|2)(s|c|d|h|b|t|r)$/);
    if (shorthand) return /^([3-9]|10)$/.test(shorthand[1]) ? null : `${shorthand[1]}_${shortMap[shorthand[2]]}`;

    return null;
  }

  function suitSvg(suitKey) {
    switch (suitKey) {
      case 'spades':
        return `<svg viewBox="0 0 24 24" class="suit-svg" aria-hidden="true"><path d="M12 2.2C9.5 6.3 4.2 10.2 4.2 14.3c0 2.5 1.9 4.2 4.2 4.2 1.3 0 2.3-.6 3-1.5-.1 2-.8 3.6-2.4 4.6h6c-1.6-1-2.3-2.6-2.4-4.6.7.9 1.7 1.5 3 1.5 2.3 0 4.2-1.7 4.2-4.2 0-4.1-5.3-8-7.8-12.1z"/></svg>`;
      case 'clubs':
        return `<svg viewBox="0 0 24 24" class="suit-svg" aria-hidden="true"><circle cx="12" cy="7.3" r="4.1"/><circle cx="7.4" cy="13.2" r="3.9"/><circle cx="16.6" cy="13.2" r="3.9"/><path d="M12 7.3l4.6 5.9-4.6 2.4-4.6-2.4z"/><path d="M11 13.5h2l.6 5.3c.2 1.2.8 2 1.9 2.6h-7c1.1-.6 1.7-1.4 1.9-2.6l.6-5.3z"/></svg>`;
      case 'diamonds':
        return `<svg viewBox="0 0 24 24" class="suit-svg" aria-hidden="true"><path d="M12 2.1L20.3 12 12 21.9 3.7 12 12 2.1z"/></svg>`;
      case 'hearts':
      default:
        return `<svg viewBox="0 0 24 24" class="suit-svg" aria-hidden="true"><path d="M12 21.1C10.9 20 3.2 14.3 3.2 8.7 3.2 5.6 5.6 3.3 8.4 3.3c1.6 0 2.9.8 3.6 2 .7-1.2 2-2 3.6-2 2.8 0 5.2 2.3 5.2 5.4 0 5.6-7.7 11.3-8.8 12.4z"/></svg>`;
    }
  }

  function centerEmblemHtml(card, style) {
    const svg = suitSvg(card.suitKey);
    const styleId = style.id;
    // Bộ có sẵn: J, Q, K, A, 2 trình bày y như các quân còn lại
    if (style.isBuiltin) {
      return `
      <div class="card-center card-center-num">
        <div class="center-suit-main">${svg}</div>
      </div>
    `;
    }
    if (card.rank === 12) {
      return `
        <div class="card-center card-center-heo">
          <span class="heo-tag">HEO</span>
          <div class="center-suit-main">${svg}</div>
        </div>
      `;
    }
    if (card.rank >= 8 && card.rank <= 10) {
      const titles = { 8: 'BỒI', 9: 'ĐẦM', 10: 'GIÀ' };
      return `
        <div class="card-center card-center-court">
          <div class="court-frame">
            <span class="court-letter">${card.label}</span>
            <div class="court-suit">${svg}</div>
            <span class="court-title">${styleId === 'moonlit' ? 'TRĂNG' : titles[card.rank]}</span>
          </div>
        </div>
      `;
    }
    if (card.rank === 11) {
      return `
        <div class="card-center card-center-ace">
          <div class="ace-medallion">${svg}</div>
        </div>
      `;
    }
    return `
      <div class="card-center card-center-num">
        <div class="center-suit-main">${svg}</div>
      </div>
    `;
  }

  // Ưu tiên nền riêng của chất, không có thì dùng nền chung num_all
  function sharedBgId(suitKey, style) {
    const own = `num_${suitKey}`;
    return style.cards && style.cards[own] ? own : 'num_all';
  }

  function createCardElement(card, options) {
    const opts = Object.assign(
      {
        styleId: getCurrentStyle().id,
        size: 'normal',
        selected: false,
        hinted: false,
        disabled: false
      },
      options
    );
    const style = availableStyles.find((s) => s.id === opts.styleId) || getCurrentStyle();
    // Lá 3–10 của bộ admin có thể mượn mẫu có sẵn thay vì ảnh nền riêng
    const borrowed = !style.isBuiltin && card.rank <= 7 && style.numberStyle && style.numberStyle !== 'own';
    const el = document.createElement('div');
    const isRed = card.suit === 2 || card.suit === 3;
    el.className = [
      'playing-card',
      borrowed ? `card-style-${style.numberStyle}` : style.themeClass,
      `card-size-${opts.size}`,
      isRed ? 'suit-red' : 'suit-black',
      `suit-${card.suitKey}`,
      card.rank === 12 && !style.isBuiltin ? 'is-heo' : '',
      // Bộ nền đen: chỉ đổi màu các lá 3–10 (rank 0–7)
      style.darkBg && card.rank <= 7 ? 'dark-bg' : '',
      opts.selected ? 'selected' : '',
      opts.hinted ? 'hinted' : '',
      opts.disabled ? 'disabled' : ''
    ]
      .filter(Boolean)
      .join(' ');
    el.dataset.cardId = card.id;
    el.setAttribute('aria-label', `${card.label} ${Rules.SUIT_NAMES_VI[card.suit]}`);

    const cornerHtml = `
      <div class="card-corner card-corner-tl">
        <span class="corner-rank">${card.label}</span>
        <span class="corner-suit">${suitSvg(card.suitKey)}</span>
      </div>
      <div class="card-corner card-corner-br">
        <span class="corner-rank">${card.label}</span>
        <span class="corner-suit">${suitSvg(card.suitKey)}</span>
      </div>
    `;

    el.innerHTML = `<div class="card-face-fallback">${cornerHtml}${centerEmblemHtml(card, borrowed ? { id: style.numberStyle, isBuiltin: true } : style)}</div>`;

    // Lá 3–10 (rank 0–7): chỉ dùng nền chung theo chất, số và chất vẽ đè lên trên
    const isShared = card.rank <= 7;
    const imgUrl = borrowed ? null : getCardImageUrl(isShared ? sharedBgId(card.suitKey, style) : card.id, style);
    if (imgUrl) {
      const loadedClass = isShared ? 'has-shared-bg' : 'has-custom-img';
      const img = document.createElement('img');
      img.className = 'card-custom-img';
      img.alt = `${card.label} ${Rules.SUIT_NAMES_VI[card.suit]}`;
      img.draggable = false;
      img.src = imgUrl;
      img.addEventListener('error', () => {
        img.remove();
        el.classList.remove(loadedClass);
      });
      img.addEventListener('load', () => {
        el.classList.add(loadedClass);
      });
      el.appendChild(img);
    }

    return el;
  }

  function createCardBackElement(options) {
    const opts = Object.assign({ styleId: getCurrentStyle().id, size: 'mini' }, options);
    const style = availableStyles.find((s) => s.id === opts.styleId) || getCurrentStyle();
    const el = document.createElement('div');
    el.className = ['playing-card', 'card-back', style.themeClass, `card-size-${opts.size}`].join(' ');
    el.innerHTML = `
      <div class="card-back-pattern">
        <div class="card-back-inner">
          <span class="card-back-motif">✦</span>
        </div>
      </div>
    `;

    const imgUrl = getCardImageUrl('back', style);
    if (imgUrl) {
      const img = document.createElement('img');
      img.className = 'card-custom-img';
      img.alt = 'Mặt sau lá bài';
      img.draggable = false;
      img.src = imgUrl;
      img.addEventListener('error', () => img.remove());
      el.appendChild(img);
    }

    return el;
  }

  if (typeof document !== 'undefined') {
    document.body.dataset.cardStyle = getCurrentStyle().id;
  }

  root.TLMN.CardStyles = {
    getStyles,
    getCurrentStyle,
    getCurrentStyleId,
    getDefaultStyleId: () => defaultStyleId,
    preloadStyle,
    setStyle,
    applyAdminConfig,
    createCardElement,
    createCardBackElement,
    normalizeFilenameToCardId,
    suitSvg
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
