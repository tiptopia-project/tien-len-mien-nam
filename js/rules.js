(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.TLMN = root.TLMN || {};
    root.TLMN.Rules = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const RANKS = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'];
  const RANK_KEYS = ['3', '4', '5', '6', '7', '8', '9', '10', 'j', 'q', 'k', 'a', '2'];
  const SUITS = ['spades', 'clubs', 'diamonds', 'hearts'];
  const SUIT_SYMBOLS = ['♠', '♣', '♦', '♥'];
  const SUIT_NAMES_VI = ['Bích', 'Chuồn', 'Rô', 'Cơ'];

  const COMBO_LABELS = {
    single: 'Rác',
    pair: 'Đôi',
    triple: 'Sám cô',
    straight: 'Sảnh',
    three_pair_seq: '3 Đôi Thông',
    four_kind: 'Tứ Quý',
    four_pair_seq: '4 Đôi Thông'
  };

  function cardValue(card) {
    return card.rank * 4 + card.suit;
  }

  function createCard(rank, suit) {
    return {
      id: `${RANK_KEYS[rank]}_${SUITS[suit]}`,
      rank,
      suit,
      label: RANKS[rank],
      suitKey: SUITS[suit],
      suitSymbol: SUIT_SYMBOLS[suit],
      value: rank * 4 + suit
    };
  }

  function createDeck() {
    const deck = [];
    for (let r = 0; r < 13; r++) {
      for (let s = 0; s < 4; s++) {
        deck.push(createCard(r, s));
      }
    }
    return deck;
  }

  function shuffleDeck(deck) {
    const arr = deck.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function sortByValue(cards) {
    return cards.slice().sort((a, b) => cardValue(a) - cardValue(b));
  }

  // Id các lá trên tay thuộc bộ chặt được Heo: tứ quý, từ 3 đôi thông trở lên
  function findBombCardIds(hand) {
    const byRank = Array.from({ length: 12 }, () => []); // bỏ Heo (rank 12)
    for (const c of sortByValue(hand || [])) {
      if (c.rank < 12) byRank[c.rank].push(c);
    }
    const ids = new Set();
    byRank.forEach((cards) => {
      if (cards.length === 4) cards.forEach((c) => ids.add(c.id));
    });

    let run = [];
    for (let r = 0; r <= 12; r++) {
      if (r < 12 && byRank[r].length >= 2) {
        run.push(byRank[r]);
        continue;
      }
      // Chuỗi đôi vừa đứt: đủ 3 đôi thì đánh dấu 2 lá chất lớn nhất của mỗi đôi
      if (run.length >= 3) run.forEach((cards) => cards.slice(-2).forEach((c) => ids.add(c.id)));
      run = [];
    }
    return ids;
  }

  // Group cards so pairs, triples, four-of-a-kinds stand side by side, keeping rank order
  function sortByGroup(cards) {
    const counts = new Map();
    for (const c of cards) {
      counts.set(c.rank, (counts.get(c.rank) || 0) + 1);
    }
    return cards.slice().sort((a, b) => {
      const ca = counts.get(a.rank);
      const cb = counts.get(b.rank);
      const ga = ca >= 2 ? 1 : 0;
      const gb = cb >= 2 ? 1 : 0;
      if (ga !== gb) return ga - gb;
      if (ga === 1 && ca !== cb) return ca - cb;
      return cardValue(a) - cardValue(b);
    });
  }

  function isConsecutive(sortedRanks) {
    for (let i = 1; i < sortedRanks.length; i++) {
      if (sortedRanks[i] !== sortedRanks[i - 1] + 1) return false;
    }
    return true;
  }

  function isTwoCard(card) {
    return card.rank === 12;
  }

  function isRedCard(card) {
    return card.suit === 2 || card.suit === 3;
  }

  function isThreeOfSpades(card) {
    return card.rank === 0 && card.suit === 0;
  }

  function identifyCombo(rawCards) {
    if (!Array.isArray(rawCards) || rawCards.length === 0) return null;
    const cards = sortByValue(rawCards);
    const n = cards.length;
    const top = cards[n - 1];

    if (n === 1) {
      return {
        type: 'single',
        length: 1,
        cards,
        top,
        topValue: cardValue(top),
        label: isTwoCard(top) ? `Heo ${top.suitSymbol}` : `${top.label}${top.suitSymbol}`
      };
    }

    if (n === 2) {
      if (cards[0].rank === cards[1].rank) {
        return {
          type: 'pair',
          length: 2,
          cards,
          top,
          topValue: cardValue(top),
          label: isTwoCard(top) ? 'Đôi Heo' : `Đôi ${top.label}`
        };
      }
      return null;
    }

    if (n === 3) {
      if (cards[0].rank === cards[1].rank && cards[1].rank === cards[2].rank) {
        return {
          type: 'triple',
          length: 3,
          cards,
          top,
          topValue: cardValue(top),
          label: isTwoCard(top) ? 'Sám Heo' : `Sám cô ${top.label}`
        };
      }
    }

    if (n === 4) {
      if (cards.every((c) => c.rank === cards[0].rank)) {
        return {
          type: 'four_kind',
          length: 4,
          cards,
          top,
          topValue: cardValue(top),
          label: isTwoCard(top) ? 'Tứ Quý Heo' : `Tứ Quý ${top.label}`
        };
      }
    }

    // Check consecutive pairs (3 Đôi Thông / 4 Đôi Thông), no 2s allowed
    if ((n === 6 || n === 8) && !cards.some(isTwoCard)) {
      let pairsOk = true;
      const pairRanks = [];
      for (let i = 0; i < n; i += 2) {
        if (cards[i].rank !== cards[i + 1].rank) {
          pairsOk = false;
          break;
        }
        pairRanks.push(cards[i].rank);
      }
      if (pairsOk && isConsecutive(pairRanks)) {
        const type = n === 6 ? 'three_pair_seq' : 'four_pair_seq';
        return {
          type,
          length: n,
          cards,
          top,
          topValue: cardValue(top),
          label: COMBO_LABELS[type]
        };
      }
    }

    // Check straight (>= 3 cards, consecutive distinct ranks, no 2s)
    if (n >= 3 && !cards.some(isTwoCard)) {
      const ranks = cards.map((c) => c.rank);
      if (isConsecutive(ranks)) {
        return {
          type: 'straight',
          length: n,
          cards,
          top,
          topValue: cardValue(top),
          label: `Sảnh ${n} lá (${cards[0].label}–${top.label})`
        };
      }
    }

    return null;
  }

  // Determines whether `candidate` legally beats `current` (both combo objects).
  // Returns { ok, isChop, reason }
  function canBeatCombo(candidate, current, options) {
    const opts = Object.assign({ allowChop: true }, options);
    if (!candidate) {
      return { ok: false, isChop: false, reason: 'Bộ bài không hợp lệ.' };
    }
    if (!current) {
      return { ok: true, isChop: false, reason: '' };
    }

    // Standard matching type & length
    if (candidate.type === current.type && candidate.length === current.length) {
      if (candidate.topValue > current.topValue) {
        const isChop =
          candidate.type === 'four_kind' ||
          candidate.type === 'three_pair_seq' ||
          candidate.type === 'four_pair_seq';
        return { ok: true, isChop, reason: '' };
      }
      return { ok: false, isChop: false, reason: 'Bài chưa đủ lớn để đè.' };
    }

    if (!opts.allowChop) {
      return { ok: false, isChop: false, reason: 'Phải cùng loại và số lá bài.' };
    }

    const isSingleTwo = current.type === 'single' && current.top.rank === 12;
    const isPairTwo = current.type === 'pair' && current.top.rank === 12;

    // 3 Đôi Thông chặt 1 Heo
    if (candidate.type === 'three_pair_seq' && isSingleTwo) {
      return { ok: true, isChop: true, chopText: '3 Đôi Thông chặt Heo!' };
    }

    // Tứ Quý chặt 1 Heo, Đôi Heo, 3 Đôi Thông
    if (candidate.type === 'four_kind') {
      if (isSingleTwo) return { ok: true, isChop: true, chopText: 'Tứ Quý chặt Heo!' };
      if (isPairTwo) return { ok: true, isChop: true, chopText: 'Tứ Quý chặt Đôi Heo!' };
      if (current.type === 'three_pair_seq') {
        return { ok: true, isChop: true, chopText: 'Tứ Quý chặt 3 Đôi Thông!' };
      }
    }

    // 4 Đôi Thông chặt 1 Heo, Đôi Heo, 3 Đôi Thông, Tứ Quý
    if (candidate.type === 'four_pair_seq') {
      if (isSingleTwo) return { ok: true, isChop: true, chopText: '4 Đôi Thông chặt Heo!' };
      if (isPairTwo) return { ok: true, isChop: true, chopText: '4 Đôi Thông chặt Đôi Heo!' };
      if (current.type === 'three_pair_seq') {
        return { ok: true, isChop: true, chopText: '4 Đôi Thông chặt 3 Đôi Thông!' };
      }
      if (current.type === 'four_kind') {
        return { ok: true, isChop: true, chopText: '4 Đôi Thông chặt Tứ Quý!' };
      }
    }

    return { ok: false, isChop: false, reason: 'Không cùng loại bài trên bàn.' };
  }

  function validatePlay(selectedCards, tableCombo, options) {
    const opts = Object.assign(
      { mustInclude3S: false, allowChop: true, hasPassedRound: false },
      options
    );
    const combo = identifyCombo(selectedCards);
    if (!combo) {
      return {
        ok: false,
        combo: null,
        isChop: false,
        reason: selectedCards.length === 0 ? 'Hãy chọn ít nhất 1 lá bài.' : 'Bộ bài chưa đúng luật Tiến Lên.'
      };
    }

    if (!tableCombo && opts.mustInclude3S) {
      if (!combo.cards.some(isThreeOfSpades)) {
        return {
          ok: false,
          combo,
          isChop: false,
          reason: 'Ván đầu tiên phải đánh có lá 3♠.'
        };
      }
    }

    // Special TLMN rule: after passing a round, only 4 đôi thông may cut back in to chop
    if (opts.hasPassedRound) {
      if (tableCombo && combo.type === 'four_pair_seq') {
        const beat = canBeatCombo(combo, tableCombo, opts);
        if (beat.ok) {
          return Object.assign({ combo, isCutIn: true }, beat);
        }
      }
      return {
        ok: false,
        combo,
        isChop: false,
        reason: 'Bạn đã bỏ lượt (chỉ 4 Đôi Thông mới cắt vòng).'
      };
    }

    const beat = canBeatCombo(combo, tableCombo, opts);
    return Object.assign({ combo }, beat);
  }

  function getRankGroups(cards) {
    const map = new Map();
    for (const c of sortByValue(cards)) {
      if (!map.has(c.rank)) map.set(c.rank, []);
      map.get(c.rank).push(c);
    }
    return map;
  }

  // Generate all distinct valid combos of a hand that can beat `tableCombo`
  function generateValidPlays(hand, tableCombo, options) {
    const opts = Object.assign(
      { mustInclude3S: false, allowChop: true, hasPassedRound: false },
      options
    );
    const sorted = sortByValue(hand);
    const groups = getRankGroups(sorted);
    const results = [];
    const seen = new Set();

    function pushIfValid(cards) {
      const check = validatePlay(cards, tableCombo, opts);
      if (!check.ok) return;
      const key = check.combo.cards.map((c) => c.id).join(',');
      if (seen.has(key)) return;
      seen.add(key);
      results.push({
        cards: check.combo.cards,
        combo: check.combo,
        isChop: Boolean(check.isChop),
        chopText: check.chopText || ''
      });
    }

    // If player already passed this round, only 4 đôi thông may cut in
    if (opts.hasPassedRound) {
      if (tableCombo && opts.allowChop) {
        const fourPairSeqs = findConsecutivePairs(groups, 4);
        for (const seq of fourPairSeqs) pushIfValid(seq);
      }
      return results;
    }

    const needAll = !tableCombo;
    const t = tableCombo ? tableCombo.type : null;
    const needChop = tableCombo && opts.allowChop;

    // Singles
    if (needAll || t === 'single') {
      for (const c of sorted) pushIfValid([c]);
    }

    // Pairs
    if (needAll || t === 'pair') {
      for (const [, list] of groups) {
        if (list.length >= 2) {
          for (let i = 0; i < list.length; i++) {
            for (let j = i + 1; j < list.length; j++) {
              pushIfValid([list[i], list[j]]);
            }
          }
        }
      }
    }

    // Triples
    if (needAll || t === 'triple') {
      for (const [, list] of groups) {
        if (list.length >= 3) {
          for (let i = 0; i < list.length - 2; i++) {
            for (let j = i + 1; j < list.length - 1; j++) {
              for (let k = j + 1; k < list.length; k++) {
                pushIfValid([list[i], list[j], list[k]]);
              }
            }
          }
        }
      }
    }

    // Four of a kind
    if (
      needAll ||
      t === 'four_kind' ||
      (needChop &&
        ((t === 'single' && tableCombo.top.rank === 12) ||
          (t === 'pair' && tableCombo.top.rank === 12) ||
          t === 'three_pair_seq'))
    ) {
      for (const [, list] of groups) {
        if (list.length === 4) {
          pushIfValid(list.slice());
        }
      }
    }

    // 3 Đôi Thông
    if (
      needAll ||
      t === 'three_pair_seq' ||
      (needChop && t === 'single' && tableCombo.top.rank === 12)
    ) {
      for (const seq of findConsecutivePairs(groups, 3)) {
        pushIfValid(seq);
      }
    }

    // 4 Đôi Thông
    if (
      needAll ||
      t === 'four_pair_seq' ||
      (needChop &&
        ((t === 'single' && tableCombo.top.rank === 12) ||
          (t === 'pair' && tableCombo.top.rank === 12) ||
          t === 'three_pair_seq' ||
          t === 'four_kind'))
    ) {
      for (const seq of findConsecutivePairs(groups, 4)) {
        pushIfValid(seq);
      }
    }

    // Straights
    if (needAll || t === 'straight') {
      const targetLen = tableCombo ? tableCombo.length : null;
      const maxRanks = [];
      for (let r = 0; r < 12; r++) {
        if (groups.has(r)) maxRanks.push(r);
      }
      // Build consecutive runs
      const runs = [];
      let cur = [];
      for (const r of maxRanks) {
        if (cur.length === 0 || r === cur[cur.length - 1] + 1) {
          cur.push(r);
        } else {
          if (cur.length >= 3) runs.push(cur);
          cur = [r];
        }
      }
      if (cur.length >= 3) runs.push(cur);

      for (const run of runs) {
        const minL = targetLen || 3;
        const maxL = targetLen || run.length;
        for (let len = minL; len <= Math.min(maxL, run.length); len++) {
          for (let start = 0; start <= run.length - len; start++) {
            const sub = run.slice(start, start + len);
            // Pick lowest suit for non-top cards; try highest suit for top card so beating works,
            // plus lowest-enough top card for smart play.
            const base = sub.slice(0, -1).map((r) => groups.get(r)[0]);
            const topOptions = groups.get(sub[sub.length - 1]);
            for (const topCard of topOptions) {
              pushIfValid(base.concat([topCard]));
            }
          }
        }
      }
    }

    return results;
  }

  function findConsecutivePairs(groups, pairCount) {
    const pairRanks = [];
    for (let r = 0; r < 12; r++) {
      if (groups.has(r) && groups.get(r).length >= 2) {
        pairRanks.push(r);
      }
    }
    const found = [];
    for (let i = 0; i <= pairRanks.length - pairCount; i++) {
      let ok = true;
      for (let j = 1; j < pairCount; j++) {
        if (pairRanks[i + j] !== pairRanks[i] + j) {
          ok = false;
          break;
        }
      }
      if (ok) {
        const cards = [];
        for (let j = 0; j < pairCount; j++) {
          const list = groups.get(pairRanks[i + j]);
          // Use highest pair on top for maximum chopping power, lowest pair elsewhere
          if (j === pairCount - 1) {
            cards.push(list[list.length - 2], list[list.length - 1]);
          } else {
            cards.push(list[0], list[1]);
          }
        }
        found.push(cards);
      }
    }
    return found;
  }

  // Instant win detection (Tới Trắng)
  function checkInstantWin(hand, options) {
    const opts = Object.assign({ isFirstGame: false, allowInstantWin: true }, options);
    if (!opts.allowInstantWin || !hand || hand.length !== 13) return null;

    const groups = getRankGroups(hand);

    // Tứ quý Heo
    if (groups.has(12) && groups.get(12).length === 4) {
      return { code: 'four_twos', label: 'Tới Trắng — Tứ Quý Heo!' };
    }

    // Sảnh rồng (3 -> A)
    let hasDragon = true;
    for (let r = 0; r < 12; r++) {
      if (!groups.has(r)) {
        hasDragon = false;
        break;
      }
    }
    if (hasDragon) {
      return { code: 'dragon_straight', label: 'Tới Trắng — Sảnh Rồng (3–A)!' };
    }

    // 5 Đôi Thông (excluding 2s)
    if (findConsecutivePairs(groups, 5).length > 0) {
      return { code: 'five_pair_seq', label: 'Tới Trắng — 5 Đôi Thông!' };
    }

    // 6 Đôi (4 of a kind counts as 2 pairs, triple counts as 1 pair)
    let pairTotal = 0;
    for (const [, list] of groups) {
      pairTotal += Math.floor(list.length / 2);
    }
    if (pairTotal >= 6) {
      return { code: 'six_pairs', label: 'Tới Trắng — 6 Đôi!' };
    }

    // 4 Sám cô
    let tripleTotal = 0;
    for (const [, list] of groups) {
      if (list.length >= 3) tripleTotal += 1;
    }
    if (tripleTotal >= 4) {
      return { code: 'four_triples', label: 'Tới Trắng — 4 Sám Cô!' };
    }

    // Tứ quý 3 ở ván đầu
    if (opts.isFirstGame && groups.has(0) && groups.get(0).length === 4) {
      return { code: 'first_four_threes', label: 'Tới Trắng — Tứ Quý 3 (ván đầu)!' };
    }

    return null;
  }

  // Chặt chồng: cộng dồn mọi "hàng" (heo, đôi thông, tứ quý) bị đè trong vòng.
  // Chưa chuyển điểm ngay; người bị chặt cuối cùng trả toàn bộ khi vòng khép lại.
  // Gọi TRƯỚC khi thay bài trên bàn. Trả về số điểm đang dồn nếu đã có người bị chặt, ngược lại 0.
  function trackChop(g, seatIndex, isChop) {
    if (!g.tableCombo || g.tableOwner === null) return 0;
    g.chopAccumUnits += chopPenaltyUnits(g.tableCombo);
    // Người về Nhất bằng heo / đôi heo bị chặt thì không bị trừ điểm
    const { type, top } = g.tableCombo;
    const isWinnerTwo =
      (type === 'single' || type === 'pair') && top.rank === 12 && g.finishedOrder[0] === g.tableOwner;
    if (!isWinnerTwo && g.tableOwner !== seatIndex && (isChop || g.chopPayer !== null)) {
      g.chopPayer = g.tableOwner;
      g.lastChopper = seatIndex;
      if (isChop) g.chopChainCount += 1;
    }
    return g.chopPayer !== null ? g.chopAccumUnits : 0;
  }

  // Vòng khép lại (không ai cản) hoặc hết ván: trả điểm một lần
  function settleChop(room) {
    const g = room.game;
    const payer = g.chopPayer !== null && g.chopPayer !== undefined ? room.seats[g.chopPayer] : null;
    const winner = payer ? room.seats[g.lastChopper] : null;
    const points = g.chopAccumUnits;
    if (payer && winner && points > 0) {
      payer.score -= points;
      winner.score += points;
      g.chopSettle = { text: `${payer.name} -${points} điểm, ${winner.name} +${points} điểm`, ts: Date.now() };
    }
    g.chopAccumUnits = 0;
    g.chopPayer = null;
    g.lastChopper = null;
    g.chopChainCount = 0;
  }

  // Hết ván: kèm bài còn lại của (những) người về chót vào kết quả để mọi người xem.
  // Ván có người bị ngộp thì xét bài tất cả những ai còn bài.
  function revealLastHands(room) {
    const results = room.game.results || [];
    const worst = Math.max(...results.map((r) => r.rank));
    const hasNgop = results.some((r) => room.seats[r.seatIndex] && room.seats[r.seatIndex].ngop);
    for (const r of results) {
      const seat = room.seats[r.seatIndex];
      if (seat && (r.rank === worst || (hasNgop && seat.hand.length))) r.cards = seat.hand.slice();
    }
  }

  const comboKey = (combo) => combo.cards.map((c) => c.id).join(',');

  // Ghế còn giữ 4 đôi thông chặt được bài trên bàn mà chưa từ chối bộ bài này (null nếu không có)
  function findCutInSeat(room) {
    const g = room.game;
    if (!g.tableCombo || !room.rules.allowChop) return null;
    for (let step = 1; step <= 4; step++) {
      const i = (g.tableOwner + step) % 4;
      const s = room.seats[i];
      if (!s || i === g.tableOwner || s.ngop || !s.hand.length) continue;
      if (s.cutInDeclined === comboKey(g.tableCombo)) continue;
      if (hasFourPairSeqCutIn(s.hand, g.tableCombo, room.rules)) return i;
    }
    return null;
  }

  // Penalty calculation for leftover special cards ("Thối heo / Thối hàng")
  function calculateLeftoverPenalty(hand) {
    if (!hand || hand.length === 0) return { points: 0, tags: [] };
    const groups = getRankGroups(hand);
    let points = 0;
    const tags = [];

    // Check 4 Đôi Thông / 3 Đôi Thông
    const fourSeq = findConsecutivePairs(groups, 4);
    const threeSeq = findConsecutivePairs(groups, 3);
    if (fourSeq.length > 0) {
      points += 20;
      tags.push('Thối 4 Đôi Thông');
    } else if (threeSeq.length > 0) {
      points += 10;
      tags.push('Thối 3 Đôi Thông');
    }

    // Check Tứ Quý (non-2)
    for (const [rank, list] of groups) {
      if (list.length === 4 && rank !== 12) {
        points += 12;
        tags.push(`Thối Tứ Quý ${RANKS[rank]}`);
      }
    }

    // Check Heo (2)
    if (groups.has(12)) {
      for (const two of groups.get(12)) {
        if (isRedCard(two)) {
          points += 6;
          tags.push(`Thối Heo ${two.suitSymbol}`);
        } else {
          points += 3;
          tags.push(`Thối Heo ${two.suitSymbol}`);
        }
      }
    }

    return { points, tags };
  }

  function chopPenaltyUnits(choppedCombo) {
    if (!choppedCombo) return 0;
    if (choppedCombo.type === 'single' && choppedCombo.top.rank === 12) {
      return isRedCard(choppedCombo.top) ? 6 : 3;
    }
    if (choppedCombo.type === 'pair' && choppedCombo.top.rank === 12) {
      const redCount = choppedCombo.cards.filter(isRedCard).length;
      return redCount === 2 ? 12 : redCount === 1 ? 9 : 6;
    }
    if (choppedCombo.type === 'three_pair_seq') return 10;
    if (choppedCombo.type === 'four_kind') return 12;
    if (choppedCombo.type === 'four_pair_seq') return 20;
    return 0;
  }

  // "Không thể cản": 3 heo; sảnh kết thúc bằng A♥; 2♥ lẻ hoặc đôi heo có 2♥ khi ai cũng còn dưới 4 lá;
  // hoặc bộ bài nhiều lá hơn số bài trên tay của TỪNG người chơi còn bài.
  function isUnstoppable(combo, opponentCounts) {
    if (!combo) return false;
    // 3 heo: không có bộ nào chặt hay đè được
    if (combo.type === 'triple' && combo.top.rank === 12) return true;
    if (combo.type === 'straight' && combo.top.rank === 11 && combo.top.suit === 3) return true;
    const active = (opponentCounts || []).filter((n) => n > 0);
    // 3 đôi thông (6 lá) bị tứ quý chặt, nên chỉ "không thể cản" khi ai cũng còn tối đa 3 lá
    // 2♥ lẻ hoặc đôi có 2♥: tay dưới 4 lá không thể có tứ quý hay đôi thông để chặt
    const isHeartTwo =
      (combo.type === 'single' || combo.type === 'pair') &&
      combo.cards.some((c) => c.rank === 12 && c.suit === 3);
    const limit = isHeartTwo || combo.type === 'three_pair_seq' ? 3 : combo.length - 1;
    return active.length > 0 && active.every((n) => n <= limit);
  }

  // "Không thể cản" theo bài đã ra. played: giá trị các lá A, 2 đã đánh trong ván, gồm cả bộ vừa đánh.
  // Chỉ dựa vào bài công khai, không nhìn bài trên tay ai.
  function isTopByHistory(combo, played, opponentCounts, allowChop) {
    if (!combo) return false;
    const { type, top, topValue, length } = combo;
    if (top.rank < 11 || !['single', 'pair', 'triple', 'straight'].includes(type)) return false;
    const left = (rank) => [0, 1, 2, 3].map((s) => rank * 4 + s).filter((v) => !played.includes(v));
    // Sảnh chỉ bị đè bởi sảnh cùng độ dài kết thúc bằng A chất lớn hơn
    if (type === 'straight') return left(11).every((v) => v < topValue);
    const canBeat = [11, 12].some((r) => {
      const rest = left(r);
      return rest.length >= length && rest.some((v) => v > topValue);
    });
    if (canBeat) return false;
    // Heo lẻ / đôi heo còn bị chặt được nếu có người giữ từ 4 lá
    const choppable = allowChop !== false && top.rank === 12 && type !== 'triple';
    return !choppable || (opponentCounts || []).every((n) => n <= 3);
  }

  function findCardHolder(hands, rank, suit) {
    for (let i = 0; i < hands.length; i++) {
      if (hands[i].some((c) => c.rank === rank && c.suit === suit)) return i;
    }
    return 0;
  }

  function hasFourPairSeqCutIn(hand, tableCombo, options) {
    if (!tableCombo) return false;
    const plays = generateValidPlays(hand, tableCombo, {
      mustInclude3S: false,
      allowChop: options ? options.allowChop !== false : true,
      hasPassedRound: true
    });
    return plays.length > 0;
  }

  // Thời gian sét đánh vỡ bài trên bàn trước khi quân 2 hiện ra
  const CATCH_MS = 1000; // đúng lúc các mảnh vỡ vừa tan, quân 2 xuống ngay

  // Thời gian tia sáng chém đứt bài trước khi bộ chặt hiện ra (đủ cho tiếng kiếm phát hết)
  const CHOP_MS = 1200;

  // Bộ bài mặc định (không do admin phát hành): đánh bài không có hiệu ứng hay âm thanh
  const PLAIN_STYLE_IDS = ['classic', 'moonlit'];

  // Sảnh A đè sảnh: sét đánh nhiều phía, chờ hết đoạn chính của sanha.mp3
  const SANH_A_MS = 2850; // mảnh vỡ bay xong ở 2,8s (effects.js), bài mới rơi xuống sau đó

  // Thời gian phải chờ cảnh phá bài trên bàn: chặt, hoặc dùng 2 / đôi 2 / 3 lá 2 bắt bài; còn lại là 0
  function catchDelay(tableCombo, combo) {
    if (!tableCombo) return 0;
    if (canBeatCombo(combo, tableCombo).isChop) return CHOP_MS;
    // Sảnh A đè sảnh, và 3 lá A đè xám cô khác: cùng cảnh sét đánh
    const aceOver = (type) => combo.type === type && tableCombo.type === type && combo.top.rank === 11;
    if (aceOver('straight') || aceOver('triple')) return SANH_A_MS;
    return combo.cards.length <= 3 && combo.cards.every(isTwoCard) ? CATCH_MS : 0;
  }

  // Thời gian (ms) để hiệu ứng của bộ bài chạy xong; máy chờ hết mới đánh tiếp
  function effectDuration(combo) {
    const hasPicture = combo.cards.some((c) => c.rank >= 8 && c.rank < 12); // J, Q, K, A
    if (hasPicture) return 2600;
    return ['three_pair_seq', 'four_kind', 'four_pair_seq'].includes(combo.type) ? 1500 : 0;
  }

  return {
    RANKS,
    RANK_KEYS,
    SUITS,
    SUIT_SYMBOLS,
    SUIT_NAMES_VI,
    COMBO_LABELS,
    cardValue,
    createCard,
    createDeck,
    shuffleDeck,
    effectDuration,
    CATCH_MS,
    PLAIN_STYLE_IDS,
    catchDelay,
    sortByValue,
    sortByGroup,
    findBombCardIds,
    isTwoCard,
    isRedCard,
    isThreeOfSpades,
    identifyCombo,
    canBeatCombo,
    validatePlay,
    generateValidPlays,
    checkInstantWin,
    calculateLeftoverPenalty,
    chopPenaltyUnits,
    trackChop,
    revealLastHands,
    comboKey,
    findCutInSeat,
    settleChop,
    isUnstoppable,
    isTopByHistory,
    findCardHolder,
    hasFourPairSeqCutIn
  };
});
