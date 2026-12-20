// Nightly update for /projects/chess/: fetch titan164's games from the Chess.com
// Published-Data API, analyse them with the page's own engine, write data.json.
// Usage: node projects/chess/tools/update.js            (fetch from Chess.com)
//        node projects/chess/tools/update.js --games f  (use a saved games JSON, for testing)
const fs = require('fs');
const path = require('path');
const Chess = require('../engine.js');
const { REP } = require('../lines.js');

const USER = 'titan164';
const DIR = path.join(__dirname, '..');
const OUT = path.join(DIR, 'data.json');
const CURATED = path.join(DIR, 'curated.json');
const WINDOW = 100;          // games analysed for mistakes (most recent)
const BLUNDER = 2.5;         // material swing, in pawns, that counts as a blunder
const UA = 'nikhilbaddam.com chess review (username: titan164; https://github.com/nbadd/personal-site)';
const DRAWS = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']);
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function getJSON(url) {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (r.ok) return r.json();
    if (r.status === 429 || r.status >= 500) { await sleep(2000 * (i + 1)); continue; }
    throw new Error(`${url}: HTTP ${r.status}`);
  }
  throw new Error(`${url}: gave up after retries`);
}

async function fetchGames() {
  const { archives } = await getJSON(`https://api.chess.com/pub/player/${USER}/games/archives`);
  const games = [];
  for (const url of archives) {           // one request at a time, as Chess.com asks
    const data = await getJSON(url);
    games.push(...(data.games || []));
    await sleep(300);
  }
  return games;
}

function sanList(pgn) {
  const body = pgn.replace(/^\[.*\]\s*$/gm, '').replace(/\{[^}]*\}/g, ' ').replace(/\([^)]*\)/g, ' ')
    .replace(/\$\d+/g, ' ').replace(/\d+\.(\.\.)?/g, ' ');
  return body.split(/\s+/).filter(t => t && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t));
}

const pieceName = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const num = i => `${Math.floor(i / 2) + 1}${i % 2 ? '...' : '.'}`;

function family(me, s) {
  if (me === 'w') {
    if (s[0] === 'd4' && s.filter((_, i) => i % 2 === 0).slice(0, 4).includes('Bf4')) return 'London System';
    return `Other White (1.${s[0] || '?'})`;
  }
  if (s[0] === 'e4') return s[1] === 'c6' ? 'Caro-Kann' : `Other vs 1.e4 (1...${s[1]})`;
  if (s[0] === 'd4') {
    if (s[1] === 'Nf6' && s.slice(0, 6).join(' ') === 'd4 Nf6 c4 e6 Nc3 Bb4') return 'Nimzo-Indian';
    if (s[1] === 'd5') return '1.d4 d5';
    if (s[1] === 'Nf6') return '1.d4 Nf6 (other)';
    return `Other vs 1.d4 (1...${s[1]})`;
  }
  return `Other (1.${s[0] || '?'})`;
}

// Theme of the opponent's punishing reply r, played in position g (before r).
function theme(g, r, mySide) {
  g.push(r);
  const mate = g.inCheck() && !g.legal().length;
  let t;
  if (mate) {
    const k = g.king(mySide), rank = k >> 3;
    t = (mySide === 'w' ? rank === 0 : rank === 7) ? 'Back-rank mate' : 'Walked into mate';
  } else {
    let targets = 0;
    for (let s = 0; s < 64; s++) {
      const p = g.b[s];
      if (!p || ((p === p.toUpperCase()) !== (mySide === 'w'))) continue;
      const v = Chess.Game.VAL[p.toLowerCase()];
      if ((v >= 3 || p.toLowerCase() === 'k') && g.hits(r.to, s)) targets++;
    }
    if (targets >= 2) t = 'Fork';
    else if (r.cap && Chess.Game.VAL[r.cap.toLowerCase()] >= 3) t = r.cap.toLowerCase() === 'q' ? 'Hung the queen' : 'Hung a piece';
    else t = 'Other tactic (pin, discovered attack)';
  }
  g.pop();
  return t;
}

