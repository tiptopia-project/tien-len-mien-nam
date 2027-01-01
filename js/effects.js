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

  // 3 lá A, sảnh A trên bàn: tia sét chạy quanh viền như quân 2, màu theo quân A
  function electrifyAces(cards, color) {
    cards.forEach((el) => electrify(el, color));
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
  // edges: quân 2 và sảnh A / 3 lá A lúc cầm cái, chỉ đánh 2 tia ở hai rìa màn hình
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
    piece.querySelectorAll('.fx-electric, .fx-charge, .fx-sweep, .fx-halo').forEach((fx) => fx.remove());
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

  // Điện thoại: giảm tia điện và bỏ bớt lọc sáng cho đỡ giật
  const isTouch = () => window.matchMedia('(pointer: coarse)').matches;

  // Sảnh A / 3 lá A đè: tích điện dần đến CLEAVE_AT, sét xoẹt ngang trong DRAW_MS rồi bài đứt đôi.
  // Tổng thời gian phải vừa với SANH_A_MS trong rules.js
  const CLEAVE_AT = 1850;
  const DRAW_MS = 150;
  const FALL_MS = 800;

  // Đường sét tự nhiên: chia đôi đoạn nhiều lần, mỗi lần lệch điểm giữa ít dần
  function fractal(a, b, rough, depth) {
    let points = [a, b];
    for (let d = 0; d < depth; d++) {
      const next = [points[0]];
      for (let i = 1; i < points.length; i++) {
        const [x1, y1] = points[i - 1];
        const [x2, y2] = points[i];
        const len = Math.hypot(x2 - x1, y2 - y1) || 1;
        const off = (Math.random() - 0.5) * rough;
        next.push([(x1 + x2) / 2 - ((y2 - y1) / len) * off, (y1 + y2) / 2 + ((x2 - x1) / len) * off], points[i]);
      }
      points = next;
      rough *= 0.55;
    }
    return points;
  }

  // Một tia điện: quầng xanh rộng, mờ dần vào trong tới lõi trắng mảnh
  function drawBolt(ctx, points, width, alpha) {
    ctx.beginPath();
    points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    [
      [9, '40, 90, 255', 0.13],
      [4.5, '50, 120, 255', 0.32],
      [2, '90, 180, 255', 0.85],
      [0.8, '255, 255, 255', 1]
    ].forEach(([scale, rgb, a]) => {
      ctx.lineWidth = width * scale;
      ctx.strokeStyle = `rgba(${rgb}, ${a * alpha})`;
      ctx.stroke();
    });
  }

  // Nhánh rẽ từ một điểm trên tia chính, mảnh và mờ hơn
  function branches(points, count, reach) {
    return Array.from({ length: count }, () => {
      const i = 1 + Math.floor(Math.random() * (points.length - 2));
      const [x, y] = points[i];
      const angle = (Math.random() < 0.5 ? -1 : 1) * (0.4 + Math.random() * 0.9) + (Math.random() < 0.8 ? 0 : Math.PI);
      const len = reach * (0.35 + Math.random() * 0.65);
      return fractal([x, y], [x + Math.cos(angle) * len, y + Math.sin(angle) * len], len * 0.45, 4);
    });
  }

  // Tia điện nhỏ phóng ra từ mép một lá bài
  function cardArc(r) {
    const onEdge = () => {
      const t = Math.random();
      const side = Math.floor(Math.random() * 4);
      if (side === 0) return [r.left + r.width * t, r.top];
      if (side === 1) return [r.right, r.top + r.height * t];
      if (side === 2) return [r.left + r.width * t, r.bottom];
      return [r.left, r.top + r.height * t];
    };
    const from = onEdge();
    const dx = from[0] - (r.left + r.width / 2);
    const dy = from[1] - (r.top + r.height / 2);
    const out = (10 + Math.random() * 34) / (Math.hypot(dx, dy) || 1);
    // Phần lớn phóng ra ngoài, thỉnh thoảng bò sang một điểm khác trên mép
    const to = Math.random() < 0.3 ? onEdge() : [from[0] + dx * out + Math.random() * 24 - 12, from[1] + dy * out + Math.random() * 24 - 12];
    return fractal(from, to, Math.hypot(to[0] - from[0], to[1] - from[1]) * 0.4, 4);
  }

  // Sét xoẹt ngang cắt đôi cả bộ bài. Trả về hàm hủy khi có nước mới chen vào
  function storm(cards) {
    const targets = cards.filter((el) => el.isConnected);
    if (!targets.length) return () => {};
    const rects = targets.map((el) => el.getBoundingClientRect());
    const left = Math.min(...rects.map((r) => r.left));
    const right = Math.max(...rects.map((r) => r.right));
    const midY = rects.reduce((sum, r) => sum + r.top + r.height / 2, 0) / rects.length;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const lite = isTouch();
    const dpr = Math.min(window.devicePixelRatio || 1, lite ? 1.5 : 2);
    root.TLMN.Audio.sfxSanhA();

    const layer = document.createElement('div');
    layer.className = 'fx-shatter';
    layer.innerHTML = `<div class="fx-dusk"></div><canvas class="fx-sky" width="${w * dpr}" height="${h * dpr}"></canvas>`;
    document.body.appendChild(layer);
    const ctx = layer.lastElementChild.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // Quầng sáng và tia điện bám trên mặt từng lá
    const charges = targets.map((el) => {
      el.querySelectorAll('.fx-charge').forEach((fx) => fx.remove());
      el.insertAdjacentHTML('beforeend', '<svg class="fx-charge" viewBox="0 0 100 144" preserveAspectRatio="none" aria-hidden="true"></svg>');
      const svg = el.lastElementChild;
      const halo = document.createElement('span');
      halo.className = 'fx-halo';
      el.appendChild(halo);
      halo.animate(
        [0, 0.3, 0.15, 0.5, 0.3, 0.75, 0.5, 1].map((opacity) => ({ opacity })),
        { duration: CLEAVE_AT, easing: 'ease-in', fill: 'forwards' }
      );
      return svg;
    });

    // Đường sét chính: đoạn qua vùng bài cũng là đường cắt
    const start = [left - 40, midY];
    const end = [right + 40, midY];
    const cut = fractal(start, end, 34, 6);
    const head = fractal([-20, midY + Math.random() * 80 - 40], start, 70, 5);
    const tail = fractal(end, [w + 20, midY + Math.random() * 80 - 40], 70, 5);
    const main = [...head, ...cut.slice(1), ...tail.slice(1)];

    const sparks = [];
    const spark = (x, y, speed, life) => {
      const angle = Math.random() * Math.PI * 2;
      const v = speed * (0.3 + Math.random() * 0.7);
      sparks.push({ x, y, vx: Math.cos(angle) * v, vy: Math.sin(angle) * v - speed * 0.3, age: 0, life: life * (0.5 + Math.random() * 0.5) });
    };

    let arcs = [];
    let forks = [];
    let refreshed = 0;
    let previous = performance.now();
    const began = previous;
    let frame = 0;

    const render = (now) => {
      const t = now - began;
      const dt = Math.min(0.05, Math.max(0, (now - previous) / 1000));
      previous = now;
      const level = Math.min(1, t / CLEAVE_AT);
      const struck = t >= CLEAVE_AT + DRAW_MS;
      const after = t - CLEAVE_AT - DRAW_MS;

      // Tia điện đổi hình liên tục theo nhịp giật
      if (now - refreshed > (lite ? 75 : 50)) {
        refreshed = now;
        if (t < CLEAVE_AT + DRAW_MS) {
          const count = 1 + Math.floor(level * level * (lite ? 3 : 5));
          charges.forEach((svg) => (svg.innerHTML = arcMarkup(Math.ceil(count / 2))));
          arcs = [];
          rects.forEach((r) => {
            for (let i = 0; i < count; i++) {
              if (Math.random() < 0.75) arcs.push(cardArc(r));
              if (Math.random() < level * 0.35) spark(r.left + Math.random() * r.width, Math.random() < 0.5 ? r.top : r.bottom, 130, 0.35);
            }
          });
        }
        forks = branches(main, lite ? 6 : 11, 90);
      }

      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'lighter';
      if (t < CLEAVE_AT + DRAW_MS) {
        arcs.forEach((points) => drawBolt(ctx, points, 0.7 + level * 0.8, 0.45 + Math.random() * 0.55));
      }
      if (t >= CLEAVE_AT && !struck) {
        // Tia dẫn đường lao từ trái sang phải
        const reach = -20 + (w + 40) * ((t - CLEAVE_AT) / DRAW_MS);
        const lead = main.filter(([x]) => x <= reach);
        if (lead.length > 1) {
          drawBolt(ctx, lead, 1.6, 0.9);
          const [x, y] = lead[lead.length - 1];
          spark(x, y, 220, 0.3);
        }
      }
      if (struck && after < 520) {
        // Sét đánh lặp: sáng - tối - sáng rồi mới tắt
        const beat = after < 90 ? 1 : after < 130 ? 0.2 : after < 230 ? 0.95 : after < 270 ? 0.3 : 0.75 * (1 - (after - 270) / 250);
        const alpha = Math.max(0, beat);
        drawBolt(ctx, main, 1.5 + 2.2 * alpha, alpha);
        forks.forEach((points) => drawBolt(ctx, points, 0.9, alpha * 0.8));
      }

      // Tia lửa văng ra, rơi theo trọng lực, nguội dần từ trắng sang cam
      for (let i = sparks.length - 1; i >= 0; i--) {
        const p = sparks[i];
        p.age += dt;
        if (p.age >= p.life) {
          sparks.splice(i, 1);
          continue;
        }
        p.vy += 700 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const cool = p.age / p.life;
        ctx.lineWidth = 2.2 * (1 - cool) + 0.4;
        ctx.strokeStyle = `rgba(255, ${Math.round(250 - cool * 110)}, ${Math.round(255 - cool * 215)}, ${1 - cool * cool})`;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.025, p.y - p.vy * 0.025);
        ctx.stroke();
      }
      frame = requestAnimationFrame(render);
    };
    frame = requestAnimationFrame(render);

    const split = setTimeout(() => {
      charges.length = 0;
      splitCards(targets, rects, cut, layer, FALL_MS);
      // Tia lửa bắn dọc theo đường cắt
      cut.forEach(([x, y], i) => {
        if (i % (lite ? 3 : 1) === 0 && x > left && x < right) spark(x, y, 320, 0.7);
      });
      const flash = document.createElement('div');
      flash.className = 'fx-burst';
      layer.appendChild(flash);
      // Rung cả bàn theo nhát sét
      const view = document.getElementById('viewTable');
      if (view) {
        view.animate(
          ['0 0', '-10px 6px', '9px -7px', '-7px -3px', '5px 4px', '-2px 1px', '0 0'].map((translate) => ({ translate })),
          { duration: 420 }
        );
      }
    }, CLEAVE_AT + DRAW_MS);

    const stop = () => {
      cancelAnimationFrame(frame);
      clearTimeout(split);
      clearTimeout(done);
      layer.remove();
    };
    const done = setTimeout(stop, CLEAVE_AT + DRAW_MS + FALL_MS + 50);
    return stop;
  }

  // Cắt mỗi lá làm hai nửa theo đường gãy khúc cut (toạ độ màn hình, từ trái sang phải)
  function splitCards(targets, rects, cut, layer, duration) {
    targets.forEach((el, i) => {
      if (!el.isConnected) return;
      const r = rects[i];
      const width = el.offsetWidth;
      const height = el.offsetHeight;
      const tilt = el.style.getPropertyValue('--tilt') || '0deg';
      const angle = (parseFloat(tilt) * Math.PI) / 180;
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      // Đổi đường cắt sang toạ độ riêng của lá (lá đang nghiêng)
      const points = cut
        .filter(([x]) => Math.abs(x - cx) < width * 1.2)
        .map(([x, y]) => [
          width / 2 + (x - cx) * Math.cos(angle) + (y - cy) * Math.sin(angle),
          height / 2 - (x - cx) * Math.sin(angle) + (y - cy) * Math.cos(angle)
        ]);
      if (points.length < 2) return;
      const path = points.map(([x, y]) => `${x}px ${y}px`).join(', ');
      const first = points[0][0];
      const last = points[points.length - 1][0];
      [
        [`${path}, ${last}px ${-height}px, ${first}px ${-height}px`, -1],
        [`${path}, ${last}px ${height * 2}px, ${first}px ${height * 2}px`, 1]
      ].forEach(([shape, side]) => {
        const piece = clonePiece(el, shape);
        // Mép cắt còn nóng: cháy đen ngoài, than đỏ giữa, lõi sáng nguội dần
        const edge = points.map((p) => p.join(',')).join(' ');
        piece.insertAdjacentHTML(
          'beforeend',
          `<svg class="fx-scorch" viewBox="0 0 ${width} ${height}">${['char', 'ember', 'hot']
            .map((part) => `<polyline class="${part}" points="${edge}" />`)
            .join('')}</svg>`
        );
        layer.appendChild(piece);
        // Hai nửa tách ra, khựng một nhịp cho thấy vết cắt rồi mới rơi
        piece.animate(
          [
            { transform: `translate(0px, 0px) rotate(${tilt})`, opacity: 1, filter: 'brightness(2.6)' },
            { transform: `translate(${side * 8}px, ${side * 16}px) rotate(${tilt})`, opacity: 1, filter: 'brightness(1.2)', offset: 0.2 },
            { transform: `translate(${side * 12}px, ${side * 20}px) rotate(${tilt})`, opacity: 1, filter: 'brightness(1)', offset: 0.5 },
            { transform: `translate(${side * 50}px, ${side * 40 + 100}px) rotate(${parseFloat(tilt) + side * 24}deg)`, opacity: 0 }
          ],
          { duration, easing: 'ease-in', fill: 'forwards' }
        );
      });
      el.style.visibility = 'hidden';
    });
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

  // Sảnh A / 3 lá A đè: các lá bay từ nhiều phía về hội tụ, nằm yên rồi mới có tia sét chạy viền
  // suitKey: chất của quân A (3 lá A truyền 'hearts')
  function slamGroup(cards, suitKey = 'hearts') {
    // Chờ bài tụ xong mới gắn tia sét để lúc bay không bị giật
    gather(cards);
    setTimeout(() => electrifyAces(cards, BOLT_COLORS[suitKey][0]), GATHER_MS);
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
  // lead: đang cầm cái (trên bàn không có bài phải đè)
  function play(cards, elements, styleId, comboType, silent, caught, lead) {
    // 3 lá A lúc cầm cái (đè xám cô đã có cảnh riêng) ra bài giống hàng chặt
    const tripleAce = comboType === 'triple' && cards.every((c) => c.rank === 11);
    const isBomb = tripleAce || BOMB_TYPES.includes(comboType);
    const style = root.TLMN.CardStyles.getStyles().find((s) => s.id === styleId);
    if (!style || (style.isBuiltin && !caught)) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const aces = aceColor(cards, comboType);
    // Cầm cái đánh sảnh A / 3 lá A: rơi xuống và có sét như quân 2, không phóng to
    const aceLead = lead && (tripleAce || Boolean(aces));

    // Quân có ảnh (trừ quân 2): đánh lẻ thì lên bàn như lá số, còn combo thì hiện to kèm viền rồi nhỏ dần
    const pictured = elements.filter((_, i) => cards[i].rank < 12 && style.cards[cards[i].id]);
    if (pictured.length) {
      if (!silent && !isBomb && comboType !== 'single' && !cards.some((c) => c.rank === 12)) root.TLMN.Audio.sfxPicture(cards, comboType);
      if (aceLead) {
        // Lá bài đang rơi nên bỏ hiệu ứng phóng to
      } else if (comboType === 'single') {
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

    if (aceLead) {
      const suitKey = tripleAce ? 'hearts' : cards.find((c) => c.rank === 11).suitKey;
      dropIn(elements, false);
      elements.forEach((el) => electrify(el, BOLT_COLORS[suitKey][0]));
      thunder([{ suit: 3, suitKey }], 0, true); // tiếng set2 đã phát từ app.js
      return;
    }

    // Chờ bài phóng to thu về xong mới gắn tia sét
    if (aces) setTimeout(() => electrifyAces(elements, aces), pictured.length ? 1220 : 300);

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
    if (twos.length) thunder(twos, silent ? 0 : caught ? 2 : twos.length, true); // chỉ 2 tia ở hai bên
  }

  root.TLMN.Effects = { play, smash, slash, storm, dropIn, slamGroup, gather, zap, setCharged, GATHER_MS };
})(window);
