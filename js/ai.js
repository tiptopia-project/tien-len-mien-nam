(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./rules.js'));
  } else {
    root.TLMN = root.TLMN || {};
    root.TLMN.AI = factory(root.TLMN.Rules);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Rules) {
  'use strict';

  function countRankOccurrences(hand) {
    const counts = new Map();
    for (const c of hand) {
      counts.set(c.rank, (counts.get(c.rank) || 0) + 1);
    }
    return counts;
  }

  // Evaluate how strongly a play preserves hand structure and sheds low cards
  function scorePlay(play, hand, tableCombo, context) {
    const combo = play.combo;
    const remainingCount = hand.length - combo.length;
    const counts = countRankOccurrences(hand);
    const minOpponentCards = Math.min(...(context.opponentCounts || [13]));

    // Always finish the game immediately if possible
    if (remainingCount === 0) return 100000;

    let score = 0;

    // Prefer shedding more cards when leading or building advantage
    score += combo.length * (tableCombo ? 24 : 38);

    // Strongly prefer playing lower cards early, higher cards when opponents are close to winning
    const urgency = minOpponentCards <= 3 ? 1 : minOpponentCards <= 6 ? 0.5 : 0;
    if (urgency > 0.7) {
      // Block opponents from going out
      score += combo.topValue * 2.2;
    } else {
      score -= combo.topValue * 2.6;
    }

    // Avoid breaking pairs / triples / four-of-a-kinds unnecessarily
    if (combo.type === 'single') {
      const rankCount = counts.get(combo.top.rank) || 1;
      if (rankCount === 2) score -= 55;
      else if (rankCount === 3) score -= 80;
      else if (rankCount === 4) score -= 180;
    } else if (combo.type === 'pair') {
      const rankCount = counts.get(combo.top.rank) || 2;
      if (rankCount === 3) score -= 45;
      else if (rankCount === 4) score -= 160;
    } else if (combo.type === 'triple') {
      const rankCount = counts.get(combo.top.rank) || 3;
      if (rankCount === 4) score -= 150;
    }

    // Slightly penalize splitting a straight into a single (check neighbors)
    if (combo.type === 'single' && combo.top.rank < 12) {
      const r = combo.top.rank;
      const hasLeft = counts.has(r - 1);
      const hasRight = counts.has(r + 1);
      if (hasLeft && hasRight) score -= 28;
      else if (hasLeft || hasRight) score -= 10;
    }

    // Bonus for playing a clean straight or multi-card combo when leading
    if (!tableCombo) {
      if (combo.type === 'straight') score += 50 + combo.length * 14;
      if (combo.type === 'triple') score += 45;
      if (combo.type === 'pair') score += 30;
      // Save 2s and chops for later unless hand is tiny
      if (combo.cards.some(Rules.isTwoCard) && remainingCount > 2) {
        score -= 110;
      }
      if (
        (combo.type === 'four_kind' ||
          combo.type === 'three_pair_seq' ||
          combo.type === 'four_pair_seq') &&
        remainingCount > combo.length + 1
      ) {
        score -= 140;
      }
    } else {
      // Beating plays
      if (play.isChop) {
        // Chopping a Heo or Đôi Heo is great!
        score += 220;
      }
      // Save Heo (2) if we have > 4 cards and no opponent is critically low
      if (combo.cards.some(Rules.isTwoCard) && remainingCount > 4 && urgency < 0.8) {
        score -= 75;
      }
      // If an opponent has 1 card left and table is single, avoid letting them pass-win
      if (combo.type === 'single' && minOpponentCards === 1) {
        score += combo.topValue * 6;
      }
    }

    // Leave ourselves with few singletons when winning soon
    if (remainingCount <= 2) score += 90;

    return score;
  }

  function chooseMove(hand, tableCombo, context) {
    const ctx = Object.assign(
      {
        difficulty: 'medium',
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

    // Limit candidate scoring slightly on very open hands for speed
    const candidates = plays.length > 140 ? plays.slice(0, 140) : plays;

    if (ctx.difficulty === 'easy') {
      // Easy bot picks mostly lowest valid play or occasionally passes on high cards
      const sortedByTop = candidates
        .slice()
        .sort((a, b) => a.combo.topValue - b.combo.topValue || b.combo.length - a.combo.length);
      if (tableCombo && sortedByTop[0].combo.top.rank === 12 && hand.length > 5 && Math.random() < 0.45) {
        return null;
      }
      const pickPool = sortedByTop.slice(0, Math.min(3, sortedByTop.length));
      return pickPool[Math.floor(Math.random() * pickPool.length)].cards;
    }

    const scored = candidates.map((p) => ({
      play: p,
      score: scorePlay(p, hand, tableCombo, ctx)
    }));
    scored.sort((a, b) => b.score - a.score);

    const best = scored[0];

    // Medium / Hard strategic pass: don't waste a high 2 or chop prematurely on a low round
    if (tableCombo && !ctx.hasPassedRound && hand.length > 5) {
      const minOpp = Math.min(...ctx.opponentCounts);
      const isDesperate = minOpp <= 2;
      if (!isDesperate) {
        if (ctx.difficulty === 'medium' && best.score < -130 && Math.random() < 0.65) {
          return null;
        }
        if (ctx.difficulty === 'hard' && best.score < -110 && Math.random() < 0.8) {
          return null;
        }
      }
    }

    if (ctx.difficulty === 'medium' && scored.length > 1 && Math.random() < 0.18) {
      return scored[1].play.cards;
    }

    return best.play.cards;
  }

  function getHint(hand, tableCombo, context) {
    const ctx = Object.assign({ difficulty: 'hard' }, context);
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
