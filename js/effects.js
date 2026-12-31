// Hiệu ứng khi đánh bài, chỉ dành cho bộ bài do admin phát hành
(function (root) {
  'use strict';

  // Tia sét gồm quầng màu bên dưới và lõi trắng bên trên
  const boltLines = (points, color) =>
    ['halo', 'core'].map((part) => `<polyline class="${part}" points="${points}" style="--bolt:${color}" />`).join('');

  // Màu sét theo chất của quân 2: [viền tia, nền chớp]
  const BOLT_COLORS = {
    spades: ['#4d8dff', '190, 220, 255'],
    clubs: ['#a63dff', '190, 110, 255'],
    diamonds: ['#ffc400', '255, 215, 70'],
    hearts: ['#ff2a2a', '255, 75, 75']
  };

  // Đường răng cưa ôm sát viền lá bài (khung 100 x 144)
  function jaggedPath() {
    const corners = [[3, 3], [97, 3], [97, 141], [3, 141], [3, 3]];
    const points = [];
    for (let k = 0; k < 4; k++) {
      const [x1, y1] = corners[k];
      const [x2, y2] = corners[k + 1];
      const steps = k % 2 ? 14 : 10;
      for (let n = 0; n < steps; n++) {
        const jitter = () => Math.random() * 4 - 2;
        points.push(`${x1 + ((x2 - x1) * n) / steps + jitter()},${y1 + ((y2 - y1) * n) / steps + jitter()}`);
      }
    }
    return `M${points.join('L')}Z`;
  }

  function electrify(el, color) {
    if (!el.isConnected) return;
    el.insertAdjacentHTML(
      'beforeend',
      `<svg class="fx-electric" style="--bolt:${color}" viewBox="0 0 100 144" preserveAspectRatio="none" aria-hidden="true">
        <path class="run" pathLength="100" /><path class="core" pathLength="100" />
      </svg>`
    );
    const svg = el.lastElementChild;
    const paths = svg.querySelectorAll('path');
    const crackle = () => {
      const d = jaggedPath();
      paths.forEach((p) => p.setAttribute('d', d));
    };
    crackle();
    // Đổi hình răng cưa liên tục cho giống điện giật, dừng khi lá bài rời bàn
    const timer = setInterval(() => (svg.isConnected ? crackle() : clearInterval(timer)), isTouch() ? 150 : 90);
  }

  // Một ánh kim loại lướt qua cả nhóm, chỉ hiện trên mặt các lá bài
  function sweepGroup(cards) {
    if (!cards.every((el) => el.isConnected)) return;
    const start = Math.min(...cards.map((el) => el.offsetLeft));
    const end = Math.max(...cards.map((el) => el.offsetLeft + el.offsetWidth));
    cards.forEach((el) => {
      const sweep = document.createElement('span');
      sweep.className = 'fx-sweep';
      sweep.style.setProperty('--from', `${start - el.offsetLeft - 80}px`);
      sweep.style.setProperty('--to', `${end - el.offsetLeft + 20}px`);
      el.appendChild(sweep);
      setTimeout(() => sweep.remove(), 1300);
    });
  }

  // Bộ bài tích điện: quầng sáng và tia lửa điện nhỏ dày dần, lóe một nhịp rồi tắt.
  // Tia nằm gọn trong từng lá, bám sát mép để không che mặt bài.
  const ZAP_MS = 1300;

  // Một tia ngắn gãy khúc chạy dọc theo một cạnh lá bài (khung 100 x 144)
  function edgeArc() {
    const side = Math.floor(Math.random() * 4);
    const vertical = side % 2 === 1;
    const length = vertical ? 144 : 100;
    const start = Math.random() * length * 0.65;
    const span = length * (0.18 + Math.random() * 0.17);
    const points = Array.from({ length: 6 }, (_, i) => {
      const along = start + (span * i) / 5;
      const inward = 2 + Math.random() * 11;
      if (side === 0) return `${along},${inward}`;
      if (side === 1) return `${100 - inward},${along}`;
      if (side === 2) return `${along},${144 - inward}`;
      return `${inward},${along}`;
    });
    return `M${points.join('L')}`;
  }

  const arcMarkup = (count) =>
    Array.from({ length: count }, () => {
      const d = edgeArc();
      return `<path d="${d}" /><path class="core" d="${d}" />`;
    }).join('');

  // Bài hàng chặt trên tay: tích điện liên tục theo nhịp, tia dày dần rồi xả và nạp lại
  const CHARGE_MS = 1600; // khớp với nhịp chargePulse trong cards.css

  function setCharged(el, on) {
    const old = el.querySelector('.fx-charge');
    if (!on) {
      if (old) old.remove();
      return;
    }
    if (old) return; // đang tích điện rồi, không vẽ lại từ đầu
    el.insertAdjacentHTML('beforeend', '<svg class="fx-charge" viewBox="0 0 100 144" preserveAspectRatio="none" aria-hidden="true"></svg>');
    const svg = el.lastElementChild;
    svg.innerHTML = arcMarkup(2);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const began = performance.now();
    // Dừng khi lá bài rời tay hoặc hết thuộc hàng chặt
    const timer = setInterval(() => {
      if (!svg.isConnected) return clearInterval(timer);
      const phase = ((performance.now() - began) % CHARGE_MS) / CHARGE_MS;
      svg.innerHTML = arcMarkup(1 + Math.floor(phase * 3));
    }, 110);
  }

  // 3 lá A, sảnh A trên bàn: tích điện giống hàng chặt, khác màu
  function chargeAces(cards, color) {
    cards.forEach((el) => {
      if (!el.isConnected) return;
      el.classList.add('is-ace-charged');
      el.style.setProperty('--charge', color);
      setCharged(el, true);
    });
  }

  // Sảnh A theo chất của quân A. Bộ khác trả về null
  function aceColor(cards, comboType) {
    const ace = cards.find((c) => c.rank === 11);
    if (!ace) return null;
    if (comboType === 'straight') return BOLT_COLORS[ace.suitKey][0];
    return null;
  }

  function zap(cards) {
    cards.forEach((el) => {
      if (!el.isConnected) return;
      el.insertAdjacentHTML(
        'beforeend',
        `<svg class="fx-charge" viewBox="0 0 100 144" preserveAspectRatio="none" aria-hidden="true"></svg>`
      );
      const svg = el.lastElementChild;
      const began = performance.now();
      const crackle = () => {
        // Càng về sau càng nhiều tia: từ 1 lên 5
        const count = 1 + Math.floor(Math.min(1, (performance.now() - began) / (ZAP_MS * 0.7)) * 4);
        svg.innerHTML = arcMarkup(count);
      };
      crackle();
      const timer = setInterval(crackle, isTouch() ? 130 : 80);

      // Quầng sáng nạp dần, đỉnh điểm lóe lên rồi tắt
      const glow = (inner, outer, alpha) => `inset 0 0 ${inner}px rgba(120, 180, 255, ${alpha}), 0 0 ${outer}px rgba(77, 141, 255, ${alpha})`;
      if (isTouch()) {
        // Quầng sáng vẽ một lần rồi chỉ đổi opacity
        const halo = document.createElement('span');
        halo.className = 'fx-halo';
        el.appendChild(halo);
        halo.animate([{ opacity: 0 }, { opacity: 0.6, offset: 0.3 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], { duration: ZAP_MS, fill: 'forwards' });
        setTimeout(() => halo.remove(), ZAP_MS);
      } else el.animate(
        [
          { boxShadow: glow(0, 0, 0), filter: 'brightness(1)' },
          { boxShadow: glow(8, 6, 0.6), filter: 'brightness(1.1)', offset: 0.3 },
          { boxShadow: glow(5, 4, 0.45), filter: 'brightness(1.02)', offset: 0.4 },
          { boxShadow: glow(18, 16, 0.9), filter: 'brightness(1.25)', offset: 0.7 },
          { boxShadow: glow(30, 28, 1), filter: 'brightness(1.8)', offset: 0.8 },
          { boxShadow: glow(0, 0, 0), filter: 'brightness(1)' }
        ],
        { duration: ZAP_MS, easing: 'ease-in' }
      );
      svg.animate([{ opacity: 1 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], { duration: ZAP_MS, fill: 'forwards' });
      setTimeout(() => {
        clearInterval(timer);
        svg.remove();
      }, ZAP_MS);
    });
  }

  // twos: các quân 2 vừa đánh, mỗi quân cho tia sét màu riêng
  // edges: vừa bắt bài, chỉ đánh 2 tia ở hai rìa màn hình
  function thunder(twos, soundCount, edges) {
    const ordered = twos.slice().sort((a, b) => b.suit - a.suit);
    const layer = document.createElement('div');
    layer.className = 'fx-thunder';
    layer.style.setProperty('--flash', BOLT_COLORS[ordered[0].suitKey][1]);
    const count = edges ? 2 : Math.max(2, ordered.length);
    let bolts = '';
    for (let i = 0; i < count; i++) {
      const color = BOLT_COLORS[ordered[i % ordered.length].suitKey][0];
      const x = edges ? (i ? 72 : 28) : (100 * (i + 0.5)) / count;
      let points = `${x},0`;
      for (let y = 12; y <= 72; y += 12) points += ` ${x + (Math.random() * 16 - 8)},${y}`;
      bolts += boltLines(points, color);
    }
    layer.innerHTML = `<svg viewBox="0 0 100 100" preserveAspectRatio="none">${bolts}</svg>`;
    document.body.appendChild(layer);
    setTimeout(() => layer.remove(), 900);
    if (soundCount) root.TLMN.Audio.sfxTwo(soundCount);
  }

  // Sét từ trên cao đánh thẳng vào từng lá đang nằm trên bàn
  function strike(targets) {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const bolts = targets
      .map((el) => {
        const r = el.getBoundingClientRect();
        const endX = r.left + r.width / 2;
        const endY = r.top + r.height / 2;
        const startX = endX + Math.random() * 160 - 80;
        let points = `${startX},0`;
        for (let i = 1; i < 8; i++) {
          points += ` ${startX + ((endX - startX) * i) / 8 + Math.random() * 36 - 18},${(endY * i) / 8}`;
        }
        return boltLines(`${points} ${endX},${endY}`, '#4d8dff');
      })
      .join('');
    const layer = document.createElement('div');
    layer.className = 'fx-thunder';
    layer.style.setProperty('--flash', '190, 220, 255');
    layer.innerHTML = `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">${bolts}</svg>`;
    document.body.appendChild(layer);
    setTimeout(() => layer.remove(), 600);
  }

  // Các mảnh vỡ (tính theo % lá bài), đều chụm tại một điểm giữa lá
  const SHARDS = [
    '0 0, 45% 0, 52% 46%',
    '45% 0, 100% 0, 52% 46%',
    '100% 0, 100% 38%, 52% 46%',
    '100% 38%, 100% 100%, 52% 46%',
    '100% 100%, 55% 100%, 52% 46%',
    '55% 100%, 0 100%, 52% 46%',
    '0 100%, 0 56%, 52% 46%',
    '0 56%, 0 0, 52% 46%'
  ];

  // Thay mỗi lá bằng các mảnh sao chép rồi cho văng ra và rơi xuống
  function shatter(cards) {
    const layer = document.createElement('div');
    layer.className = 'fx-shatter';
    cards.forEach((el) => {
      if (!el.isConnected) return;
      const r = el.getBoundingClientRect();
      const width = el.offsetWidth;
      const height = el.offsetHeight;
      SHARDS.forEach((shape) => {
        const piece = el.cloneNode(true);
        piece.querySelectorAll('.fx-electric, .fx-charge, .fx-sweep').forEach((fx) => fx.remove());
        piece.style.cssText += `;position:absolute;margin:0;animation:none;transition:none;box-shadow:none;width:${width}px;height:${height}px;left:${r.left + (r.width - width) / 2}px;top:${r.top + (r.height - height) / 2}px;clip-path:polygon(${shape})`;
        layer.appendChild(piece);
        // Hướng văng: từ tâm vỡ ra phía ngoài của mảnh
        const points = shape.split(', ').map((p) => p.split(' ').map(parseFloat));
        const dx = (points[0][0] + points[1][0]) / 2 - 52;
        const dy = (points[0][1] + points[1][1]) / 2 - 46;
        const power = 1.2 + Math.random() * 1.6;
        const tilt = el.style.getPropertyValue('--tilt') || '0deg';
        const spin = Math.random() * 240 - 120;
        piece.animate(
          [
            { transform: `translate(0px, 0px) rotate(${tilt})`, opacity: 1, filter: 'brightness(2.2)' },
            { transform: `translate(${dx * power}px, ${dy * power}px) rotate(${spin / 3}deg)`, opacity: 1, filter: 'brightness(1)', offset: 0.35 },
            { transform: `translate(${dx * power * 1.7}px, ${dy * power * 1.7 + 110}px) rotate(${spin}deg)`, opacity: 0 }
          ],
          { duration: 700, easing: 'cubic-bezier(0.25, 0.6, 0.6, 1)', fill: 'forwards' }
        );
      });
      el.style.visibility = 'hidden';
    });
    document.body.appendChild(layer);
    setTimeout(() => layer.remove(), 750);
  }

  // Bản sao một mảnh của lá bài, đặt đúng chỗ lá gốc trên màn hình
  function clonePiece(el, shape) {
    const r = el.getBoundingClientRect();
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    const piece = el.cloneNode(true);
    piece.querySelectorAll('.fx-electric, .fx-charge, .fx-sweep').forEach((fx) => fx.remove());
    piece.style.cssText += `;position:absolute;margin:0;animation:none;transition:none;box-shadow:none;width:${width}px;height:${height}px;left:${r.left + (r.width - width) / 2}px;top:${r.top + (r.height - height) / 2}px;clip-path:polygon(${shape})`;
    return piece;
  }

  // Một tia sáng chém ngang cả bộ, mỗi lá đứt làm hai nửa theo đúng đường chém
  function slash(cards) {
    const targets = cards.filter((el) => el.isConnected);
    if (!targets.length) return () => {};
    const rects = targets.map((el) => el.getBoundingClientRect());
    const left = Math.min(...rects.map((r) => r.left));
    const right = Math.max(...rects.map((r) => r.right));
    const midY = rects.reduce((sum, r) => sum + r.top + r.height / 2, 0) / rects.length;
    const slope = -(targets[0].offsetHeight * 0.4) / (right - left);
    const lineY = (x) => midY + slope * (x - (left + right) / 2);
    root.TLMN.Audio.sfxSlash();

    const w = window.innerWidth;
    const h = window.innerHeight;
    const layer = document.createElement('div');
    layer.className = 'fx-shatter';
    layer.innerHTML = `<svg class="fx-slash" viewBox="0 0 ${w} ${h}">
      <line x1="${left - 90}" y1="${lineY(left - 90)}" x2="${right + 90}" y2="${lineY(right + 90)}" pathLength="100" />
    </svg>`;
    document.body.appendChild(layer);

    const timer = setTimeout(() => {
      targets.forEach((el, i) => {
        if (!el.isConnected) return;
        const r = rects[i];
        const width = el.offsetWidth;
        const height = el.offsetHeight;
        const tilt = el.style.getPropertyValue('--tilt') || '0deg';
        const angle = (parseFloat(tilt) * Math.PI) / 180;
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        // Đổi đường chém sang toạ độ riêng của lá (lá đang nghiêng)
        const local = (x) => {
          const dx = x - cx;
          const dy = lineY(x) - cy;
          return [
            width / 2 + dx * Math.cos(angle) + dy * Math.sin(angle),
            height / 2 - dx * Math.sin(angle) + dy * Math.cos(angle)
          ];
        };
        const [ax, ay] = local(cx - width);
        const [bx, by] = local(cx + width);
        const at = (x) => ay + ((by - ay) * (x - ax)) / (bx - ax);
        const cutLeft = `0px ${at(0)}px`;
        const cutRight = `${width}px ${at(width)}px`;
        [
          [`0px 0px, ${width}px 0px, ${cutRight}, ${cutLeft}`, -1],
          [`${cutLeft}, ${cutRight}, ${width}px ${height}px, 0px ${height}px`, 1]
        ].forEach(([shape, side]) => {
          const piece = clonePiece(el, shape);
          layer.appendChild(piece);
          // Hai nửa trượt tách nhau theo đường chém rồi mới rơi
          piece.animate(
            [
              { transform: `translate(0px, 0px) rotate(${tilt})`, opacity: 1, filter: 'brightness(2.4)' },
              { transform: `translate(${side * 16}px, ${side * 14}px) rotate(${tilt})`, opacity: 1, filter: 'brightness(1)', offset: 0.35 },
              { transform: `translate(${side * 60}px, ${side * 45 + 90}px) rotate(${parseFloat(tilt) + side * 28}deg)`, opacity: 0 }
            ],
            { duration: 850, easing: 'ease-in', fill: 'forwards' }
          );
        });
        el.style.visibility = 'hidden';
      });
    }, 220);
    setTimeout(() => layer.remove(), 1150);
    return () => {
      clearTimeout(timer);
      layer.remove();
    };
  }

  // Sảnh A: nứt ở CRACK_AT ms, rung thêm HOLD ms rồi mới nổ tung
  const CRACK_AT = 750;
  const HOLD = 350;
  const FALL = 1.7; // giây bay sau khi nổ
  // Điện thoại: bỏ lọc sáng từng mảnh và giảm vụn giấy cho đỡ giật
  const isTouch = () => window.matchMedia('(pointer: coarse)').matches;

  // Mảnh rung tại chỗ, rồi văng theo hướng angle, bị hất lên, lật nhiều chiều và rơi theo trọng lực
  function explode(el, angle, speed) {
    const total = HOLD + FALL * 1000;
    const lite = isTouch();
    const vx = Math.cos(angle) * speed;
    const vy = Math.sin(angle) * speed - 260;
    const [ax, ay, az] = [Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5];
    const spin = (Math.random() < 0.5 ? -1 : 1) * (200 + Math.random() * 520);
    const frame = (x, y, deg, offset, opacity, light) => ({
      offset,
      opacity,
      ...(lite ? {} : { filter: `brightness(${light})` }),
      transform: `perspective(700px) translate(${x}px, ${y}px) rotate3d(${ax}, ${ay}, ${az}, ${deg}deg)`
    });
    const jx = Math.cos(angle);
    const jy = Math.sin(angle);
    const frames = [0, 1, 2, 3, 4].map((i) => {
      const push = 2 + i * 1.5 + (i % 2 ? 2 : 0);
      return frame(jx * push, jy * push, 0, (i * HOLD) / 5 / total, 1, i % 2 ? 1.1 : 2.2);
    });
    for (let i = 0; i <= 10; i++) {
      const t = (FALL * i) / 10;
      const x = jx * 8 + vx * t * (1 - 0.2 * (t / FALL));
      const y = jy * 8 + vy * t + 550 * t * t;
      frames.push(frame(x, y, (spin * t) / FALL, (HOLD + t * 1000) / total, i < 7 ? 1 : (10 - i) / 3, i === 0 ? 2.8 : 1));
    }
    el.animate(frames, { duration: total, fill: 'forwards' });
  }

  // Sét đánh từ nhiều phía vào giữa bộ, rồi cả bộ vỡ theo đúng các đường sét
  function storm(cards) {
    const targets = cards.filter((el) => el.isConnected);
    if (!targets.length) return () => {};
    const rects = targets.map((el) => el.getBoundingClientRect());
    const left = Math.min(...rects.map((r) => r.left));
    const right = Math.max(...rects.map((r) => r.right));
    const top = Math.min(...rects.map((r) => r.top));
    const bottom = Math.max(...rects.map((r) => r.bottom));
    const cx = (left + right) / 2;
    const cy = (top + bottom) / 2;
    const rx = (right - left) / 2;
    const ry = (bottom - top) / 2;
    const COUNT = 10;
    const STEP = (Math.PI * 2) / COUNT;
    // Điểm cách tâm d lần bán kính bộ bài theo hướng a (hình elip để bộ dài vẫn vỡ đều)
    const at = (a, d) => [cx + Math.cos(a) * rx * d, cy + Math.sin(a) * ry * d];
    const bolts = Array.from({ length: COUNT }, (_, i) => {
      const angle = i * STEP + 0.3 + Math.random() * 0.24 - 0.12;
      const points = [0, 0.25, 0.5, 0.75, 1, 1.4, 2.2, 4].map((d, k) => {
        const [x, y] = at(angle, d);
        const jitter = k ? (k % 2 ? 1 : -1) * (5 + Math.random() * 11) : 0;
        return [x - Math.sin(angle) * jitter, y + Math.cos(angle) * jitter];
      });
      return { angle, points };
    });
    root.TLMN.Audio.sfxSanhA();

    const w = window.innerWidth;
    const h = window.innerHeight;
    const layer = document.createElement('div');
    layer.className = 'fx-shatter';
    // Đường sét vẽ từ ngoài vào tâm, lần lượt từng tia (xen kẽ các phía)
    layer.innerHTML = `<svg class="fx-storm" viewBox="0 0 ${w} ${h}">${bolts
      .map(({ points }, i) => {
        // Tia cuối xong ở 0,59s, sớm hơn CRACK_AT để không bị khựng dở dang
        const delay = ((i * 3) % COUNT) * 0.05;
        const line = points.slice().reverse().map((p) => p.join(',')).join(' ');
        // Quầng sáng vẽ bằng nét chồng lên nhau, không dùng drop-shadow (rất nặng trên điện thoại)
        return ['halo', 'glow', 'core']
          .map((part) => `<polyline class="${part}" points="${line}" pathLength="100" style="animation-delay:${delay}s, ${delay}s" />`)
          .join('');
      })
      .join('')}</svg>`;
    document.body.appendChild(layer);

    const split = setTimeout(() => {
      // Vết nứt ngang nối hai tia sét kề nhau, để mỗi mảng vỡ thành 3 mảnh
      const cross = (a, b, k) => [
        (a.points[k][0] + b.points[k][0]) / 2 + Math.random() * 18 - 9,
        (a.points[k][1] + b.points[k][1]) / 2 + Math.random() * 18 - 9
      ];
      const cracks = bolts.map((bolt, i) => {
        const next = bolts[(i + 1) % COUNT];
        return { near: cross(bolt, next, 2), far: cross(bolt, next, 4) };
      });
      bolts.forEach((bolt, i) => {
        const a = bolt.points;
        const b = bolts[(i + 1) % COUNT].points;
        const mid = bolt.angle + ((bolts[(i + 1) % COUNT].angle - bolt.angle + Math.PI * 2) % (Math.PI * 2)) / 2;
        const { near, far } = cracks[i];
        const back = (points, from, to) => points.slice(from, to).reverse();
        [
          [...a.slice(0, 3), near, ...back(b, 0, 3)],
          [...a.slice(2, 5), far, ...back(b, 2, 5), near],
          [...a.slice(4), at(mid, 6), ...back(b, 4), far]
        ].forEach((outline) => {
          const xs = outline.map((p) => p[0]);
          const ys = outline.map((p) => p[1]);
          const box = { l: Math.max(left, Math.min(...xs)), r: Math.min(right, Math.max(...xs)), t: Math.max(top, Math.min(...ys)), b: Math.min(bottom, Math.max(...ys)) };
          if (box.l >= box.r || box.t >= box.b) return; // mảnh nằm ngoài bộ bài
          const piece = document.createElement('div');
          piece.className = 'fx-storm-piece';
          // Mảnh chỉ to bằng vùng của nó (không phủ cả màn hình) để đỡ tốn bộ nhớ đồ họa
          piece.style.cssText = `left:${box.l}px;top:${box.t}px;width:${box.r - box.l}px;height:${box.b - box.t}px`;
          piece.style.clipPath = `polygon(${outline.map((p) => `${p[0] - box.l}px ${p[1] - box.t}px`).join(', ')})`;
          targets.forEach((el, n) => {
            const r = rects[n];
            if (r.right > box.l && r.left < box.r && r.bottom > box.t && r.top < box.b) {
              const copy = clonePiece(el, '0 0, 100% 0, 100% 100%, 0 100%');
              copy.style.left = `${parseFloat(copy.style.left) - box.l}px`;
              copy.style.top = `${parseFloat(copy.style.top) - box.t}px`;
              piece.appendChild(copy);
            }
          });
          const x = (box.l + box.r) / 2;
          const y = (box.t + box.b) / 2;
          layer.insertBefore(piece, layer.firstChild);
          explode(piece, Math.atan2(y - cy, x - cx), 180 + Math.random() * 320);
        });
      });

      // Vụn giấy bắn ra theo cú nổ
      for (let i = 0, n = isTouch() ? 24 : 60; i < n; i++) {
        const chip = document.createElement('i');
        chip.className = 'fx-chip';
        const x = left + Math.random() * (right - left);
        const y = top + Math.random() * (bottom - top);
        chip.style.cssText = `left:${x}px;top:${y}px;width:${4 + Math.random() * 9}px;height:${3 + Math.random() * 8}px`;
        layer.appendChild(chip);
        explode(chip, Math.atan2(y - cy, x - cx) + Math.random() - 0.5, 260 + Math.random() * 480);
      }
      targets.forEach((el) => (el.style.visibility = 'hidden'));
    }, CRACK_AT);

    const burst = setTimeout(() => {
      const flash = document.createElement('div');
      flash.className = 'fx-burst';
      const ring = document.createElement('span');
      ring.className = 'fx-ring';
      ring.style.left = `${cx}px`;
      ring.style.top = `${cy}px`;
      layer.append(flash, ring);
      // Rung cả bàn theo cú nổ
      const view = document.getElementById('viewTable');
      if (view) {
        view.animate(
          ['0 0', '-9px 5px', '8px -6px', '-6px -3px', '5px 4px', '-2px 1px', '0 0'].map((translate) => ({ translate })),
          { duration: 420 }
        );
      }
    }, CRACK_AT + HOLD);
    const done = setTimeout(() => layer.remove(), CRACK_AT + HOLD + FALL * 1000 + 50);
    return () => {
      clearTimeout(split);
      clearTimeout(burst);
      clearTimeout(done);
      layer.remove();
    };
  }

  // Cảnh bắt bài: sét đánh, rồi bài trên bàn vỡ nát. Trả về hàm hủy khi có nước mới chen vào
  function smash(cards) {
    strike(cards);
    root.TLMN.Audio.sfxStrike();
    const timer = setTimeout(() => shatter(cards), 300);
    return () => clearTimeout(timer);
  }

  // Quân 2 giáng từ trên cao xuống như sét đánh: vệt sét đi trước, lá rơi theo rồi dội xuống bàn
  // withStrike = false: chỉ lá rơi xuống, không có sét giáng theo
  function dropIn(cards, withStrike = true, stagger = 90) {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    cards.forEach((el) => (el.style.animation = 'none')); // bỏ kiểu bay vào từ phía người đánh
    if (withStrike) strike(cards);
    // Bộ nhiều lá cũng dùng bản nhẹ như điện thoại
    const lite = isTouch() || cards.length > 3;
    // Điện thoại: chỉ chuyển động transform, không đổi độ sáng (phải vẽ lại lá bài mỗi khung hình)
    const light = (v) => (lite ? {} : { filter: `brightness(${v})` });
    cards.forEach((el, i) => {
      const tilt = el.style.getPropertyValue('--tilt') || '0deg';
      const height = el.getBoundingClientRect().bottom + 20;
      el.animate(
        [
          { transform: `translateY(${-height}px) scale(${lite ? '1, 1.12' : '0.9, 1.5'}) rotate(0deg)`, ...light(2.8), zIndex: 30, easing: 'cubic-bezier(0.5, 0, 0.9, 0.6)' },
          { transform: `translateY(0) scale(${lite ? '1.1, 0.9' : '1.18, 0.82'}) rotate(${tilt})`, ...light(2.4), zIndex: 30, offset: 0.55, easing: 'ease-out' },
          { transform: `translateY(${lite ? -9 : -16}px) scale(0.98, 1.03) rotate(${tilt})`, ...light(1.4), offset: 0.76, easing: 'ease-in' },
          { transform: `translateY(0) scale(1, 1) rotate(${tilt})`, ...light(1) }
        ],
        { duration: lite ? 520 : 420, delay: i * stagger, fill: 'backwards' }
      );
    });
  }

  const GATHER_MS = 1000;

  // Sảnh A / 3 lá A đè: các lá bay từ nhiều phía về hội tụ, nằm yên rồi mới tích điện như hàng chặt
  // suitKey: chất của quân A (3 lá A truyền 'hearts')
  function slamGroup(cards, suitKey = 'hearts') {
    // Chờ bài tụ xong mới tích điện để lúc bay không bị giật
    gather(cards);
    setTimeout(() => chargeAces(cards, BOLT_COLORS[suitKey][0]), GATHER_MS);
  }

  // Sảnh A xuất hiện: mỗi lá bay vào từ một hướng rồi tụ lại đúng chỗ
  function gather(cards) {
    cards.forEach((el) => (el.style.animation = 'none'));
    const far = Math.max(window.innerWidth, window.innerHeight) * 0.7;
    const lite = isTouch() || cards.length > 3;
    const light = (v) => (lite ? {} : { filter: `brightness(${v})` });
    cards.forEach((el, i) => {
      // Xen kẽ các phía để hai lá cạnh nhau bay đến từ hai hướng khác nhau
      const angle = (((i * 5) % cards.length) / cards.length) * Math.PI * 2 - Math.PI / 2;
      const tilt = el.style.getPropertyValue('--tilt') || '0deg';
      const spin = (i % 2 ? 1 : -1) * (lite ? 180 : 540);
      el.animate(
        [
          { transform: `translate(${Math.cos(angle) * far}px, ${Math.sin(angle) * far}px) rotate(${spin}deg) scale(${lite ? 1.2 : 1.5})`, opacity: 0, ...light(2.4), zIndex: 30 },
          { opacity: 1, offset: 0.2, zIndex: 30 },
          { transform: `translate(0px, 0px) rotate(${tilt}) scale(${lite ? 1.08 : 1.14})`, opacity: 1, ...light(1.9), zIndex: 30, offset: 0.85 },
          { transform: `translate(0px, 0px) rotate(${tilt}) scale(1)`, opacity: 1, ...light(1) }
        ],
        { duration: 850, delay: (i * 150) / cards.length, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)', fill: 'backwards' }
      );
    });
  }

  // Các "hàng" được chớp sét đỏ giống 2 cơ
  const BOMB_TYPES = ['three_pair_seq', 'four_kind', 'four_pair_seq'];

  // Cao hơn khung người chơi (z-index 10) và thanh trên/dưới (20), thấp hơn sấm sét (60).
  // Chỉ áp dụng trong lúc hiệu ứng chạy, xong thì lá bài tự về lớp bình thường.
  const OVER_SEATS = 30;

  // silent: nước đánh "Không thể cản", nhường tiếng cho âm thanh riêng của nó
  // caught: vừa bắt bài bằng 2, bộ bài nào cũng có sấm chớp
  function play(cards, elements, styleId, comboType, silent, caught) {
    // 3 lá A lúc cầm cái (đè xám cô đã có cảnh riêng) ra bài giống hàng chặt
    const tripleAce = comboType === 'triple' && cards.every((c) => c.rank === 11);
    const isBomb = tripleAce || BOMB_TYPES.includes(comboType);
    const style = root.TLMN.CardStyles.getStyles().find((s) => s.id === styleId);
    if (!style || (style.isBuiltin && !caught)) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const aces = aceColor(cards, comboType);

    // Quân có ảnh (trừ quân 2): đánh lẻ thì lên bàn như lá số, còn combo thì hiện to kèm viền rồi nhỏ dần
    const pictured = elements.filter((_, i) => cards[i].rank < 12 && style.cards[cards[i].id]);
    if (pictured.length) {
      if (!silent && !isBomb && comboType !== 'single' && !cards.some((c) => c.rank === 12)) root.TLMN.Audio.sfxPicture(cards, comboType);
      if (comboType === 'single') {
        setTimeout(() => sweepGroup(pictured), 280); // cardDrop trong styles.css dài 260ms
      } else {
        // Sảnh có hình: phóng to cả lá số cùng lúc; sảnh dài thì phóng ít lại để không tràn màn hình
        const zoomed = comboType === 'straight' ? elements : pictured;
        const first = zoomed[0];
        const last = zoomed[zoomed.length - 1];
        const width = last.offsetLeft + last.offsetWidth - first.offsetLeft;
        const zoom = Math.max(1, Math.min(1.45, (window.innerWidth - 16) / width));
        const glow = aces
          ? `0 0 0 3px ${aces}, 0 0 22px 8px ${aces}`
          : isBomb
          ? '0 0 0 3px #ff2a2a, 0 0 22px 8px rgba(255, 42, 42, 0.9)'
          : '0 0 0 3px #35e65a, 0 0 22px 8px rgba(40, 230, 90, 0.9)';
        const none = '0 0 0 0 transparent, 0 0 0 0 transparent';
        // Dãn các lá ra theo độ phóng để chúng không che nhau thêm
        const centers = zoomed.map((el) => el.offsetLeft + el.offsetWidth / 2);
        const mid = (centers[0] + centers[centers.length - 1]) / 2;
        zoomed.forEach((el, i) => {
          const big = { scale: `${zoom}`, translate: `${(centers[i] - mid) * (zoom - 1)}px`, boxShadow: glow, zIndex: OVER_SEATS };
          el.animate(
            [big, Object.assign({ offset: 0.35 }, big), { scale: '1', translate: '0px', boxShadow: none, zIndex: OVER_SEATS }],
            { duration: 1200, easing: 'ease-in-out' }
          );
        });
        // Bài thu về xong, một ánh trắng lướt ngang các lá có hình
        setTimeout(() => sweepGroup(pictured), 1220);
      }
    }

    // Chờ bài phóng to thu về xong mới tích điện
    if (aces) setTimeout(() => chargeAces(elements, aces), pictured.length ? 1220 : 300);

    if (isBomb) {
      elements.forEach((el) => electrify(el, BOLT_COLORS.hearts[0]));
      thunder([{ suit: 3, suitKey: 'hearts' }], silent ? 0 : 2); // hàng và 3 lá A dùng tiếng chặt heo
      return;
    }

    // Dòng điện gắn vào lá 2, tự mất khi lá bài rời bàn
    cards.forEach((c, i) => {
      if (c.rank === 12) electrify(elements[i], BOLT_COLORS[c.suitKey][0]);
    });
    const twos = cards.filter((c) => c.rank === 12);
    // Bắt bằng 2 lẻ thì dùng set2, vì set1 đã phát lúc sét đánh vỡ bài
    if (twos.length) thunder(twos, silent ? 0 : caught ? 2 : twos.length, caught);
  }

  root.TLMN.Effects = { play, smash, slash, storm, dropIn, slamGroup, gather, zap, setCharged, GATHER_MS };
})(window);
