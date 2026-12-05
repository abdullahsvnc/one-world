// Agent-based economy sim. Run: npx tsx research/sim.mjs   (plain Node also works: node research/sim.mjs)
export const CUR = {
  ticks: 1200, energyMax: 30, energySecPerPt: 2, starterGold: 50, joinSpread: 60,
  regionMax: 600, regionRegen: 1, yBase: 3, yPick: 6, pickUses: 20,
  swordIron: 5, swordWood: 1, pickIron: 3, pickWood: 2,
  bossHp: 1000, bossGrowth: 1.5, dmg: 25, reward: 10,
  cap: 20000, sepBudgets: false, starterBudget: 0, rewardBudget: 0,
  pIron: 2, pWood: 1, pSword: 20, pPick: 15,
  split: [0.5, 0.25, 0.25], actMin: 1, actMax: 2, minerWood: 0.2, lot: 12,
};
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export function run(P, N, seed, opt = {}) {
  const R = rng(seed), bots = opt.bots || 0;
  const iron = [0, 1, 2, 3].map(() => P.regionMax), wood = [0, 1, 2, 3].map(() => P.regionMax);
  const offers = { iron: [], wood: [], sword: [], pick: [] };
  let bossMax = P.bossHp, bossHp = P.bossHp, kills = [], issuedStarter = 0, issuedReward = 0, totalDmg = 0;
  const capL = () => P.cap - issuedStarter - issuedReward;
  const players = [];
  const nM = Math.round(N * P.split[0]), nS = Math.round(N * P.split[1]);
  for (let i = 0; i < N + bots; i++) {
    const role = i >= N ? 'bot' : i < nM ? 'miner' : i < nM + nS ? 'smith' : 'warrior';
    players.push({ role, id: i, join: role === 'bot' ? 0 : R() * P.joinSpread, joined: false, gold: 0, en: P.energyMax, enT: 0, iron: 0, wood: 0, sword: 0, pick: 0, pickUses: 0, next: 0, dmg: 0, earned: 0, stuckRun: 0, everStuck: false, stuckSec: 0, acts: 0, idle: 0 });
  }
  const st = { firstSword: null, firstBoss: null, energyBlk: 0, resBlk: 0, gathers: 0, swordsMade: 0, swordsUsed: 0, listedSum: 0, pickMade: 0, maxStuckNow: 0, swordWait: [] };
  const enFloor = (p, t) => { p.en = Math.min(P.energyMax, p.en + (t - p.enT) / P.energySecPerPt); p.enT = t; return Math.floor(p.en + 1e-9); };
  function buy(good, b, maxQ) {
    let got = 0;
    while (got < maxQ) {
      let best = null;
      for (const o of offers[good]) if (o.qty > 0 && o.s !== b && (!best || o.price < best.price)) best = o;
      if (!best) break;
      const q = Math.min(maxQ - got, best.qty, Math.floor(b.gold / best.price));
      if (q <= 0) break;
      b.gold -= q * best.price; best.s.gold += q * best.price; best.qty -= q; got += q; if (good !== 'pick') b[good] += q;
      if (best.s.role === 'smith' || best.s.role === 'miner') best.s.earned += q * best.price;
    }
    offers[good] = offers[good].filter(o => o.qty > 0);
    return got;
  }
  const minP = g => offers[g].reduce((m, o) => Math.min(m, o.price), Infinity);
  function gather(p, t, type, allowPick) {
    if (enFloor(p, t) < 1) { st.energyBlk++; return false; }
    const arr = type === 'iron' ? iron : wood;
    const ok = [0, 1, 2, 3].filter(i => arr[i] > 0);
    if (!ok.length) { st.resBlk++; return false; }
    const r = ok[Math.floor(R() * ok.length)];
    const usePick = type === 'iron' && p.pick > 0 && allowPick;
    const y = Math.min(usePick ? P.yPick : P.yBase, arr[r]);
    arr[r] -= y; p.en -= 1; p[type] += y; st.gathers++;
    if (usePick) { p.pickUses++; if (p.pickUses >= P.pickUses) { p.pick = 0; p.pickUses = 0; } }
    return true;
  }
  function attack(p) {
    p.sword--; st.swordsUsed++; p.dmg += P.dmg; totalDmg += P.dmg;
    const room = P.sepBudgets ? P.rewardBudget - issuedReward : capL();
    const g = Math.max(0, Math.min(P.reward, room)); issuedReward += g; p.gold += g; p.earned += g;
    bossHp -= P.dmg;
    if (bossHp <= 0) { kills.push(t_now); bossMax = Math.round(bossMax * P.bossGrowth); bossHp = bossMax; for (let i = 0; i < 4; i++) { iron[i] = P.regionMax; wood[i] = P.regionMax; } }
  }
  function craft(p, kind) {
    if (kind === 'pick') { p.iron -= P.pickIron; p.wood -= P.pickWood; p.pickInv = (p.pickInv || 0) + 1; st.pickMade++; }
    else { p.iron -= P.swordIron; p.wood -= P.swordWood; p.sword++; st.swordsMade++; if (st.firstSword === null) st.firstSword = t_now; }
  }
  let t_now = 0;
  function actMiner(p, t) {
    if (p.iron >= P.lot) { offers.iron.push({ s: p, price: P.pIron, qty: p.iron }); p.iron = 0; return 1; }
    if (p.wood >= Math.ceil(P.lot / 2)) { offers.wood.push({ s: p, price: P.pWood, qty: p.wood }); p.wood = 0; return 1; }
    if (p.pick === 0 && p.gold >= minP('pick') && buy('pick', p, 1)) { p.pick = 1; p.pickUses = 0; return 1; }
    if (gather(p, t, R() < P.minerWood ? 'wood' : 'iron', true)) return 1;
    if (p.iron > 0) { offers.iron.push({ s: p, price: P.pIron, qty: p.iron }); p.iron = 0; return 1; }
    if (p.wood > 0) { offers.wood.push({ s: p, price: P.pWood, qty: p.wood }); p.wood = 0; return 1; }
    return 0;
  }
  function actSmith(p, t) {
    if (p.sword > 0) { st.swordWait.push(t); offers.sword.push({ s: p, price: P.pSword, qty: p.sword }); p.sword = 0; return 1; }
    if (p.pickInv > 0) { offers.pick.push({ s: p, price: P.pPick, qty: p.pickInv }); p.pickInv = 0; return 1; }
    const needPick = players.some(x => x.role === 'miner' && x.joined && x.pick === 0) && offers.pick.length === 0 && R() < 0.5;
    const ri = needPick ? P.pickIron : P.swordIron, rw = needPick ? P.pickWood : P.swordWood;
    if (p.iron >= ri && p.wood >= rw) { craft(p, needPick ? 'pick' : 'sword'); return 1; }
    const wantI = p.iron < ri;
    const g = wantI ? 'iron' : 'wood';
    const target = wantI ? Math.max(ri * 2 - p.iron, ri - p.iron) : Math.max(rw * 2 - p.wood, rw - p.wood);
    if (buy(g, p, target) > 0) return 1;
    if (gather(p, t, g, false)) return 1;
    return 0;
  }
  function actWarrior(p, t) {
    if (p.sword > 0) { attack(p); return 1; }
    if (buy('sword', p, 8) > 0) return 1;
    return 0;
  }
  function actBot(p, t) {
    if (p.sword > 0) { attack(p); return 1; }
    const ri = P.swordIron, rw = P.swordWood;
    if (p.iron >= ri && p.wood >= rw) { craft(p, 'sword'); return 1; }
    if (p.pick === 0 && p.gold >= minP('pick') && buy('pick', p, 1)) { p.pick = 1; p.pickUses = 0; return 1; }
    return gather(p, t, p.iron < ri ? 'iron' : 'wood', true) ? 1 : 0;
  }
  const gotSwordStuckMin = 60;
  for (let t = 0; t < P.ticks; t++) {
    t_now = t;
    for (let i = 0; i < 4; i++) { iron[i] = Math.min(P.regionMax, iron[i] + P.regionRegen); wood[i] = Math.min(P.regionMax, wood[i] + P.regionRegen); }
    const order = players.slice().sort(() => R() - 0.5);
    let stuckNow = 0;
    for (const p of order) {
      if (!p.joined) {
        if (t < p.join) continue;
        p.joined = true; p.enT = t; p.next = t;
        const room = P.sepBudgets ? P.starterBudget - issuedStarter : capL();
        const g = Math.max(0, Math.min(P.starterGold, room)); issuedStarter += g; p.gold = g;
      }
      if (p.role === 'warrior' || p.role === 'smith') {
        const cheapest = p.role === 'warrior' ? Math.min(minP('sword'), P.pSword) : Math.min(minP('iron'), P.pIron);
        const isStuck = p.role === 'warrior' ? (p.sword === 0 && p.gold < cheapest) : (p.sword === 0 && p.iron < P.swordIron && p.gold < cheapest && p.en < 1);
        if (isStuck) { p.stuckRun++; p.stuckSec++; stuckNow++; if (p.stuckRun >= gotSwordStuckMin) p.everStuck = true; } else p.stuckRun = 0;
      }
      if (t < p.next) continue;
      p.acts++;
      let did = 0;
      if (p.role === 'miner') did = actMiner(p, t); else if (p.role === 'smith') did = actSmith(p, t); else if (p.role === 'warrior') did = actWarrior(p, t); else did = actBot(p, t);
      if (!did) p.idle++;
      const dly = p.role === 'bot' ? (opt.botDelay ?? 1) : P.actMin + R() * (P.actMax - P.actMin);
      p.next = t + dly;
    }
    st.maxStuckNow = Math.max(st.maxStuckNow, stuckNow);
    st.listedSum += offers.sword.reduce((a, o) => a + o.qty, 0);
    if (st.firstBoss === null && kills.length) st.firstBoss = kills[0];
  }
  const hum = players.filter(p => p.role !== 'bot');
  const by = r => hum.filter(p => p.role === r);
  const pct = (a, b) => b ? 100 * a / b : 0;
  const idleR = r => { const l = by(r); return pct(l.reduce((s, p) => s + p.idle, 0), l.reduce((s, p) => s + p.acts, 0)); };
  const gb = st.energyBlk + st.resBlk;
  const botL = players.filter(p => p.role === 'bot');
  return {
    firstSword: st.firstSword, firstBoss: kills[0] ?? null, bosses: kills.length,
    everStuckW: pct(by('warrior').filter(p => p.everStuck).length, by('warrior').length),
    everStuckS: pct(by('smith').filter(p => p.everStuck).length, by('smith').length),
    peakStuck: st.maxStuckNow,
    energyBlkPct: pct(st.energyBlk, st.energyBlk + st.gathers), resBlkPct: pct(st.resBlk, st.energyBlk + st.gathers + st.resBlk),
    unsoldEnd: offers.sword.reduce((a, o) => a + o.qty, 0) + hum.reduce((s, p) => s + p.sword, 0),
    avgListed: st.listedSum / P.ticks, swordsMade: st.swordsMade, swordsUsed: st.swordsUsed,
    capLeft: capL(), issuedStarter, issuedReward,
    idleM: idleR('miner'), idleS: idleR('smith'), idleW: idleR('warrior'),
    botDmgShare: botL.length ? pct(botL.reduce((s, p) => s + p.dmg, 0), totalDmg) : 0,
    botGoldEach: botL.length ? botL.reduce((s, p) => s + p.earned, 0) / botL.length : 0,
    humWarriorEarn: by('warrior').reduce((s, p) => s + p.earned, 0) / Math.max(1, by('warrior').length),
    humMinerEarn: by('miner').reduce((s, p) => s + p.earned, 0) / Math.max(1, by('miner').length),
    humSmithEarn: by('smith').reduce((s, p) => s + p.earned, 0) / Math.max(1, by('smith').length),
    totalDmg,
  };
}
export function avg(P, N, seeds = 30, opt = {}) {
  const rs = Array.from({ length: seeds }, (_, i) => run(P, N, 1000 + i, opt));
  const out = {};
  for (const k of Object.keys(rs[0])) {
    const v = rs.map(r => r[k]).filter(x => x !== null);
    out[k] = v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
    if (k === 'firstBoss') out.firstBossHit = v.length / seeds;
  }
  return out;
}
// Solo check: one player does everything, 1 action per `delay` s, no market.
export function solo(P, delay = 1.5, usePick = false) {
  let en = P.energyMax, iron = 0, wood = 0, swords = 0, dmg = 0, t = 0, firstSword = null, pickU = 0, pick = false, firstDone = null, enT = 0;
  const gat = (type) => { while (true) { en = Math.min(P.energyMax, en + (t - enT) / P.energySecPerPt); enT = t; if (en >= 1) break; t += 0.1; } en -= 1; t += delay; const y = type === 'iron' && pick ? P.yPick : P.yBase; if (type === 'iron') { iron += y; if (pick && ++pickU >= P.pickUses) { pick = false; pickU = 0; } } else wood += y; };
  if (usePick) { while (iron < P.pickIron) gat('iron'); while (wood < P.pickWood) gat('wood'); iron -= P.pickIron; wood -= P.pickWood; t += delay; pick = true; }
  while (dmg < 100) {
    while (iron < P.swordIron) gat('iron'); while (wood < P.swordWood) gat('wood');
    iron -= P.swordIron; wood -= P.swordWood; t += delay; swords++; if (firstSword === null) firstSword = t;
    t += delay; dmg += P.dmg; // attack
  }
  return { firstSword, t100: t };
}
const f = (x, d = 0) => x === null || x === undefined ? '-' : x.toFixed(d);
export function table(P, label, Ns = [15, 30, 50], seeds = 30) {
  console.log(`\n### ${label}`);
  console.log('| N | 1st sword s | 1st boss s (hit%) | bosses | gold-stuck W/S % ever | peak stuck | energy-blk % | reserve-blk % | unsold end | avg listed | cap left | idle M/S/W % |');
  console.log('|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const N of Ns) {
    const a = avg(P, N, seeds);
    console.log(`| ${N} | ${f(a.firstSword)} | ${f(a.firstBoss)} (${f(a.firstBossHit * 100)}) | ${f(a.bosses, 1)} | ${f(a.everStuckW)}/${f(a.everStuckS)} | ${f(a.peakStuck, 1)} | ${f(a.energyBlkPct)} | ${f(a.resBlkPct)} | ${f(a.unsoldEnd, 1)} | ${f(a.avgListed, 1)} | ${f(a.capLeft)} | ${f(a.idleM)}/${f(a.idleS)}/${f(a.idleW)} |`);
  }
}
