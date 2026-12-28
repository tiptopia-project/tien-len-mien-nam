(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./rules.js'));
  } else {
    root.TLMN = root.TLMN || {};
    root.TLMN.AI = factory(root.TLMN.Rules);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Rules) {
  'use strict';

  // =========================================================
  // Đánh giá bài còn lại: chia tay bài thành ít bộ nhất, ít "cóc" yếu nhất
  // =========================================================
  const memo = new Map();

  // Chi phí của một bộ: càng nhỏ càng khó thoát; heo và hàng giúp giành lại cái (chi phí âm)
  function groupCost(type, top, size) {
    if (type === 'bomb') return -12;
    if (top === 12) return -5 * size;
    return 10 - top * 0.6;
  }

  function planCost(counts) {
    const key = counts.join('');
    const cached = memo.get(key);
    if (cached !== undefined) return cached;

    let r = 0;
    while (r < 13 && counts[r] === 0) r++;
    if (r === 13) return 0;

    let best = Infinity;
    const attempt = (ranks, each, cost) => {
      for (const x of ranks) counts[x] -= each;
      best = Math.min(best, cost + planCost(counts));
      for (const x of ranks) counts[x] += each;
    };

    for (let n = 1; n <= counts[r]; n++) {
      attempt([r], n, n === 4 && r < 12 ? groupCost('bomb') : groupCost('set', r, n));
    }
    // Sảnh và đôi thông (không chứa heo)
    for (const each of [1, 2]) {
      const run = [];
      for (let x = r; x < 12 && counts[x] >= each; x++) {
        run.push(x);
        if (run.length >= 3) {
          attempt(run.slice(), each, each === 2 ? groupCost('bomb') : groupCost('run', x, run.length));
        }
      }
    }

    if (memo.size > 50000) memo.clear();
    memo.set(key, best);
    return best;
  }

  function toCounts(cards) {
    const counts = new Array(13).fill(0);
    for (const c of cards) counts[c.rank]++;
    return counts;
  }

  function isBomb(combo) {
    return combo.type === 'four_kind' || combo.type === 'three_pair_seq' || combo.type === 'four_pair_seq';
  }

  function chooseMove(hand, tableCombo, context) {
    const ctx = Object.assign(
      {
        mustInclude3S: false,
        allowChop: true,
        hasPassedRound: false,
        opponentCounts: [13, 13, 13]
      },
      context
    );

    const plays = Rules.generateValidPlays(hand, tableCombo, {
      mustInclude3S: ctx.mustInclude3S,
      allowChop: ctx.allowChop,
      hasPassedRound: ctx.hasPassedRound
    });

    if (plays.length === 0) return null;

    // Đánh hết được thì đánh ngay
    const finisher = plays.find((p) => p.combo.length === hand.length);
    if (finisher) return finisher.cards;

    const minOpp = Math.min(...ctx.opponentCounts);
    const before = planCost(toCounts(hand));

    const scored = plays.map((p) => {
      const used = new Set(p.cards.map((c) => c.id));
      const rest = hand.filter((c) => !used.has(c.id));
      const after = planCost(toCounts(rest));
      const top = p.combo.top.rank;
      const hasTwo = p.cards.some(Rules.isTwoCard);
      // delta âm: bài còn lại gọn hơn; delta dương: phải xé bộ hoặc mất quân giữ cái
      let value = -(after - before);
      // Cùng hiệu quả thì đánh bộ nhỏ trước, giữ chất cao
      value -= p.combo.topValue * 0.05;

      if (!tableCombo) {
        // Cầm cái: dọn cóc và bộ thấp trước, leo dần lên
        value -= top * 1.1;
        value += p.combo.length * 0.5;
        if (hasTwo || isBomb(p.combo)) {
          // Chỉ tung heo/hàng khi phần còn lại thoát được trong một lượt
          const oneTurnLeft = plays.some((q) => q.combo.length === rest.length &&
            q.cards.every((c) => !used.has(c.id)));
          value += oneTurnLeft ? 40 : -30;
        }
        // Đối thủ sắp hết bài: tránh ra đúng loại họ có thể thoát
        if (minOpp === 1 && p.combo.type === 'single') value += p.combo.topValue * 1.5 - 45;
        if (minOpp === 2 && p.combo.type === 'pair') value += top * 2 - 15;
      } else {
        value -= top * 0.3;
        if (p.isChop) value += 30;
      }
      return { play: p, value, delta: after - before };
    });
    scored.sort((a, b) => b.value - a.value);
    const best = scored[0];

    // Đang chặn bài: bỏ lượt nếu cái giá quá đắt (xé bộ, phí heo cho quân nhỏ)
    if (tableCombo && !best.play.isChop && !ctx.hasPassedRound) {
      // Còn đủ 13 lá thì cố ra bài để khỏi bị ngộp
      let limit = hand.length === 13 ? 8 : 0;
      if (minOpp <= 5) limit = 6;
      if (minOpp <= 2 || hand.length <= 4) limit = 20;
      // Bài trên bàn càng lớn thì càng đáng dùng quân mạnh để giành cái
      if (tableCombo.top.rank >= 11) limit += 8;
      if (best.delta > limit) return null;
      // Đối thủ còn 1 lá: chặn bằng quân lẻ cao nhất có thể
      if (minOpp === 1 && tableCombo.type === 'single') {
        const high = scored
          .filter((s) => s.delta <= limit)
          .sort((a, b) => b.play.combo.topValue - a.play.combo.topValue)[0];
        return high.play.cards;
      }
    }

    return best.play.cards;
  }

  function getHint(hand, tableCombo, context) {
    const ctx = Object.assign({}, context);
    const move = chooseMove(hand, tableCombo, ctx);
    if (move) return move;
    // Even if AI prefers passing strategically, hint button should still show the best legal play if any
    const plays = Rules.generateValidPlays(hand, tableCombo, {
      mustInclude3S: Boolean(ctx.mustInclude3S),
      allowChop: ctx.allowChop !== false,
      hasPassedRound: Boolean(ctx.hasPassedRound)
    });
    if (plays.length === 0) return null;
    plays.sort((a, b) => a.combo.topValue - b.combo.topValue || b.combo.length - a.combo.length);
    return plays[0].cards;
  }

  return {
    chooseMove,
    getHint
  };
});
