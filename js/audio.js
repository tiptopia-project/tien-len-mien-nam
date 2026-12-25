(function (root) {
  'use strict';

  const STORAGE_MUTE = 'tlmn_audio_muted_v1';
  const STORAGE_AMBIENT = 'tlmn_ambient_enabled_v1';

  let ctx = null;
  let muted = false;
  let ambientEnabled = false;
  let ambientNodes = null;

  try {
    muted = localStorage.getItem(STORAGE_MUTE) === '1';
    ambientEnabled = localStorage.getItem(STORAGE_AMBIENT) === '1';
  } catch (_) {}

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

  function startAmbient() {
    if (muted || ambientNodes) return;
    const ac = ensureContext();
    if (!ac) return;
    // Soft night river gentle water noise (lowpass pink-ish hum)
    const length = ac.sampleRate * 3;
    const buffer = ac.createBuffer(1, length, ac.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 2.2;
    }
    const noise = ac.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;

    const filter = ac.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 340;

    const lfo = ac.createOscillator();
    const lfoGain = ac.createGain();
    lfo.frequency.value = 0.16;
    lfoGain.gain.value = 110;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);

    const masterGain = ac.createGain();
    masterGain.gain.value = 0.055;

    noise.connect(filter);
    filter.connect(masterGain);
    masterGain.connect(ac.destination);

    noise.start();
    lfo.start();
    ambientNodes = { noise, lfo, masterGain };
  }

  function stopAmbient() {
    if (!ambientNodes) return;
    try {
      ambientNodes.noise.stop();
      ambientNodes.lfo.stop();
      ambientNodes.masterGain.disconnect();
    } catch (_) {}
    ambientNodes = null;
  }

  function setMuted(val) {
    muted = Boolean(val);
    try {
      localStorage.setItem(STORAGE_MUTE, muted ? '1' : '0');
    } catch (_) {}
    if (muted) stopAmbient();
    else if (ambientEnabled) startAmbient();
    return muted;
  }

  function toggleMute() {
    return setMuted(!muted);
  }

  function toggleAmbient() {
    ambientEnabled = !ambientEnabled;
    try {
      localStorage.setItem(STORAGE_AMBIENT, ambientEnabled ? '1' : '0');
    } catch (_) {}
    if (ambientEnabled && !muted) startAmbient();
    else stopAmbient();
    return ambientEnabled;
  }

  function unlock() {
    ensureContext();
    if (ambientEnabled && !muted) startAmbient();
  }

  root.TLMN.Audio = {
    isMuted: () => muted,
    isAmbientEnabled: () => ambientEnabled,
    setMuted,
    toggleMute,
    toggleAmbient,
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
