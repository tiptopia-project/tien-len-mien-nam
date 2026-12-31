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

  // Âm thanh từ file: default / saomadoduoc = combo hình, giangho = đôi A và 3 lá A, help = sảnh từ 6 lá, sanh6 = chặt, lucbattongtam = tự bỏ lượt, set1 = 1 heo, set2 = từ 2 heo và chặt heo, khongthecanv2 = không thể cản, rank1 / rank2 / rank3new = về nhất / nhì / ba
  const CLIPS = {};
  const playing = {};
  const startedAt = {};
  ['default', 'saomadoduoc', 'giangho', 'sanh6', 'set1', 'set2', 'khongthecanv2', 'rank1', 'rank2', 'rank3new', 'kiem', 'xamcov2', 'xamco', 'help', 'sanha', 'sanhaxuathien', 'lucbattongtam'].forEach((name) => {
    if (typeof fetch !== 'function') return;
    // Tải sẵn để tiếng phát đúng lúc; chỉ giải mã khi phát lần đầu
    const data = fetch(`assets/sounds/${name}.mp3`).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(r.status)));
    data.catch(() => {});
    CLIPS[name] = { data, buffer: null };
  });

  // Xám cô, đôi A, combo từ 6 lá lấn át mọi tiếng của cùng nước đánh, trừ "không thể cản"
  const KEEP_WITH_LEAD = ['xamco', 'khongthecanv2', 'xamcov2', 'rank3new', 'lucbattongtam'];
  let leadAt = 0;
  let leadClip = '';
  let leadKeepsRank = false;
  let leadPartner = '';
  let leadOnly = false; // true: tắt cả những tiếng thường được giữ lại
  // Tiếng tự bỏ lượt phát ngay sau nước đánh nên không âm nào được lấn át
  // Cầm cái đánh sảnh A / 3 lá A: set2 vang trước, các tiếng khác xếp hàng chờ
  const INTRO_MS = 3700; // dài bằng set2.mp3, muốn tiếng sau vào sớm hơn thì giảm số này
  let introUntil = 0;
  const inIntro = (name) => name === 'set2' && Date.now() < introUntil;
  const isKept = (name) =>
    inIntro(name) ||
    name === 'lucbattongtam' ||
    name === leadClip ||
    name === leadPartner ||
    (!leadOnly && (KEEP_WITH_LEAD.includes(name) || (leadKeepsRank && name.startsWith('rank'))));
  const cutByLead = (name, at) => !isKept(name) && Math.abs(at - leadAt) < 700;

  // partner: tiếng được phát cùng lúc, không bị tiếng chính lấn át
  function playLead(name, keepsRank, partner, only) {
    leadAt = Date.now();
    leadClip = name;
    leadKeepsRank = keepsRank;
    leadPartner = partner || '';
    leadOnly = Boolean(only);
    Object.keys(playing).forEach((key) => {
      if (!isKept(key)) playing[key].stop();
    });
    playClip(name);
  }

  function playClip(name) {
    const clip = CLIPS[name];
    if (muted || !clip) return;
    const ac = ensureContext();
    if (!ac) return;
    if (name === 'khongthecanv2') {
      Object.keys(playing).forEach((key) => {
        if (!key.startsWith('rank') && !inIntro(key)) playing[key].stop();
      });
    }
    // Cùng một nước đánh có thể gọi 2 lần (chặt + hiệu ứng lá bài): chỉ phát 1 lần
    const now = Date.now();
    if (now - (startedAt[name] || 0) < 600) return;
    startedAt[name] = now;
    if (cutByLead(name, now)) return;
    if (!clip.buffer) {
      clip.buffer = clip.data.then((d) => new Promise((ok, fail) => ac.decodeAudioData(d, ok, fail)));
    }
    clip.buffer
      .then((buffer) => {
        if (cutByLead(name, now)) return;
        // rank1 chỉ bị tắt khi rank2 phát; rank2 thì không âm nào tắt được
        if (name === 'rank2' && playing.rank1) playing.rank1.stop();
        else if (!name.startsWith('rank') && playing[name]) playing[name].stop();
        const source = ac.createBufferSource();
        source.buffer = buffer;
        source.connect(ac.destination);
        // Đang chờ set2 thì hẹn giờ phát; stop() trước giờ hẹn vẫn hủy được
        const wait = name === 'set2' || name === 'lucbattongtam' ? 0 : Math.max(0, introUntil - Date.now());
        source.start(ac.currentTime + wait / 1000);
        playing[name] = source;
      })
      .catch(() => {});
  }

  function sfxAceIntro() {
    playClip('set2');
    introUntil = Date.now() + INTRO_MS;
  }

  // Có nước mới lên bàn thì tiếng của nước đó không phải chờ nữa
  function endIntro() {
    introUntil = 0;
  }

  // Combo hình không có heo: sảnh tới A, còn lại (đôi / 3 lá A đã có tiếng riêng)
  function sfxPicture(cards, comboType) {
    const hasAce = cards.some((c) => c.rank === 11);
    if (comboType === 'straight' && hasAce) playClip('saomadoduoc');
    else if (!hasAce || comboType === 'straight') playClip('default');
  }

  function sfxTwo(count) {
    playClip(count > 1 ? 'set2' : 'set1');
  }

  // Đánh lẻ quân A
  function sfxAce() {
    playClip('kiem');
  }

  // Đánh 3 lá giống nhau: 3 lá A dùng set2, 3 lá 2 dùng xamco, các xám cô còn lại dùng xamcov2
  function sfxTriple(rank) {
    // A = 11, 2 = 12
    // 3 lá A vẫn để nghe được tiếng về hạng nếu đó là những lá cuối
    playLead(rank === 12 ? 'xamco' : rank === 11 ? 'set2' : 'xamcov2', rank === 11);
  }

  function sfxPairAce() {
    playLead('giangho', true);
  }

  // Sảnh từ 6 lá trở lên (bộ bài của admin)
  function sfxLongCombo() {
    playLead('help', true);
  }

  // "Lực bất tòng tâm": chỉ máy của người bị bỏ lượt phát
  function sfxHopeless() {
    playClip('lucbattongtam');
  }

  function sfxRank(rank) {
    playClip(rank === 3 ? 'rank3new' : `rank${rank}`);
  }

  function sfxSelect() {
    playTone(540, 0.055, 'triangle', 0.04, 660);
  }

  function sfxCardPlay(count) {
    const n = Math.min(Math.max(count || 1, 1), 6);
    for (let i = 0; i < n; i++) {
      setTimeout(() => {
        playNoiseBurst(0.075, 1600 + i * 160, 0.6);
        playTone(180 + i * 28, 0.07, 'sine', 0.3, 95);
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

  // Sét đánh vỡ bài khi bị quân 2 bắt
  function sfxStrike() {
    playClip('set1');
  }

  // Tia sáng chém đứt bài khi bị chặt
  function sfxSlash() {
    playClip('kiem');
  }

  // Sảnh A đè sảnh
  function sfxSanhA() {
    playClip('sanha');
  }

  // Sảnh A tụ lại sau khi bài cũ vỡ
  function sfxSanhAArrive() {
    playClip('sanhaxuathien');
  }

  function sfxChop() {
    playClip('sanh6');
    playClip('set2');
  }

  // 3 đôi thông / tứ quý / 4 đôi thông: tắt mọi tiếng khác. Chặt thì phát set2 + sanh6, còn lại chỉ set2
  function sfxBomb(isChop) {
    if (!isChop) return playLead('set2', false, '', true);
    playLead('sanh6', false, 'set2', true);
    playClip('set2');
  }

  function sfxUnstoppable() {
    playClip('khongthecanv2');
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
    sfxBomb,
    sfxUnstoppable,
    sfxPicture,
    sfxRank,
    sfxAce,
    sfxTriple,
    sfxPairAce,
    sfxLongCombo,
    sfxHopeless,
    sfxTwo,
    sfxAceIntro,
    endIntro,
    sfxStrike,
    sfxSlash,
    sfxSanhA,
    sfxSanhAArrive,
    sfxWin,
    sfxLose,
    sfxYourTurn,
    sfxError
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
