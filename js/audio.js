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

  function playNoiseBurst(duration, freq, volume) {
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
    src.start();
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

  function sfxDeal() {
    for (let i = 0; i < 8; i++) {
      setTimeout(() => {
        playNoiseBurst(0.05, 1850 + (i % 3) * 180, 0.045);
      }, i * 52);
    }
  }

  function sfxPass() {
    playTone(290, 0.14, 'sine', 0.05, 190);
  }

  function sfxChop() {
    // Dramatic moonlight slash + resonant gong hit
    playNoiseBurst(0.28, 2200, 0.14);
    playTone(145, 0.48, 'sawtooth', 0.09, 68);
    setTimeout(() => playTone(520, 0.35, 'triangle', 0.08, 780), 40);
    setTimeout(() => playTone(1040, 0.42, 'sine', 0.05, 920), 110);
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

  // Tiếng sấm: nhiễu trắng tắt dần, lọc còn âm trầm
  function sfxThunder() {
    ensureContext();
    if (!ctx) return;
    const length = Math.floor(ctx.sampleRate * 1.1);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 2.5);
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    source.buffer = buffer;
    filter.type = 'lowpass';
    filter.frequency.value = 900;
    gain.gain.value = 0.35;
    source.connect(filter).connect(gain).connect(ctx.destination);
    source.start();
  }

  // Tiếng gió: nhiễu trắng qua bộ lọc dải, tần số dâng lên rồi hạ xuống
  function sfxWind() {
    ensureContext();
    if (!ctx) return;
    const t = ctx.currentTime;
    const length = Math.floor(ctx.sampleRate * 2.2);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    source.buffer = buffer;
    filter.type = 'bandpass';
    filter.Q.value = 2.5;
    filter.frequency.setValueAtTime(300, t);
    filter.frequency.exponentialRampToValueAtTime(1400, t + 0.9);
    filter.frequency.exponentialRampToValueAtTime(350, t + 2.2);
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.exponentialRampToValueAtTime(0.3, t + 0.7);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 2.2);
    source.connect(filter).connect(gain).connect(ctx.destination);
    source.start(t);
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
    sfxThunder,
    sfxWind,
    toggleMute,
    unlock,
    sfxSelect,
    sfxCardPlay,
    sfxDeal,
    sfxPass,
    sfxChop,
    sfxWin,
    sfxLose,
    sfxYourTurn,
    sfxError
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
