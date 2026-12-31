// Hiệu ứng khi đánh bài, chỉ dành cho bộ bài do admin phát hành
(function (root) {
  'use strict';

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
    const timer = setInterval(() => (svg.isConnected ? crackle() : clearInterval(timer)), 90);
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

  // twos: các quân 2 vừa đánh, mỗi quân cho tia sét màu riêng
  function thunder(twos, soundCount) {
    const ordered = twos.slice().sort((a, b) => b.suit - a.suit);
    const layer = document.createElement('div');
    layer.className = 'fx-thunder';
    layer.style.setProperty('--flash', BOLT_COLORS[ordered[0].suitKey][1]);
    const count = Math.max(2, ordered.length);
    let bolts = '';
    for (let i = 0; i < count; i++) {
      const color = BOLT_COLORS[ordered[i % ordered.length].suitKey][0];
      const x = (100 * (i + 0.5)) / count;
      let points = `${x},0`;
      for (let y = 12; y <= 72; y += 12) points += ` ${x + (Math.random() * 16 - 8)},${y}`;
      bolts += `<polyline points="${points}" style="--bolt:${color}" />`;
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
        return `<polyline points="${points} ${endX},${endY}" style="--bolt:#4d8dff" />`;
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
        piece.querySelectorAll('.fx-electric, .fx-sweep').forEach((fx) => fx.remove());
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
    piece.querySelectorAll('.fx-electric, .fx-sweep').forEach((fx) => fx.remove());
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

  // Cảnh bắt bài: sét đánh, rồi bài trên bàn vỡ nát. Trả về hàm hủy khi có nước mới chen vào
  function smash(cards) {
    strike(cards);
    root.TLMN.Audio.sfxStrike();
    const timer = setTimeout(() => shatter(cards), 300);
    return () => clearTimeout(timer);
  }

  // Các "hàng" được chớp sét đỏ giống 2 cơ
  const BOMB_TYPES = ['three_pair_seq', 'four_kind', 'four_pair_seq'];

  // Cao hơn khung người chơi (z-index 10) và thanh trên/dưới (20), thấp hơn sấm sét (60).
  // Chỉ áp dụng trong lúc hiệu ứng chạy, xong thì lá bài tự về lớp bình thường.
  const OVER_SEATS = 30;

  // silent: nước đánh "Không thể cản", nhường tiếng cho âm thanh riêng của nó
  // caught: vừa bắt bài bằng 2, bộ bài nào cũng có sấm chớp
  function play(cards, elements, styleId, comboType, silent, caught) {
    const isBomb = BOMB_TYPES.includes(comboType);
    const style = root.TLMN.CardStyles.getStyles().find((s) => s.id === styleId);
    if (!style || (style.isBuiltin && !caught)) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    // Mọi quân có ảnh (trừ quân 2) cùng hiện to kèm viền xanh lá rồi nhỏ dần
    const pictured = elements.filter((_, i) => cards[i].rank < 12 && style.cards[cards[i].id]);
    if (pictured.length) {
      if (!silent && !isBomb && comboType !== 'single' && !cards.some((c) => c.rank === 12)) root.TLMN.Audio.sfxPicture(cards, comboType);
      // Sảnh có hình: phóng to cả lá số cùng lúc; sảnh dài thì phóng ít lại để không tràn màn hình
      const zoomed = comboType === 'straight' ? elements : pictured;
      const first = zoomed[0];
      const last = zoomed[zoomed.length - 1];
      const width = last.offsetLeft + last.offsetWidth - first.offsetLeft;
      const zoom = Math.max(1, Math.min(1.45, (window.innerWidth - 16) / width));
      const glow = isBomb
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

    if (isBomb) {
      elements.forEach((el) => electrify(el, BOLT_COLORS.hearts[0]));
      thunder([{ suit: 3, suitKey: 'hearts' }], silent ? 0 : 2); // hàng dùng tiếng chặt heo
      return;
    }

    // Dòng điện gắn vào lá 2, tự mất khi lá bài rời bàn
    cards.forEach((c, i) => {
      if (c.rank === 12) electrify(elements[i], BOLT_COLORS[c.suitKey][0]);
    });
    const twos = cards.filter((c) => c.rank === 12);
    if (twos.length) thunder(twos, silent ? 0 : twos.length);
  }

  root.TLMN.Effects = { play, smash, slash };
})(window);