function analyse(raw) {
  const curated = fs.existsSync(CURATED) ? JSON.parse(fs.readFileSync(CURATED, 'utf8')) : {};
  const games = [];
  for (const x of raw) {
    if (x.rules && x.rules !== 'chess') continue;
    const me = x.white.username.toLowerCase() === USER ? 'w' : x.black.username.toLowerCase() === USER ? 'b' : null;
    if (!me) continue;
    const mine = me === 'w' ? x.white : x.black, opp = me === 'w' ? x.black : x.white;
    const res = mine.result === 'win' ? 'W' : DRAWS.has(mine.result) ? 'D' : 'L';
    const sans = sanList(x.pgn || '');
    const g = new Chess.Game();
    const fens = [], played = [];
    let ok = true;
    for (const s of sans) { fens.push(g.fen()); const m = g.find(s); if (!m) { ok = false; break; } played.push(m); g.play(m); }
    if (!ok) continue;
    fens.push(g.fen());
    games.push({ url: x.url, end: x.end_time, date: new Date(x.end_time * 1000).toISOString().slice(0, 10), tc: x.time_class, rated: x.rated !== false,
      me, res, opp: opp.username, myRating: mine.rating, oppRating: opp.rating, how: res === 'W' ? opp.result : mine.result,
      sans, fens, played, fam: family(me, sans) });
  }
  games.sort((a, b) => a.end - b.end);
  const recent = games.slice(-WINDOW);

  const events = [];   // every detected mistake / good find
  // Material for titan164 at ply k of the game, with pending captures resolved.
  const settled = (G, k) => { const h = new Chess.Game(G.fens[Math.min(k, G.fens.length - 1)]); const v = h.legal().length ? h.qs(-Infinity, Infinity, 6) : (h.inCheck() ? -Chess.Game.MATE : 0); return h.turn === G.me ? v : -v; };
  for (const G of recent) {
    G.mistakes = [];
    let found = null;
    const g = new Chess.Game();
    for (let i = 0; i < G.played.length; i++) {
      const mover = i % 2 ? 'b' : 'w';
      if (mover === G.me) {
        const m = G.played[i], r = G.played[i + 1], prev = G.played[i - 1];
        const stand = (mover === 'w' ? 1 : -1) * g.material();
        const before = g.best();                  // best this side could do here
        const mine = g.moveValue(m);              // what the played move kept
        const event = { game: G, ply: i };
        g.push(m);
        const mateNow = g.inCheck() && !g.legal().length;
        if (mateNow) {
          found = { ...event, kind: 'finish', theme: 'Checkmate', ans: G.sans[i], value: Chess.Game.MATE, fen: G.fens[i] };
        } else if (r) {
          const oppValue = g.moveValue(r);       // opponent's reply, from their side
          const afterBest = -oppValue;           // what is left for this side after the reply
          const mated = (() => { g.push(r); const z = g.inCheck() && !g.legal().length; g.pop(); return z; })();
          const base = Math.min(stand, before.value);   // already-lost material is not this move's fault
          const end = G.played.length;
          const punished = mated || (stand > -5 && base - afterBest >= BLUNDER &&
            (settled(G, i + 6) <= base - 2 || (i + 6 >= end && G.res === 'L')));
          const missed = !punished && before.value - stand >= BLUNDER && before.value - mine >= BLUNDER && !(prev && prev.cap) &&
            settled(G, i + 4) < stand + 2;
          if (punished) {
            const th = theme(g, r, G.me);
            const e = { ...event, kind: 'punish', theme: th, ans: G.sans[i + 1], value: oppValue, fen: G.fens[i + 1], last: num(i) + G.sans[i], swing: mated ? 99 : +(base - afterBest).toFixed(1) };
            events.push(e); G.mistakes.push(e);
          } else if (missed) {
            g.pop();
            const best = before.move;
            const e = { ...event, kind: 'missed', theme: before.value >= 99 ? 'Missed a mate' : 'Missed a free piece', ans: g.san(best), value: g.moveValue(best), fen: G.fens[i], played: num(i) + G.sans[i], swing: +(before.value - mine).toFixed(1) };
            g.push(m);
            events.push(e); G.mistakes.push(e);
          } else if (before.value - stand >= BLUNDER && mine >= before.value - 0.5 && !(prev && prev.cap) && G.res === 'W') {
            if (!found) found = { ...event, kind: 'finish', theme: 'Won material', ans: G.sans[i], value: mine, fen: G.fens[i] };
          }
        }
        g.pop();
      }
      g.push(G.played[i]);
    }
    if (found) events.push(found);   // at most one "finish it" per game, mate preferred
  }

  // Ranking of mistake types: what decided each loss (first punished mistake), plus overall frequency and trend.
  const losses = recent.filter(G => G.res === 'L');
  const decided = {};
  for (const G of losses) {
    const first = G.mistakes.find(e => e.kind === 'punish');
    const k = first ? first.theme : (G.how === 'timeout' ? 'Lost on time' : G.how === 'abandoned' ? 'Abandoned' : 'No single-move blunder');
    decided[k] = (decided[k] || 0) + 1;
    G.decidedBy = k; G.turn = first ? first.ply : null;
  }
  const half = recent.length > 20 ? recent[recent.length - 20].end : 0;
  const types = {};
  for (const e of events) {
    if (e.kind === 'finish') continue;
    const t = types[e.theme] || (types[e.theme] = { theme: e.theme, total: 0, recent: 0, games: new Set() });
    t.total++; t.games.add(e.game.url); if (e.game.end >= half) t.recent++;
  }
  const typeList = Object.values(types).map(t => ({ theme: t.theme, total: t.total, games: t.games.size, recent: t.recent,
    decided: decided[t.theme] || 0 })).sort((a, b) => b.decided - a.decided || b.games - a.games || b.recent - a.recent);
  const rank = Object.fromEntries(typeList.map((t, i) => [t.theme, i]));

  // Puzzles: mistakes ordered by how common their type is, then newest first.
  const toPuz = e => {
    const G = e.game, c = curated[`${G.opp}|${e.ply + (e.kind === 'punish' ? 1 : 0)}`];
    return { kind: e.kind, theme: e.theme, fen: e.fen, ans: e.ans, value: e.value, opp: G.opp, date: G.date, url: G.url,
      last: e.last || null, played: e.played || null, note: c?.note || autoNote(e) };
  };
  const byRank = (a, b) => (rank[a.theme] ?? 99) - (rank[b.theme] ?? 99) || b.game.end - a.game.end;
  const puzzles = [
    ...events.filter(e => e.kind === 'punish').sort(byRank).slice(0, 40).map(toPuz),
    ...events.filter(e => e.kind === 'missed').sort((a, b) => b.game.end - a.game.end).slice(0, 15).map(toPuz),
    ...events.filter(e => e.kind === 'finish').sort((a, b) => b.game.end - a.game.end).slice(0, 15).map(toPuz)
  ];

  // Opening lines: how often each trainer line is reached, and where titan164 leaves it.
  const lineStats = {};
  for (const rep of REP) for (const l of rep.lines) lineStats[l.id] = { faced: 0, W: 0, L: 0, D: 0, left: 0, dev: {} };
  const strip = s => s.replace(/[+#]/g, '');
  for (const G of recent) {
    const rep = REP.filter(r => r.side === G.me);
    let bestL = null, bestK = 0;
    for (const r of rep) for (const l of r.lines) {
      const mv = l.moves.split(' ');
      let k = 0; while (k < mv.length && k < G.sans.length && strip(G.sans[k]) === mv[k]) k++;
      if (k > bestK) { bestK = k; bestL = l; }
    }
    if (!bestL || bestK < 4) continue;
    const S = lineStats[bestL.id], mv = bestL.moves.split(' ');
    S.faced++; S[G.res]++;
    const moverAtK = bestK % 2 ? 'b' : 'w';
    if (bestK < mv.length && bestK < G.sans.length && moverAtK === G.me) {
      S.left++;
      const key = `${num(bestK)}${strip(G.sans[bestK])} instead of ${num(bestK)}${mv[bestK]}`;
      S.dev[key] = (S.dev[key] || 0) + 1;
    }
  }
  for (const S of Object.values(lineStats)) {
    const top = Object.entries(S.dev).sort((a, b) => b[1] - a[1])[0];
    S.topDev = top ? { text: top[0], n: top[1] } : null; delete S.dev;
  }

  // Openings by family.
  const fam = {};
  for (const G of recent) {
    const f = fam[G.fam] || (fam[G.fam] = { name: G.fam, side: G.me, n: 0, W: 0, L: 0, D: 0, early: 0 });
    f.n++; f[G.res]++;
    if (G.mistakes.some(e => e.kind === 'punish' && e.ply < 30)) f.early++;
  }

  const rec = arr => ({ n: arr.length, W: arr.filter(g => g.res === 'W').length, L: arr.filter(g => g.res === 'L').length, D: arr.filter(g => g.res === 'D').length });
  const rapid = games.filter(G => G.tc === 'rapid' && G.rated).map(G => [G.date, G.myRating]);
  return {
    user: USER, games: games.length, window: recent.length,
    from: recent[0]?.date, to: recent[recent.length - 1]?.date,
    record: { all: rec(recent), white: rec(recent.filter(g => g.me === 'w')), black: rec(recent.filter(g => g.me === 'b')) },
    rating: rapid, decided, losses: losses.length, types: typeList,
    families: Object.values(fam).sort((a, b) => b.n - a.n),
    lines: lineStats, puzzles,
    recent: recent.slice(-15).reverse().map(G => ({ date: G.date, url: G.url, color: G.me, opp: G.opp, oppRating: G.oppRating, res: G.res, how: G.how,
      fam: G.fam, mistake: G.mistakes[0] ? `${num(G.mistakes[0].ply)}${G.sans[G.mistakes[0].ply]} (${G.mistakes[0].theme.toLowerCase()})` : '' }))
  };
}

function autoNote(e) {
  const G = e.game;
  if (e.kind === 'punish') {
    const m = { 'Fork': 'The reply attacks two pieces (or the king and a piece) at once, and one of them falls.',
      'Hung a piece': 'The piece was left with no defender, or with fewer defenders than attackers.',
      'Hung the queen': 'The queen was left where it could simply be taken.',
      'Back-rank mate': 'The king was trapped on its own back rank by its own pawns.',
      'Walked into mate': 'The king had no escape squares left.',
      'Other tactic (pin, discovered attack)': 'Look for pins and pieces lined up on the same file, rank or diagonal.' }[e.theme] || '';
    return `After ${e.last}, ${G.opp} won ${e.swing >= 99 ? 'the game' : 'about ' + Math.round(e.swing) + ' points of material'} with ${e.ans}. ${m}`;
  }
  if (e.kind === 'missed') return e.value >= 99 ? `In the game ${e.played} was played, missing ${e.ans}, which is checkmate.` : `In the game ${e.played} was played, missing ${e.ans}, which wins about ${Math.round(e.swing)} points of material.`;
  return e.theme === 'Checkmate' ? `Found in the game: ${e.ans} is checkmate.` : `Found in the game: ${e.ans} wins material.`;
}

(async () => {
  const gi = process.argv.indexOf('--games');
  const raw = gi > 0 ? JSON.parse(fs.readFileSync(process.argv[gi + 1], 'utf8')) : await fetchGames();
  const t = Date.now();
  const data = analyse(raw);
  const old = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : null;
  if (old) { const { updated, ...rest } = old; if (JSON.stringify(rest) === JSON.stringify(data)) { console.log('No new games; data.json unchanged.'); return; } }
  data.updated = new Date().toISOString();
  fs.writeFileSync(OUT, JSON.stringify(data));
  console.log(`Analysed ${data.window} of ${data.games} games in ${((Date.now() - t) / 1000).toFixed(1)}s; ${data.puzzles.length} puzzles.`);
})().catch(e => { console.error(e); process.exit(1); });
