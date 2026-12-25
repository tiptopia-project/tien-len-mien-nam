(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.TLMN = root.TLMN || {};
    root.TLMN.Config = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const FIREBASE_CONFIG = {
    apiKey: 'AIzaSyCEU_hkazFaQ47eBcWglU0QZr5N4i_XPFk',
    authDomain: 'eng-vocab-website.firebaseapp.com',
    projectId: 'eng-vocab-website',
    storageBucket: 'eng-vocab-website.firebasestorage.app',
    messagingSenderId: '669746577120',
    appId: '1:669746577120:web:494b943ef1319ce4d69a85',
    measurementId: 'G-DHBPC5RL89'
  };

  const CLOUDINARY_CONFIG = {
    cloudName: 'dglxrlydv',
    uploadPreset: 'vocab_images',
    uploadUrl: 'https://api.cloudinary.com/v1_1/dglxrlydv/image/upload',
    defaultFolder: 'tien-len-mien-nam'
  };

  const FIRESTORE_DOC_PATH = {
    collection: 'tlmn_config',
    docId: 'game_settings'
  };

  const DEFAULT_GAME_CONFIG = {
    version: 1,
    updatedAt: null,
    updatedBy: null,
    branding: {
      title: 'Tiến Lên Miền Nam',
      subtitle: 'Đánh bài giải trí bên ánh đèn sông nước & trăng rằm quê nhà',
      crestLabel: 'ĐÊM TRĂNG SÔNG NƯỚC MIỀN TÂY',
      announcement: ''
    },
    defaultRules: {
      allowChop: true,
      allowInstantWin: true,
      require3SFirstGame: true,
      difficulty: 'medium',
      allowCreateRoom: true,
      allowEmotes: true
    },
    botNames: ['Út Miền Tây', 'Hai Lúa', 'Tư Bến Tre', 'Ba Cần Thơ', 'Năm Vĩnh Long', 'Sáu Đồng Tháp'],
    defaultStyleId: 'classic',
    builtinStyles: {
      classic: { enabled: true, name: 'Cổ Điển', subtitle: 'Mặt bài trắng ngà truyền thống, rõ nét', badge: 'Mặc định' },
      moonlit: { enabled: true, name: 'Đêm Trăng', subtitle: 'Xanh đêm ánh bạc & vàng đèn dầu miền Tây', badge: 'Hợp cảnh' },
      bamboo: { enabled: true, name: 'Giấy Dó', subtitle: 'Sắc giấy cổ truyền, mực tàu & son đỏ', badge: 'Dân gian' }
    },
    // Admin-created illustrated decks backed by Cloudinary URLs:
    // [{ id, name, subtitle, badge, enabled, themeClass, cards: { '3_spades': 'https://res.cloudinary.com/...', 'back': '...' } }]
    customDecks: [],
    // Optional whitelist of admin emails. If empty, any authenticated Firebase user is allowed during initial setup
    // (you can lock it down right inside the Admin page & Firestore Security Rules).
    adminEmails: []
  };

  function cloneDefaults() {
    return JSON.parse(JSON.stringify(DEFAULT_GAME_CONFIG));
  }

  function mergeConfig(partial) {
    const base = cloneDefaults();
    if (!partial || typeof partial !== 'object') return base;
    if (partial.version) base.version = partial.version;
    if (partial.updatedAt) base.updatedAt = partial.updatedAt;
    if (partial.updatedBy) base.updatedBy = partial.updatedBy;
    if (partial.branding && typeof partial.branding === 'object') {
      base.branding = Object.assign(base.branding, partial.branding);
    }
    if (partial.defaultRules && typeof partial.defaultRules === 'object') {
      base.defaultRules = Object.assign(base.defaultRules, partial.defaultRules);
    }
    if (Array.isArray(partial.botNames) && partial.botNames.length > 0) {
      base.botNames = partial.botNames.map((n) => String(n).trim()).filter(Boolean).slice(0, 12);
    }
    if (partial.defaultStyleId) {
      base.defaultStyleId = String(partial.defaultStyleId);
    }
    if (partial.builtinStyles && typeof partial.builtinStyles === 'object') {
      for (const id of Object.keys(base.builtinStyles)) {
        if (partial.builtinStyles[id] && typeof partial.builtinStyles[id] === 'object') {
          base.builtinStyles[id] = Object.assign(base.builtinStyles[id], partial.builtinStyles[id]);
        }
      }
    }
    if (Array.isArray(partial.customDecks)) {
      base.customDecks = partial.customDecks
        .filter((d) => d && typeof d === 'object' && d.id && d.name)
        .map((d) => ({
          id: String(d.id).replace(/[^a-z0-9_-]/gi, '').toLowerCase(),
          name: String(d.name).slice(0, 40),
          subtitle: String(d.subtitle || 'Bộ bài minh họa').slice(0, 80),
          badge: String(d.badge || 'Minh họa').slice(0, 18),
          enabled: d.enabled !== false,
          themeClass: ['card-style-custom', 'card-style-classic', 'card-style-moonlit', 'card-style-bamboo'].includes(d.themeClass)
            ? d.themeClass
            : 'card-style-custom',
          cards: d.cards && typeof d.cards === 'object' ? Object.assign({}, d.cards) : {}
        }));
    }
    if (Array.isArray(partial.adminEmails)) {
      base.adminEmails = partial.adminEmails
        .map((e) => String(e).trim().toLowerCase())
        .filter(Boolean);
    }
    return base;
  }

  return {
    FIREBASE_CONFIG,
    CLOUDINARY_CONFIG,
    FIRESTORE_DOC_PATH,
    DEFAULT_GAME_CONFIG,
    cloneDefaults,
    mergeConfig
  };
});
