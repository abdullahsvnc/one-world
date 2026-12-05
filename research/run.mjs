import { CUR, table, solo, avg, run } from './sim.mjs';
export const TUNED = { ...CUR, energyMax: 20, energySecPerPt: 5, starterGold: 40, regionMax: 300, regionRegen: 0.5,
  swordIron: 10, swordWood: 2, bossHp: 5500, reward: 16, pIron: 1, pWood: 1, pSword: 16, pPick: 12,
  sepBudgets: true, starterBudget: 3000, rewardBudget: 14000, split: [0.5, 0.3, 0.2] };
table(CUR, 'CURRENT (cap 20000 shared, split 50/25/25)');
console.log('\nsolo CUR  no pick', solo(CUR), ' with pick', solo(CUR, 1.5, true));
console.log('solo TUNED no pick', solo(TUNED), ' with pick', solo(TUNED, 1.5, true));
table(TUNED, 'TUNED (split 50/30/20)');
const f = (x, d = 0) => x == null ? '-' : x.toFixed(d);
console.log('\n### Bot / sybil test on TUNED, 30 humans + K bot wallets (bot tx every 0.2 s, self-forging)');
for (const K of [0, 1, 10]) {
  const a = avg(TUNED, 30, 20, { bots: K, botDelay: 0.2 });
  console.log(`K=${K}: firstBoss ${f(a.firstBoss)} bosses ${f(a.bosses, 1)} botDmgShare% ${f(a.botDmgShare)} botGold/wallet ${f(a.botGoldEach)} humanEarn M/S/W ${f(a.humMinerEarn)}/${f(a.humSmithEarn)}/${f(a.humWarriorEarn)} starterIssued ${f(a.issuedStarter)} rewardIssued ${f(a.issuedReward)} totalDmg ${f(a.totalDmg)}`);
}
console.log('\nCUR bots K=1,10 (N=30)');
for (const K of [1, 10]) { const a = avg(CUR, 30, 20, { bots: K, botDelay: 0.2 }); console.log(`K=${K}: botDmgShare% ${f(a.botDmgShare)} botGold/wallet ${f(a.botGoldEach)} bosses ${f(a.bosses, 1)} humanEarn M/S/W ${f(a.humMinerEarn)}/${f(a.humSmithEarn)}/${f(a.humWarriorEarn)}`); }
