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

  // Cách đánh cơ bản: chỉ nhìn bài của mình và số lá đối thủ
  function basicMove(hand, tableCombo, context, ranked) {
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
    if (ranked) ranked.push(...scored.map((s) => s.play.cards));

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

  // =========================================================
  // Bot thấy bài cả bàn: đánh thử từng nước đến hết ván rồi chọn nước lời nhất
  // =========================================================
  const MAX_CANDIDATES = 12;
  const TIME_BUDGET_MS = 150; // Node chạy một luồng, không được tính quá lâu

  const playing = (s) => Boolean(s) && !s.ngop && s.hand.length > 0;

  function cloneTable(room) {
    const g = room.game;
    return {
      rules: room.rules,
      seats: [0, 1, 2, 3].map((i) => {
        const s = room.seats[i];
        return s ? {
          hand: s.hand.slice(), passed: s.passed, ngop: s.ngop, isBot: s.isBot,
          cutInDeclined: s.cutInDeclined, score: 0
        } : null;
      }),
      game: Object.assign({}, g, {
        finishedOrder: g.finishedOrder.slice(),
        playedHigh: (g.playedHigh || []).slice()
      })
    };
  }

  function nextSeat(room, from, ignorePassed) {
    for (let step = 1; step <= 4; step++) {
      const i = (from + step) % 4;
      const s = room.seats[i];
      if (playing(s) && (ignorePassed || !s.passed)) return i;
    }
    return from;
  }

  function newTrick(room, leader) {
    const g = room.game;
    Rules.settleChop(room);
    g.tableCombo = null;
    g.tableOwner = null;
    for (const s of room.seats) {
      if (s) {
        s.passed = false;
        s.cutInDeclined = null;
      }
    }
    g.currentTurn = playing(room.seats[leader]) ? leader : nextSeat(room, leader, true);
  }

  // Giống advanceTurn trong server.js
  function advance(room, from) {
    const g = room.game;
    const active = [0, 1, 2, 3].filter((i) => playing(room.seats[i]));
    if (active.length <= 1) return;
    const open = active.filter((i) => i === g.tableOwner || !room.seats[i].passed);
    const next = nextSeat(room, from, false);
    const closing = open.length === 0 || (open.length === 1 && open[0] === g.tableOwner) || next === g.tableOwner;
    const cutIn = closing ? Rules.findCutInSeat(room) : null;
    if (cutIn !== null) g.currentTurn = cutIn;
    else if (closing) newTrick(room, g.tableOwner);
    else g.currentTurn = next;
  }

  function step(room, cards) {
    const g = room.game;
    const i = g.currentTurn;
    const seat = room.seats[i];
    if (!cards) {
      seat.passed = true;
      seat.cutInDeclined = g.tableCombo ? Rules.comboKey(g.tableCombo) : null;
      advance(room, i);
      return;
    }
    const combo = Rules.identifyCombo(cards);
    const isChop = Rules.canBeatCombo(combo, g.tableCombo, { allowChop: room.rules.allowChop }).isChop;
    const used = new Set(cards.map((c) => c.id));
    seat.hand = seat.hand.filter((c) => !used.has(c.id));
    Rules.trackChop(g, i, isChop);
    g.tableCombo = combo;
    g.tableOwner = i;
    g.mustInclude3S = false;
    g.playedHigh.push(...combo.cards.filter((c) => c.rank >= 11).map((c) => c.value));
    if (!seat.hand.length) {
      g.finishedOrder.push(i);
      if (g.finishedOrder.length === 1) {
        for (const s of room.seats) if (s && s.hand.length === 13) s.ngop = true;
      }
    }
    const counts = room.seats.filter((s, x) => s && x !== i).map((s) => (s.ngop ? 0 : s.hand.length));
    const alive = room.seats.filter(playing).length;
    if (alive > 1 && (Rules.isUnstoppable(combo, counts) ||
        Rules.isTopByHistory(combo, g.playedHigh, counts, room.rules.allowChop))) {
      newTrick(room, i);
    } else {
      advance(room, i);
    }
  }

  function contextOf(room, i) {
    const s = room.seats[i];
    const counts = room.seats.filter((o, x) => x !== i && playing(o)).map((o) => o.hand.length);
    return {
      mustInclude3S: room.game.mustInclude3S,
      allowChop: room.rules.allowChop,
      hasPassedRound: s.passed,
      opponentCounts: counts.length ? counts : [13]
    };
  }

  // Người chơi mà phe máy cùng nhắm vào: địa ngục thì từ đầu, thường thì khi họ còn 1–3 lá
  function teamTargets(room) {
    return [0, 1, 2, 3].filter((i) => {
      const s = room.seats[i];
      return playing(s) && !s.isBot && (room.rules.hellBots || s.hand.length <= 3);
    });
  }

  function placementOf(sim, i) {
    const order = sim.game.finishedOrder;
    const done = order.indexOf(i);
    if (done >= 0) return done;
    const mine = sim.seats[i];
    if (mine.ngop) return sim.seats.filter(Boolean).length - 1;
    return order.length + sim.seats.filter((s) => playing(s) && s.hand.length < mine.hand.length).length;
  }

  // Điểm của ghế "me" sau khi mọi người đánh tiếp theo cách cơ bản.
  // Có targets thì ưu tiên làm họ mất điểm, điểm của mình chỉ để phân định khi bằng nhau.
  function simulate(room, me, cards, targets) {
    const sim = cloneTable(room);
    const g = sim.game;
    step(sim, cards);
    for (let turn = 0; turn < 250; turn++) {
      const watch = targets.length ? targets : [me];
      const decided = watch.every((i) => g.finishedOrder.includes(i) || sim.seats[i].ngop);
      if (decided || sim.seats.filter(playing).length <= 1) break;
      const i = g.currentTurn;
      step(sim, basicMove(sim.seats[i].hand, g.tableCombo, contextOf(sim, i)));
    }
    Rules.settleChop(sim);
    const total = sim.seats.filter(Boolean).length;
    const points = { 2: [6, -6], 3: [6, 0, -6], 4: [6, 2, -2, -6] }[total];
    const scoreOf = (i) => {
      const s = sim.seats[i];
      const pos = placementOf(sim, i);
      let penalty = 0;
      if (pos === total - 1 && !g.finishedOrder.includes(i)) {
        penalty = Rules.calculateLeftoverPenalty(s.hand).points + (s.ngop ? 12 : 0);
      }
      return points[pos] + s.score - penalty;
    };
    if (!targets.length) return scoreOf(me);
    return scoreOf(me) - 10 * targets.reduce((sum, i) => sum + scoreOf(i), 0);
  }

  function chooseMove(hand, tableCombo, context) {
    const room = context && context.room;
    const ranked = [];
    const first = basicMove(hand, tableCombo, context, ranked);
    if (!room || !ranked.length) return first;

    const key = (cards) => (cards ? cards.map((c) => c.id).sort().join() : '');
    const candidates = [first];
    const seen = new Set([key(first)]);
    const add = (cards) => {
      if (!seen.has(key(cards))) {
        seen.add(key(cards));
        candidates.push(cards);
      }
    };
    if (tableCombo) add(null); // nhịn
    for (const cards of ranked) {
      if (candidates.length >= MAX_CANDIDATES) break;
      add(cards);
    }

    // Hòa điểm thì giữ nước của cách đánh cơ bản
    const started = Date.now();
    const targets = teamTargets(room);
    let best = first;
    let bestValue = simulate(room, context.seat, first, targets);
    for (let c = 1; c < candidates.length && Date.now() - started < TIME_BUDGET_MS; c++) {
      const value = simulate(room, context.seat, candidates[c], targets);
      if (value > bestValue) {
        best = candidates[c];
        bestValue = value;
      }
    }
    return best;
  }

  function getHint(hand, tableCombo, context) {
    const ctx = Object.assign({}, context, { room: null });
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
