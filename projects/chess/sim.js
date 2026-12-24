// Simulator: play a full game, without a clock, against a human-like opponent,
// with Stockfish feedback on every move. Uses engine.js (rules) and the board
// widget from index.html (window.ChessUI); Stockfish runs in a Web Worker.
(() => {
  const { Board, esc } = window.ChessUI;
  const $ = id => document.getElementById(id);
  const SF = 'stockfish/stockfish-19-lite-single.js';
  const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
  const KEY = 'sim-v1';
  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
    del(k) { try { localStorage.removeItem(k); } catch (e) {} }
  };
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  /* ---------- Stockfish wrapper ---------- */
  class Engine {
    constructor() { this.w = null; this.queue = Promise.resolve(); this.fns = []; this.ready = null; }
    start() {
      if (this.ready) return this.ready;
      this.ready = new Promise((resolve, reject) => {
        try { this.w = new Worker(SF); } catch (e) { reject(e); return; }
        this.w.onmessage = e => { const l = String(e.data); for (const f of this.fns.slice()) f(l); };
        this.w.onerror = e => reject(e);
        this.until(['uci'], 'uciok').then(() => this.until(['setoption name Hash value 32', 'isready'], 'readyok')).then(resolve, reject);
      });
      return this.ready;
    }
    until(cmds, token) {
      return new Promise(res => {
        const f = l => { if (l.startsWith(token)) { this.fns = this.fns.filter(x => x !== f); res(l); } };
        this.fns.push(f);
        cmds.forEach(c => this.w.postMessage(c));
      });
    }
    // Returns the principal variations, best first, scores from the side to move.
    analyse(fen, { depth = 12, multipv = 1, searchmoves = null } = {}) {
      const job = async () => {
        await this.start();
        return new Promise(res => {
          const lines = {};
          const f = l => {
            if (l.startsWith('info') && l.includes(' pv ')) {
              const sc = l.match(/ score (cp|mate) (-?\d+)/); if (!sc) return;
              const k = +((l.match(/ multipv (\d+)/) || [0, 1])[1]);
              lines[k] = { cp: sc[1] === 'cp' ? +sc[2] : null, mate: sc[1] === 'mate' ? +sc[2] : null, pv: l.split(' pv ')[1].trim().split(/\s+/) };
            } else if (l.startsWith('bestmove')) {
              this.fns = this.fns.filter(x => x !== f);
              res(Object.keys(lines).sort((a, b) => a - b).map(k => lines[k]));
            }
          };
          this.fns.push(f);
          this.w.postMessage('setoption name MultiPV value ' + multipv);
          this.w.postMessage('position fen ' + fen);
          this.w.postMessage('go depth ' + depth + (searchmoves ? ' searchmoves ' + searchmoves : ''));
        });
      };
      const p = this.queue.then(job, job);
      this.queue = p.catch(() => {});
      return p;
    }
  }
  const eng = new Engine();

  /* ---------- helpers ---------- */
  const val = l => l.mate !== null ? (l.mate > 0 ? 10000 - l.mate * 10 : -10000 - l.mate * 10) : l.cp;
  const win = v => v >= 9000 ? 100 : v <= -9000 ? 0 : 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * Math.max(-1500, Math.min(1500, v)))) - 1);
  const fmt = v => Math.abs(v) >= 9000 ? (v > 0 ? 'mate in ' : 'mated in ') + Math.ceil((10000 - Math.abs(v)) / 10) : (v > 0 ? '+' : '') + (v / 100).toFixed(1);
  const uci = m => Chess.name(m.from) + Chess.name(m.to) + (m.promo || '');
  const fromUci = (g, u) => g.legal().find(m => uci(m) === u || (u.length === 4 && !m.promo && uci(m) === u)) || null;
  const LABELS = [['Best', 'best'], ['Excellent', 'good'], ['Good', 'good'], ['Inaccuracy', 'inacc'], ['Mistake', 'mist'], ['Blunder', 'blun']];
  function label(isBest, drop) {
    if (isBest) return LABELS[0];
    if (drop < 2) return LABELS[1];
    if (drop < 5) return LABELS[2];
    if (drop < 10) return LABELS[3];
    if (drop < 15) return LABELS[4];
    return LABELS[5];
  }
  const accuracy = drop => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * drop) - 3.1669));
  function describe(g, m) {           // "Nxe5 (takes the knight)" style phrase for a move in position g
    const s = g.san(m);
    if (m.cap) return `${s}, taking the ${NAME[m.cap.toLowerCase()]} on ${Chess.name(m.to)}`;
    if (m.promo) return `${s}, making a new queen`;
    return s;
  }
  function pvSans(fen, pv, n) {
    const g = new Chess.Game(fen), out = [];
    for (const u of pv.slice(0, n)) { const m = fromUci(g, u); if (!m) break; out.push({ text: describe(g, m), san: g.san(m) }); g.play(m); }
    return out;
  }

  /* ---------- state ---------- */
  let S = null;            // current game
  let pre = null;          // promise of analysis for the user's current position
  let tok = 0;             // cancels stale async work
  let defaultElo = 600;
  const sb = Board($('sb'), onUserMove);

  function blank(color, elo) {
    return { color, elo, auto: $('sAuto').checked, moves: [], recs: [], first: {}, firstDrop: {}, chart: [{ ply: 0, w: 50 }], over: null, phase: 'idle', pending: null };
  }
  function game() { const g = new Chess.Game(); for (const u of S.moves) g.play(fromUci(g, u)); return g; }
  let G = new Chess.Game();
  const save = () => store.set(KEY, { ...S, pending: null });
  const say = (t, c) => { const el = $('sMsg'); el.className = 'msg' + (c ? ' ' + c : ''); el.innerHTML = t; };
  const buttons = on => { for (const [id, v] of Object.entries(on)) $(id).disabled = !v; };

  /* ---------- rendering ---------- */
  function renderBar(wUser) {
    const w = Math.round(wUser);
    $('sWinFill').style.width = w + '%';
    $('sWinTxt').textContent = `Winning chances for titan164 (${S.color === 'w' ? 'White' : 'Black'}): ${w}%`;
  }
  function renderMoves() {
    const g = new Chess.Game(), rows = [];
    let cur = null;
    S.moves.forEach((u, i) => {
      const m = fromUci(g, u), san = g.san(m); g.play(m);
      if (i % 2 === 0) { cur = { n: i / 2 + 1, w: san, b: '', note: '' }; rows.push(cur); } else cur.b = san;
      const r = S.recs.find(x => x.ply === i);
      if (r) cur.note += `<span class="lbl ${r.cls}">${r.label}</span>${r.label === 'Best' ? '' : ` <span class="small">best ${esc(r.bestSan)}</span>`}${S.first[i] && S.first[i] !== r.label ? ` <span class="small">(first try: ${S.first[i]})</span>` : ''} `;
    });
    $('sMoves').innerHTML = rows.length ? `<table><tr><th class="n">#</th><th>White</th><th>Black</th><th>Your move</th></tr>${rows.map(r => `<tr><td class="n">${r.n}.</td><td>${esc(r.w)}</td><td>${esc(r.b)}</td><td>${r.note}</td></tr>`).join('')}</table>` : '';
    $('sMoves').scrollTop = 1e6;
  }
  function renderChart() {
    const svg = $('sChart'), pts = S.chart;
    const W = svg.clientWidth || 400, H = 120, n = Math.max(10, pts[pts.length - 1].ply);
    const x = p => 4 + p / n * (W - 8), y = w => 6 + (100 - w) / 100 * (H - 12);
    const path = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.ply).toFixed(1)},${y(p.w).toFixed(1)}`).join('');
    const dots = S.recs.filter(r => ['Inaccuracy', 'Mistake', 'Blunder'].includes(r.label)).map(r => {
      const p = pts.find(q => q.ply === r.ply + 1); if (!p) return '';
      return `<circle cx="${x(p.ply).toFixed(1)}" cy="${y(p.w).toFixed(1)}" r="4" fill="${r.label === 'Blunder' ? '#cc0000' : r.label === 'Mistake' ? '#e07000' : '#c9a400'}"><title>${esc(r.san)}: ${r.label}</title></circle>`;
    }).join('');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = `<rect x="0" y="0" width="${W}" height="${y(50)}" fill="#f4f4f4"/><line x1="0" x2="${W}" y1="${y(50)}" y2="${y(50)}" stroke="#999" stroke-dasharray="3 3"/>` +
      `<text x="4" y="14" font-size="11" fill="#444">winning</text><text x="4" y="${H - 4}" font-size="11" fill="#444">losing</text>` +
      `<path d="${path}" fill="none" stroke="#0000ee" stroke-width="1.5"/>${dots}`;
  }
  function status() {
    const opp = `opponent rated about ${S.elo}`;
    $('sStatus').textContent = S.over ? `Game over \u00b7 ${opp}` : `Playing ${S.color === 'w' ? 'White' : 'Black'} vs ${opp} \u00b7 move ${Math.floor(S.moves.length / 2) + 1}`;
  }
  function renderAll() { G = game(); sb.set(G, S.color === 'b'); status(); renderMoves(); renderChart(); renderBar(S.chart[S.chart.length - 1].w); }

  /* ---------- game end ---------- */
  function ending(g) {
    const keyOf = f => f.split(' ').slice(0, 4).join(' ');
    if (!g.legal().length) return g.inCheck() ? (g.turn === S.color ? 'lost' : 'won') : 'stalemate';
    if (g.half >= 100) return '50-move rule';
    const counts = {}, h = new Chess.Game();
    counts[keyOf(h.fen())] = 1;
    for (const u of S.moves) { h.play(fromUci(h, u)); const k = keyOf(h.fen()); counts[k] = (counts[k] || 0) + 1; if (counts[k] >= 3) return 'repetition'; }
    const pcs = g.b.filter(p => p && p.toLowerCase() !== 'k');
    if (!pcs.length || (pcs.length === 1 && 'nb'.includes(pcs[0].toLowerCase()))) return 'insufficient material';
    return null;
  }
  function finish(result) {
    S.over = result; S.phase = 'over'; tok++;
    sb.lock(true); save(); status();
    const firsts = S.recs.map(r => S.first[r.ply] || r.label);
    const count = l => firsts.filter(x => x === l).length;
    const acc = S.recs.length ? Math.round(S.recs.reduce((a, r) => a + accuracy(S.firstDrop?.[r.ply] ?? r.drop), 0) / S.recs.length) : 0;
    const retries = Object.keys(S.first).length;
    const head = result === 'won' ? 'Checkmate. titan164 wins.' : result === 'lost' ? 'Checkmated. The opponent wins.' : result === 'resigned' ? 'Resigned.' : `Draw by ${result}.`;
    say(`<b>${head}</b> First-try accuracy ${acc}%. ${retries ? `${retries} move${retries > 1 ? 's' : ''} retried.` : ''}`, result === 'won' ? 'ok' : '');
    $('sSummary').innerHTML = `<h3>Game summary</h3><table><tr><th>First try</th><th class="n">Moves</th></tr>${LABELS.map(([l]) => `<tr><td><span class="lbl ${LABELS.find(x => x[0] === l)[1]}">${l}</span></td><td class="n">${count(l)}</td></tr>`).join('')}</table><p class="small">Accuracy uses the same formula as Lichess (from the drop in winning chances on each move), counting each move's first try.</p>`;
    buttons({ sHint: false, sBest: false, sRetry: false, sCont: false, sResign: false });
  }

  /* ---------- flow ---------- */
  async function userTurn(msg) {
    const t = ++tok;
    S.phase = 'user'; S.pending = null; save();
    G = game(); sb.set(G, S.color === 'b');
    const end = ending(G); if (end) return finish(end);
    const fen = G.fen();
    pre = eng.analyse(fen, { depth: 14, multipv: 3 }).then(lines => ({ fen, lines }));
    sb.lock(false);
    buttons({ sHint: true, sBest: false, sRetry: false, sCont: false, sResign: true });
    status();
    if (msg) say(msg);
    const p = await pre; if (t !== tok) return;
    const w = win(val(p.lines[0]));
    const last = S.chart[S.chart.length - 1];
    if (last.ply !== S.moves.length) S.chart.push({ ply: S.moves.length, w }); else last.w = w;
    renderBar(w); renderChart(); save();
  }

  async function onUserMove(m) {
    if (S.phase !== 'user') return;
    const t = ++tok;
    sb.lock(true);
    buttons({ sHint: false, sBest: false, sRetry: false, sCont: false, sResign: false });
    say('Checking the move\u2026');
    const before = G.fen(), u = uci(m), san = G.san(m), ply = S.moves.length;
    const p = await pre;
    if (t !== tok) return;
    const best = p.lines[0], bestV = val(best);
    let line = p.lines.find(l => l.pv[0] === u);
    if (!line) line = (await eng.analyse(before, { depth: 14, multipv: 1, searchmoves: u }))[0];
    if (t !== tok) return;
    const userV = val(line), isBest = best.pv[0] === u || userV >= bestV;
    const wBefore = win(bestV), wAfter = win(userV), drop = Math.max(0, wBefore - wAfter);
    const [lab, cls] = label(isBest, drop);
    const bm = fromUci(new Chess.Game(before), best.pv[0]);
    const bestSan = bm ? new Chess.Game(before).san(bm) : best.pv[0];
    const rec = { ply, san, uci: u, label: lab, cls, drop: +drop.toFixed(1), bestSan, bestUci: best.pv[0], bestV, userV, before };
    S.recs = S.recs.filter(r => r.ply !== ply); S.recs.push(rec);
    S.moves.push(u);
    G = game(); sb.set(G); sb.last(m); sb.draw();
    S.chart = S.chart.filter(q => q.ply <= ply); S.chart.push({ ply: ply + 1, w: wAfter });
    renderMoves(); renderChart(); renderBar(wAfter); status();

    // Explanation
    let txt = `<span class="lbl ${cls}">${lab}</span> <b>${esc(san)}</b>. Winning chances ${Math.round(wBefore)}% \u2192 ${Math.round(wAfter)}% (eval ${fmt(userV)}).`;
    if (!isBest) {
      const bestLine = pvSans(before, best.pv, 1)[0];
      txt += `<br>Best was <b>${esc(bestLine ? bestLine.text : bestSan)}</b> (${fmt(bestV)}${bestV >= 9000 ? '' : ''}).`;
      const reply = pvSans(before, line.pv, 3);
      if (drop >= 5 && reply[1]) {
        txt += userV <= -9000 ? ` After ${esc(san)}, the opponent has a forced mate starting with <b>${esc(reply[1].san)}</b>.` : ` After ${esc(san)}, the strongest reply is <b>${esc(reply[1].text)}</b>.`;
      }
      if (p.lines[1] && !isBest) {
        const alts = p.lines.slice(0, 3).map(l => { const s = pvSans(before, l.pv, 1)[0]; return s ? `${s.san} (${fmt(val(l))})` : ''; }).filter(Boolean);
        txt += `<br><span class="small">Engine's top moves: ${esc(alts.join(', '))}</span>`;
      }
    } else if (lab === 'Best') txt += ' That is the engine\u2019s top choice.';
    const end = ending(G);
    S.phase = 'judged'; S.pending = null; save();
    if (end) { say(txt); return finish(end); }
    const good = drop < 5;
    if (S.auto && good) {
      say(txt + '<br><span class="small">Opponent is thinking\u2026</span>', 'ok');
      await sleep(900); if (t !== tok) return;
      return oppTurn();
    }
    say(txt + '<br>Retry the move, look at the best move, or continue.', good ? 'ok' : 'no');
    buttons({ sHint: false, sBest: !isBest, sRetry: true, sCont: true, sResign: true });
  }

  function retry() {
    if (S.phase !== 'judged') return;
    const rec = S.recs[S.recs.length - 1];
    if (S.first[rec.ply] === undefined) { S.first[rec.ply] = rec.label; S.firstDrop[rec.ply] = rec.drop; }
    S.moves.pop();
    S.chart = S.chart.filter(q => q.ply <= rec.ply);
    tok++;
    G = game(); sb.set(G, S.color === 'b');
    S.phase = 'user'; save();
    renderMoves(); renderChart(); renderBar(S.chart[S.chart.length - 1].w);
    sb.lock(false);
    buttons({ sHint: true, sBest: false, sRetry: false, sCont: false, sResign: true });
    say(`Try again. ${esc(rec.san)} was ${rec.label === 'Best' ? 'the best move' : 'rated ' + rec.label.toLowerCase()}. Hint shows which piece the engine would move.`);
  }

  function showBest() {
    const rec = S.recs[S.recs.length - 1]; if (!rec) return;
    const g = new Chess.Game(rec.before), m = fromUci(g, rec.bestUci); if (!m) return;
    sb.mark(m.from, 'best'); sb.mark(m.to, 'best');
    say($('sMsg').innerHTML.replace('<br>Retry the move, look at the best move, or continue.', '') + `<br>The best move, <b>${esc(rec.bestSan)}</b>, is outlined in green. Retry to play it, or continue.`, $('sMsg').className.replace('msg', '').trim());
  }

  async function hint() {
    if (S.phase !== 'user' || !pre) return;
    const t = tok;
    const p = await pre; if (t !== tok) return;
    const m = fromUci(G, p.lines[0].pv[0]); if (!m) return;
    sb.mark(m.from, 'hint');
    say(`Hint: the best move is made by the <b>${NAME[m.p.toLowerCase()]}</b> on ${Chess.name(m.from)}.`);
  }

  // Human-like move choice: Stockfish shortlists moves; the choice is noisy by rating.
  async function oppTurn() {
    const t = ++tok;
    S.phase = 'opp'; save();
    sb.lock(true);
    buttons({ sHint: false, sBest: false, sRetry: false, sCont: false, sResign: true });
    status();
    const g = game(), fen = g.fen(), elo = S.elo, started = Date.now();
    if (ending(g)) return finish(ending(g));
    const depth = elo < 600 ? 6 : elo < 900 ? 8 : elo < 1200 ? 10 : 12;
    const lines = await eng.analyse(fen, { depth, multipv: 8 });
    if (t !== tok) return;
    const cands = lines.map(l => ({ m: fromUci(g, l.pv[0]), v: val(l) })).filter(c => c.m);
    const T = Math.max(50, Math.min(260, 300 - 0.2 * elo));
    const pBlunder = Math.max(0.02, Math.min(0.12, 0.16 - 0.00012 * elo));
    const prevG = new Chess.Game(); let prev = null;
    for (const u of S.moves) { prev = fromUci(prevG, u); prevG.play(prev); }
    let pick = null;
    if (cands[0].v >= 9980 && Math.random() < Math.min(0.97, 0.7 + 0.00025 * elo)) pick = cands[0].m;
    else if (Math.random() < pBlunder) {
      const pool = g.legal().filter(m => !cands.some(c => c.m === m || uci(c.m) === uci(m)))
        .map(m => ({ m, w: (m.cap ? 3 : 1) * (g.san(m).includes('+') ? 2 : 1) }))
        .filter(x => g.moveValue(x.m) >= -3.5);
      if (pool.length) {
        let r = Math.random() * pool.reduce((a, x) => a + x.w, 0);
        for (const x of pool) { r -= x.w; if (r <= 0) { pick = x.m; break; } }
      }
    }
    if (!pick) {
      const best = cands[0].v;
      const ws = cands.map(c => {
        let w = Math.exp(-(best - c.v) / T);
        if (prev && prev.cap && c.m.to === prev.to && c.m.cap) w *= 3;      // people recapture
        return w;
      });
      let r = Math.random() * ws.reduce((a, b) => a + b, 0);
      pick = cands[cands.length - 1].m;
      for (let i = 0; i < cands.length; i++) { r -= ws[i]; if (r <= 0) { pick = cands[i].m; break; } }
    }
    const wait = 700 + Math.random() * 900 - (Date.now() - started);
    if (wait > 0) await sleep(wait);
    if (t !== tok) return;
    const san = g.san(pick);
    S.moves.push(uci(pick));
    G = game(); sb.set(G); sb.last(pick); sb.draw();
    renderMoves();
    userTurn(`Opponent played <b>${esc(san)}</b>. Your move.`);
  }

  function newGame() {
    tok++;
    const c = $('sColor').value, color = c === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : c;
    S = blank(color, +$('sElo').value);
    $('sSummary').innerHTML = '';
    renderAll();
    say('Starting the engine\u2026');
    eng.start().then(() => (color === 'w' ? userTurn('You are White. Your move.') : oppTurn())).catch(() => say('The engine could not start in this browser. Try a recent Chrome, Firefox, Safari or Edge.', 'no'));
  }

  function resume() {
    renderAll();
    if (S.over) { finish(S.over); return; }
    say('Starting the engine\u2026');
    eng.start().then(() => {
      if (S.phase === 'judged') {
        const rec = S.recs[S.recs.length - 1];
        say(`Last move: <span class="lbl ${rec.cls}">${rec.label}</span> <b>${esc(rec.san)}</b>. Retry it or continue.`);
        sb.lock(true);
        buttons({ sHint: false, sBest: rec.label !== 'Best', sRetry: true, sCont: true, sResign: true });
        S.phase = 'judged';
      } else if (G.turn === S.color) userTurn('Your move.'); else oppTurn();
    }).catch(() => say('The engine could not start in this browser.', 'no'));
  }

  /* ---------- controls ---------- */
  $('sNew').onclick = () => { if (S && !S.over && S.moves.length && !$('sNew').dataset.sure) { $('sNew').dataset.sure = '1'; $('sNew').textContent = 'Start over? Click again'; setTimeout(() => { delete $('sNew').dataset.sure; $('sNew').textContent = 'New game'; }, 3000); return; } delete $('sNew').dataset.sure; $('sNew').textContent = 'New game'; newGame(); };
  $('sRetry').onclick = retry;
  $('sCont').onclick = () => { if (S && S.phase === 'judged') oppTurn(); };
  $('sBest').onclick = showBest;
  $('sHint').onclick = hint;
  $('sResign').onclick = () => { if (S && !S.over) { $('sResign').dataset.sure ? (delete $('sResign').dataset.sure, $('sResign').textContent = 'Resign', finish('resigned')) : ($('sResign').dataset.sure = '1', $('sResign').textContent = 'Really resign?', setTimeout(() => { delete $('sResign').dataset.sure; $('sResign').textContent = 'Resign'; }, 3000)); } };
  $('sAuto').onchange = () => { if (S) { S.auto = $('sAuto').checked; save(); } store.set('sim-auto', $('sAuto').checked); };
  $('sElo').oninput = () => { $('sEloOut').textContent = $('sElo').value; store.set('sim-elo', +$('sElo').value); };
  $('sColor').onchange = () => store.set('sim-color', $('sColor').value);
  addEventListener('resize', () => S && renderChart());

  // Defaults: opponent about 100 points above the latest rapid rating.
  function init(latest) {
    if (latest) defaultElo = Math.max(400, Math.min(1600, Math.round((latest + 100) / 50) * 50));
    $('sElo').value = store.get('sim-elo', defaultElo);
    $('sEloOut').textContent = $('sElo').value;
    $('sColor').value = store.get('sim-color', 'w');
    $('sAuto').checked = store.get('sim-auto', true);
    $('sEloNote').textContent = latest ? `Suggested: ${defaultElo}, about 100 above the latest rapid rating (${latest}).` : '';
  }
  init(null);
  addEventListener('chessdata', e => { const r = e.detail.rating; init(r.length ? r[r.length - 1][1] : null); });

  const saved = store.get(KEY, null);
  if (saved && saved.moves) {
    S = saved; $('sAuto').checked = S.auto;
    try { renderAll(); } catch (e) { S = null; store.del(KEY); }
    if (S) {
      say(S.over ? 'The last game is over. Press New game to play again.' : 'A game is in progress. Press Resume to continue it.');
      buttons({ sHint: false, sBest: false, sRetry: false, sCont: false, sResign: false });
      if (!S.over) { $('sResume').hidden = false; $('sResume').onclick = () => { $('sResume').hidden = true; resume(); }; }
      else finish(S.over);
    }
  } else {
    G = new Chess.Game(); sb.set(G, false); sb.lock(true);
    buttons({ sHint: false, sBest: false, sRetry: false, sCont: false, sResign: false });
  }
})();
