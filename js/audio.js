(function (root) {
  'use strict';

  const STORAGE_MUTE = 'tlmn_audio_muted_v1';

  let ctx = null;
  let muted = false;

  function ensureContext() {
    if (!ctx && (window.AudioContext || window.webkitAudioContext)) {
      const AC = window.AudioContext || window.webkitAudioContext;
      ctx = new AC();
    }
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function playTone(freq, duration, type, volume, freqEnd) {
    if (muted) return;
    const ac = ensureContext();
    if (!ac) return;
    const now = ac.currentTime;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, now);
    if (freqEnd) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume || 0.08, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  function playNoiseBurst(duration, freq, volume, delay) {
    if (muted) return;
    const ac = ensureContext();
    if (!ac) return;
    const bufferSize = Math.floor(ac.sampleRate * duration);
    const buffer = ac.createBuffer(1, bufferSize, ac.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
    }
    const src = ac.createBufferSource();
    src.buffer = buffer;

    const filter = ac.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = freq || 1400;
    filter.Q.value = 1.4;

    const gain = ac.createGain();
    gain.gain.value = volume || 0.08;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ac.destination);
    src.start(ac.currentTime + (delay || 0)); // delay tính bằng giây
  }

  // Âm thanh từ file: default / saomadoduoc / nhaydi = combo hình, set1 = 1 heo, set2 = từ 2 heo và chặt heo, chientruong = không thể cản, rank1 / rank2 / rank3 = về nhất / nhì / ba
  const CLIPS = {};
  const playing = {};
  const startedAt = {};
  ['default', 'saomadoduoc', 'nhaydi-ngan', 'set1', 'set2', 'chientruong', 'rank1', 'rank2', 'rank3', 'kiem', 'gietngop', 'xamco', 'help'].forEach((name) => {
    if (typeof fetch !== 'function') return;
    // Tải sẵn để tiếng phát đúng lúc; chỉ giải mã khi phát lần đầu
    const data = fetch(`assets/sounds/${name}.mp3`).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(r.status)));
    data.catch(() => {});
    CLIPS[name] = { data, buffer: null };
  });

  // Xám cô lấn át mọi tiếng của cùng nước đánh, trừ "không thể cản"
  const KEEP_WITH_TRIPLE = ['xamco', 'chientruong', 'gietngop', 'rank3', 'help'];
  let tripleAt = 0;
  let tripleClip = '';
  const cutByTriple = (name, at) => name !== tripleClip && !KEEP_WITH_TRIPLE.includes(name) && Math.abs(at - tripleAt) < 700;

  function playClip(name) {
    const clip = CLIPS[name];
    if (muted || !clip) return;
    const ac = ensureContext();
    if (!ac) return;
    if (name === 'chientruong') {
      Object.keys(playing).forEach((key) => {
        if (!key.startsWith('rank')) playing[key].stop();
      });
    }
    // Cùng một nước đánh có thể gọi 2 lần (chặt + hiệu ứng lá bài): chỉ phát 1 lần
    const now = Date.now();
    if (now - (startedAt[name] || 0) < 600) return;
    startedAt[name] = now;
    if (cutByTriple(name, now)) return;
    if (!clip.buffer) {
      clip.buffer = clip.data.then((d) => new Promise((ok, fail) => ac.decodeAudioData(d, ok, fail)));
    }
    clip.buffer
      .then((buffer) => {
        if (cutByTriple(name, now)) return;
        // rank1 chỉ bị tắt khi rank2 phát; rank2 thì không âm nào tắt được
        if (name === 'rank2' && playing.rank1) playing.rank1.stop();
        else if (!name.startsWith('rank') && playing[name]) playing[name].stop();
        const source = ac.createBufferSource();
        source.buffer = buffer;
        source.connect(ac.destination);
        source.start();
        playing[name] = source;
      })
      .catch(() => {});
  }

  // Combo hình không có heo: sảnh tới A, đôi / 3 lá A, còn lại
  function sfxPicture(cards, comboType) {
    const hasAce = cards.some((c) => c.rank === 11);
    if (comboType === 'straight' && hasAce) playClip('saomadoduoc');
    else if ((comboType === 'pair' || comboType === 'triple') && hasAce) playClip('nhaydi-ngan');
    else playClip('default');
  }

  function sfxTwo(count) {
    playClip(count > 1 ? 'set2' : 'set1');
  }

  // Đánh lẻ quân A
  function sfxAce() {
    playClip('kiem');
  }

  // Đánh 3 lá giống nhau: 3 lá A dùng saomadoduoc, 3 lá 2 dùng xamco, các xám cô còn lại dùng gietngop
  function sfxTriple(rank) {
    tripleAt = Date.now();
    // A = 11, 2 = 12
    tripleClip = rank === 12 ? 'xamco' : rank === 11 ? 'saomadoduoc' : 'gietngop';
    Object.keys(playing).forEach((key) => {
      if (key !== tripleClip && !KEEP_WITH_TRIPLE.includes(key)) playing[key].stop();
    });
    playClip(tripleClip);
  }

  // "Lực bất tòng tâm": chỉ máy của người bị bỏ lượt phát
  function sfxHopeless() {
    playClip('help');
  }

  function sfxRank(rank) {
    playClip(`rank${rank}`);
  }

  function sfxSelect() {
    playTone(540, 0.055, 'triangle', 0.04, 660);
  }

  function sfxCardPlay(count) {
    const n = Math.min(Math.max(count || 1, 1), 6);
    for (let i = 0; i < n; i++) {
      setTimeout(() => {
        playNoiseBurst(0.075, 1600 + i * 160, 0.075);
        playTone(180 + i * 28, 0.07, 'sine', 0.04, 95);
      }, i * 38);
    }
  }

  // Khớp với hiệu ứng chia bài trong app.js: lá bay trong 1,6 giây, lật ở giây 2,25
  function sfxDeal() {
    // Tiếng "xoẹt" từng lá rời bộ bài
    for (let i = 0; i < 26; i++) {
      const at = i * 0.062;
      playNoiseBurst(0.07, 2600 + (i % 4) * 320, 0.16, at);
      // Tiếng lá chạm bàn, cứ 2 lá một lần
      if (i % 2 === 0) playNoiseBurst(0.035, 620, 0.2, at + 0.3);
    }
    // Tiếng rẹt lật bài trên tay, cao dần
    for (let i = 0; i < 13; i++) {
      playNoiseBurst(0.045, 1500 + i * 190, 0.18, 2.25 + i * 0.022);
    }
  }

  function sfxPass() {
    playTone(290, 0.14, 'sine', 0.05, 190);
  }

  function sfxChop() {
    playClip('set2');
  }

  function sfxUnstoppable() {
    playClip('chientruong');
  }

  function sfxWin() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => {
      setTimeout(() => playTone(n, 0.36, 'triangle', 0.09, n * 1.01), idx * 100);
    });
  }

  function sfxLose() {
    const notes = [392, 349.23, 293.66];
    notes.forEach((n, idx) => {
      setTimeout(() => playTone(n, 0.28, 'sine', 0.07, n * 0.96), idx * 130);
    });
  }

  function sfxYourTurn() {
    playTone(660, 0.09, 'sine', 0.045, 880);
  }

  function sfxError() {
    playTone(200, 0.12, 'sawtooth', 0.04, 150);
  }

  function setMuted(val) {
    muted = Boolean(val);
    try {
      localStorage.setItem(STORAGE_MUTE, muted ? '1' : '0');
    } catch (_) {}
    return muted;
  }

  function toggleMute() {
    return setMuted(!muted);
  }

  function unlock() {
    ensureContext();
  }

  root.TLMN.Audio = {
    isMuted: () => muted,
    setMuted,
    toggleMute,
    unlock,
    sfxSelect,
    sfxCardPlay,
    sfxDeal,
    sfxPass,
    sfxChop,
    sfxUnstoppable,
    sfxPicture,
    sfxRank,
    sfxAce,
    sfxTriple,
    sfxHopeless,
    sfxTwo,
    sfxWin,
    sfxLose,
    sfxYourTurn,
    sfxError
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
