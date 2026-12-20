const Chess = (() => {
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const F = 'abcdefgh';
  const col = p => (p === p.toUpperCase() ? 'w' : 'b');
  const sq = (f, r) => r * 8 + f;
  const name = s => F[s % 8] + ((s >> 3) + 1);
  const fromName = n => sq(F.indexOf(n[0]), +n[1] - 1);
  const N = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];
  const K = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  const ROOK = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const BISH = [[1, 1], [1, -1], [-1, 1], [-1, -1]];

  class Game {
    constructor(fen) { this.load(fen || START); }
    load(fen) {
      const [b, t, c, e, h, f] = fen.trim().split(/\s+/);
      this.b = Array(64).fill(null);
      let r = 7, fi = 0;
      for (const ch of b) {
        if (ch === '/') { r--; fi = 0; }
        else if (/\d/.test(ch)) fi += +ch;
        else { this.b[sq(fi, r)] = ch; fi++; }
      }
      this.turn = t || 'w';
      this.castle = !c || c === '-' ? '' : c;
      this.ep = !e || e === '-' ? -1 : fromName(e);
      this.half = +h || 0; this.full = +f || 1;
      this.hist = []; this.moves = [];
    }
    fen() {
      let s = '';
      for (let r = 7; r >= 0; r--) {
        let n = 0;
        for (let f = 0; f < 8; f++) {
          const p = this.b[sq(f, r)];
          if (!p) n++; else { if (n) { s += n; n = 0; } s += p; }
        }
        if (n) s += n;
        if (r) s += '/';
      }
      return `${s} ${this.turn} ${this.castle || '-'} ${this.ep < 0 ? '-' : name(this.ep)} ${this.half} ${this.full}`;
    }
    king(c) { return this.b.findIndex(p => p === (c === 'w' ? 'K' : 'k')); }
    attacked(s, by) {
      const b = this.b, f = s % 8, r = s >> 3;
      const at = (df, dr) => { const f2 = f + df, r2 = r + dr; return f2 >= 0 && f2 < 8 && r2 >= 0 && r2 < 8 ? b[sq(f2, r2)] : undefined; };
      const pd = by === 'w' ? -1 : 1, P = by === 'w' ? 'P' : 'p';
      if (at(-1, pd) === P || at(1, pd) === P) return true;
      const Nn = by === 'w' ? 'N' : 'n', Kk = by === 'w' ? 'K' : 'k';
      for (const [df, dr] of N) if (at(df, dr) === Nn) return true;
      for (const [df, dr] of K) if (at(df, dr) === Kk) return true;
      const slide = (dirs, types) => {
        for (const [df, dr] of dirs) {
          let f2 = f + df, r2 = r + dr;
          while (f2 >= 0 && f2 < 8 && r2 >= 0 && r2 < 8) {
            const p = b[sq(f2, r2)];
            if (p) { if (col(p) === by && types.includes(p.toLowerCase())) return true; break; }
            f2 += df; r2 += dr;
          }
        }
        return false;
      };
      return slide(ROOK, 'rq') || slide(BISH, 'bq');
    }
    inCheck(c) { c = c || this.turn; return this.attacked(this.king(c), c === 'w' ? 'b' : 'w'); }
    pseudo() {
      const M = [], b = this.b, us = this.turn, them = us === 'w' ? 'b' : 'w';
      for (let s = 0; s < 64; s++) {
        const p = b[s];
        if (!p || col(p) !== us) continue;
        const t = p.toLowerCase(), f = s % 8, r = s >> 3;
        if (t === 'p') {
          const d = us === 'w' ? 1 : -1, start = us === 'w' ? 1 : 6, last = us === 'w' ? 7 : 0, r1 = r + d;
          const add = (to, cap, ep) => {
            if (r1 === last) for (const pr of 'qrbn') M.push({ from: s, to, p, cap, promo: pr });
            else M.push({ from: s, to, p, cap, ep });
          };
          if (r1 < 0 || r1 > 7) continue;
          if (!b[sq(f, r1)]) {
            add(sq(f, r1));
            if (r === start && !b[sq(f, r + 2 * d)]) M.push({ from: s, to: sq(f, r + 2 * d), p, dbl: 1 });
          }
          for (const df of [-1, 1]) {
            const f2 = f + df;
            if (f2 < 0 || f2 > 7) continue;
            const s2 = sq(f2, r1);
            if (b[s2] && col(b[s2]) === them) add(s2, b[s2]);
            else if (s2 === this.ep) add(s2, us === 'w' ? 'p' : 'P', 1);
          }
        } else if (t === 'n' || t === 'k') {
          for (const [df, dr] of t === 'n' ? N : K) {
            const f2 = f + df, r2 = r + dr;
            if (f2 < 0 || f2 > 7 || r2 < 0 || r2 > 7) continue;
            const s2 = sq(f2, r2), q = b[s2];
            if (!q || col(q) === them) M.push({ from: s, to: s2, p, cap: q || undefined });
          }
          if (t === 'k') {
            const home = us === 'w' ? 4 : 60, rights = us === 'w' ? 'KQ' : 'kq';
            if (s === home && !this.attacked(s, them)) {
              if (this.castle.includes(rights[0]) && !b[s + 1] && !b[s + 2] && b[s + 3] === (us === 'w' ? 'R' : 'r') &&
                !this.attacked(s + 1, them) && !this.attacked(s + 2, them)) M.push({ from: s, to: s + 2, p, castle: 'k' });
              if (this.castle.includes(rights[1]) && !b[s - 1] && !b[s - 2] && !b[s - 3] && b[s - 4] === (us === 'w' ? 'R' : 'r') &&
                !this.attacked(s - 1, them) && !this.attacked(s - 2, them)) M.push({ from: s, to: s - 2, p, castle: 'q' });
            }
          }
        } else {
          const dirs = t === 'r' ? ROOK : t === 'b' ? BISH : ROOK.concat(BISH);
          for (const [df, dr] of dirs) {
            let f2 = f + df, r2 = r + dr;
            while (f2 >= 0 && f2 < 8 && r2 >= 0 && r2 < 8) {
              const s2 = sq(f2, r2), q = b[s2];
              if (!q) M.push({ from: s, to: s2, p });
              else { if (col(q) === them) M.push({ from: s, to: s2, p, cap: q }); break; }
              f2 += df; r2 += dr;
            }
          }
        }
      }
      return M;
    }
    make(m) {
      const b = this.b, us = this.turn;
      this.hist.push({ b: b.slice(), turn: us, castle: this.castle, ep: this.ep, half: this.half, full: this.full });
      b[m.to] = m.promo ? (us === 'w' ? m.promo.toUpperCase() : m.promo) : m.p;
      b[m.from] = null;
      if (m.ep) b[m.to + (us === 'w' ? -8 : 8)] = null;
      if (m.castle === 'k') { b[m.to - 1] = b[m.to + 1]; b[m.to + 1] = null; }
      if (m.castle === 'q') { b[m.to + 1] = b[m.to - 2]; b[m.to - 2] = null; }
      let c = this.castle;
      if (m.p === 'K') c = c.replace(/[KQ]/g, '');
      if (m.p === 'k') c = c.replace(/[kq]/g, '');
      for (const [s, ch] of [[0, 'Q'], [7, 'K'], [56, 'q'], [63, 'k']]) if (m.from === s || m.to === s) c = c.replace(ch, '');
      this.castle = c;
      this.ep = m.dbl ? (m.from + m.to) / 2 : -1;
      this.half = m.p.toLowerCase() === 'p' || m.cap ? 0 : this.half + 1;
      if (us === 'b') this.full++;
      this.turn = us === 'w' ? 'b' : 'w';
    }
    undo() {
      const h = this.hist.pop();
      if (!h) return;
      Object.assign(this, h);
      this.moves.pop();
    }
    legal() {
      const us = this.turn, out = [];
      for (const m of this.pseudo()) {
        this.make(m);
        if (!this.attacked(this.king(us), this.turn)) out.push(m);
        const h = this.hist.pop(); Object.assign(this, h);
      }
      return out;
    }
    san(m, all) {
      let s;
      if (m.castle) s = m.castle === 'k' ? 'O-O' : 'O-O-O';
      else {
        const t = m.p.toLowerCase();
        if (t === 'p') {
          s = (m.cap ? F[m.from % 8] + 'x' : '') + name(m.to) + (m.promo ? '=' + m.promo.toUpperCase() : '');
        } else {
          const others = (all || this.legal()).filter(o => o.p === m.p && o.to === m.to && o.from !== m.from);
          let d = '';
          if (others.length) {
            if (others.every(o => o.from % 8 !== m.from % 8)) d = F[m.from % 8];
            else if (others.every(o => o.from >> 3 !== m.from >> 3)) d = String((m.from >> 3) + 1);
            else d = name(m.from);
          }
          s = t.toUpperCase() + d + (m.cap ? 'x' : '') + name(m.to);
        }
      }
      this.make(m);
      if (this.inCheck()) s += this.legal().length ? '+' : '#';
      const h = this.hist.pop(); Object.assign(this, h);
      return s;
    }
    find(text) {
      const clean = text.replace(/[+#!?]/g, '').replace(/0/g, 'O');
      const all = this.legal();
      return all.find(m => this.san(m, all).replace(/[+#]/g, '') === clean) || null;
    }
    play(m) {
      if (typeof m === 'string') { const f = this.find(m); if (!f) return null; m = f; }
      const s = this.san(m);
      this.make(m);
      this.moves.push(s);
      return s;
    }
    isMate() { return this.inCheck() && !this.legal().length; }
    piece(s) { return this.b[s]; }
  }

  // ---- Evaluation: material + capture search, shared by the nightly script and the page ----
  const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  const MATE = 100;
  Game.prototype.push = function (m) { this.make(m); };
  Game.prototype.pop = function () { Object.assign(this, this.hist.pop()); };
  Game.prototype.material = function () {
    let s = 0;
    for (const p of this.b) if (p) { const v = VAL[p.toLowerCase()]; s += p === p.toUpperCase() ? v : -v; }
    return s;
  };
  // Quiescence: side-to-move value, resolving captures (and check evasions).
  Game.prototype.qs = function (alpha, beta, d) {
    const us = this.turn, inC = this.inCheck();
    const stand = (us === 'w' ? 1 : -1) * this.material();
    if (!inC) {
      if (stand >= beta) return stand;
      if (stand > alpha) alpha = stand;
      if (d <= 0) return alpha;
    } else if (d <= -3) return stand;
    let ms = inC ? this.legal() : this.pseudo().filter(m => m.cap || m.promo === 'q');
    if (inC && !ms.length) return -MATE;
    ms.sort((a, b) => ((b.cap ? VAL[b.cap.toLowerCase()] : 0) * 10 - VAL[b.p.toLowerCase()]) - ((a.cap ? VAL[a.cap.toLowerCase()] : 0) * 10 - VAL[a.p.toLowerCase()]));
    let best = inC ? -Infinity : alpha;
    for (const m of ms) {
      this.make(m);
      if (!inC && this.attacked(this.king(us), this.turn)) { this.pop(); continue; }
      const v = -this.qs(-beta, -Math.max(alpha, best), d - 1);
      this.pop();
      if (v >= beta) return v;
      if (v > best) best = v;
    }
    return best;
  };
  // Value of a move for the side making it: mate = 100, else the opponent's best reply then captures resolved.
  Game.prototype.moveValue = function (m) {
    this.make(m);
    let v;
    const replies = this.legal();
    if (!replies.length) v = this.inCheck() ? MATE : 0;
    else v = -this.best(replies).value;
    this.pop();
    return v;
  };
  // Best 1-ply value for the side to move, each move followed by a capture search.
  Game.prototype.best = function (moves) {
    moves = moves || this.legal();
    let value = -Infinity, move = null;
    for (const m of moves) {
      this.make(m);
      let v;
      if (this.inCheck() && !this.legal().length) v = MATE;
      else v = -this.qs(-Infinity, Infinity, 6);
      this.pop();
      if (v > value) { value = v; move = m; }
    }
    if (!moves.length) value = this.inCheck() ? -MATE : 0;
    return { value, move };
  };
  // Does the piece on `from` attack square `to`?
  Game.prototype.hits = function (from, to) {
    const p = this.b[from]; if (!p) return false;
    const t = p.toLowerCase(), df = (to % 8) - (from % 8), dr = (to >> 3) - (from >> 3);
    const adf = Math.abs(df), adr = Math.abs(dr);
    if (t === 'n') return (adf === 1 && adr === 2) || (adf === 2 && adr === 1);
    if (t === 'k') return Math.max(adf, adr) === 1;
    if (t === 'p') return adf === 1 && dr === (p === 'P' ? 1 : -1);
    const line = (df === 0 || dr === 0), diag = adf === adr;
    if ((t === 'r' && !line) || (t === 'b' && !diag) || (t === 'q' && !line && !diag) || (!df && !dr)) return false;
    const sf = Math.sign(df), sr = Math.sign(dr);
    let f = (from % 8) + sf, r = (from >> 3) + sr;
    while (f !== to % 8 || r !== to >> 3) { if (this.b[r * 8 + f]) return false; f += sf; r += sr; }
    return true;
  };
  Game.VAL = VAL; Game.MATE = MATE;
  return { Game, START, name, fromName };
})();
if (typeof module !== 'undefined') module.exports = Chess;
