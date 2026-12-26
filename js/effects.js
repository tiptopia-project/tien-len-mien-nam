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

  // Các "hàng" được chớp sét đỏ giống 2 cơ
  const BOMB_TYPES = ['three_pair_seq', 'four_kind', 'four_pair_seq'];

  // Cao hơn khung người chơi (z-index 10) và thanh trên/dưới (20), thấp hơn sấm sét (60).
  // Chỉ áp dụng trong lúc hiệu ứng chạy, xong thì lá bài tự về lớp bình thường.
  const OVER_SEATS = 30;

  // silent: nước đánh "Không thể cản", nhường tiếng cho âm thanh riêng của nó
  function play(cards, elements, styleId, comboType, silent) {
    const isBomb = BOMB_TYPES.includes(comboType);
    const style = root.TLMN.CardStyles.getStyles().find((s) => s.id === styleId);
    if (!style || style.isBuiltin) return;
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

  root.TLMN.Effects = { play };
})(window);
