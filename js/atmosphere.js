(function (root) {
  'use strict';

  // Ambient moonlit Mekong Delta river effects:
  // - Soft glowing fireflies (đom đóm) drifting along the riverbanks & foliage
  // - Subtle silver moonlight water ripples on the dark river
  // - Occasional delicate shooting light streak when chopping cards!
  function initAtmosphere(canvasId) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return { triggerSlash() {} };
    const ctx = canvas.getContext('2d');
    let width = 0;
    let height = 0;
    let rafId = null;

    const fireflies = [];
    const ripples = [];
    const streaks = [];

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function seedEntities() {
      fireflies.length = 0;
      const count = Math.min(34, Math.max(18, Math.floor(width / 46)));
      for (let i = 0; i < count; i++) {
        const onBank = Math.random() < 0.72;
        const x = onBank
          ? (Math.random() < 0.5 ? Math.random() * width * 0.28 : width * (0.72 + Math.random() * 0.28))
          : Math.random() * width;
        fireflies.push({
          x,
          y: height * (0.36 + Math.random() * 0.58),
          vx: (Math.random() - 0.5) * 0.32,
          vy: (Math.random() - 0.5) * 0.24,
          r: 1.2 + Math.random() * 2.1,
          phase: Math.random() * Math.PI * 2,
          speed: 0.018 + Math.random() * 0.032,
          warm: Math.random() < 0.78
        });
      }

      ripples.length = 0;
      for (let i = 0; i < 16; i++) {
        ripples.push({
          x: Math.random() * width,
          y: height * (0.58 + Math.random() * 0.38),
          len: 28 + Math.random() * 74,
          speed: 0.16 + Math.random() * 0.25,
          alpha: 0.04 + Math.random() * 0.09,
          warm: Math.random() < 0.3
        });
      }
    }

    function triggerSlash(color) {
      streaks.push({
        progress: 0,
        color: color || '#d6ecff'
      });
    }

    function frame() {
      ctx.clearRect(0, 0, width, height);

      // Gentle river reflections / moonlight shimmer
      for (const rp of ripples) {
        rp.x += rp.speed;
        if (rp.x - rp.len > width) rp.x = -rp.len;
        const grad = ctx.createLinearGradient(rp.x - rp.len, rp.y, rp.x + rp.len, rp.y);
        const rgb = rp.warm ? '246, 184, 86' : '188, 224, 255';
        grad.addColorStop(0, `rgba(${rgb}, 0)`);
        grad.addColorStop(0.5, `rgba(${rgb}, ${rp.alpha})`);
        grad.addColorStop(1, `rgba(${rgb}, 0)`);
        ctx.strokeStyle = grad;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(rp.x - rp.len, rp.y);
        ctx.lineTo(rp.x + rp.len, rp.y);
        ctx.stroke();
      }

      // Drifting fireflies (đom đóm)
      for (const f of fireflies) {
        f.x += f.vx + Math.sin(f.phase * 0.7) * 0.12;
        f.y += f.vy + Math.cos(f.phase * 0.5) * 0.08;
        f.phase += f.speed;

        if (f.x < -10) f.x = width + 10;
        if (f.x > width + 10) f.x = -10;
        if (f.y < height * 0.25) f.y = height * 0.92;
        if (f.y > height + 10) f.y = height * 0.42;

        const glow = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(f.phase));
        const rgb = f.warm ? '255, 206, 110' : '170, 224, 255';
        const rad = f.r * (2.6 + glow * 2.2);
        const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, rad);
        g.addColorStop(0, `rgba(${rgb}, ${0.85 * glow})`);
        g.addColorStop(0.45, `rgba(${rgb}, ${0.28 * glow})`);
        g.addColorStop(1, `rgba(${rgb}, 0)`);

        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(f.x, f.y, rad, 0, Math.PI * 2);
        ctx.fill();
      }

      // Dramatic crescent slash streaks (inspired by the moonlit reference light arc)
      for (let i = streaks.length - 1; i >= 0; i--) {
        const s = streaks[i];
        s.progress += 0.036;
        if (s.progress >= 1) {
          streaks.splice(i, 1);
          continue;
        }
        const alpha = Math.sin(s.progress * Math.PI);
        const startX = -width * 0.05;
        const startY = height * 0.82;
        const endX = width * 1.05;
        const endY = height * 0.18;
        const curX = startX + (endX - startX) * s.progress;
        const curY = startY + (endY - startY) * s.progress;
        const tailX = startX + (endX - startX) * Math.max(0, s.progress - 0.38);
        const tailY = startY + (endY - startY) * Math.max(0, s.progress - 0.38);

        ctx.save();
        ctx.globalAlpha = alpha * 0.95;
        const lg = ctx.createLinearGradient(tailX, tailY, curX, curY);
        lg.addColorStop(0, 'rgba(255,255,255,0)');
        lg.addColorStop(0.7, s.color);
        lg.addColorStop(1, '#ffffff');
        ctx.strokeStyle = lg;
        ctx.lineWidth = 3.4;
        ctx.shadowColor = s.color;
        ctx.shadowBlur = 18;
        ctx.beginPath();
        ctx.moveTo(tailX, tailY);
        ctx.lineTo(curX, curY);
        ctx.stroke();
        ctx.restore();
      }

      rafId = requestAnimationFrame(frame);
    }

    resize();
    seedEntities();
    window.addEventListener('resize', () => {
      resize();
      seedEntities();
    });
    rafId = requestAnimationFrame(frame);

    return {
      triggerSlash,
      destroy() {
        if (rafId) cancelAnimationFrame(rafId);
      }
    };
  }

  root.TLMN.Atmosphere = { initAtmosphere };
})(typeof globalThis !== 'undefined' ? globalThis : window);
