import { CUR, run } from './sim.mjs';
const f=(x,d=0)=>x==null?'-':x.toFixed(d);
const base = { ...CUR, pIron:1, pWood:1, pSword:16, pPick:12, reward:16, regionMax:300, regionRegen:0.5, swordIron:10, swordWood:2, energyMax:20, energySecPerPt:5, starterGold:40 };
for (const split of [[0.5,0.25,0.25],[0.5,0.3,0.2]]) for (const bossHp of [4000,5000,6000]) for (const regionMax of [300,450]) {
  const P={...base,bossHp,split,regionMax};
  const rs=Array.from({length:30},(_,i)=>run(P,30,2000+i));
  const bt=rs.map(r=>r.firstBoss??9999).sort((a,b)=>a-b);
  const m=k=>rs.reduce((s,r)=>s+r[k],0)/rs.length;
  console.log(`split${split} hp${bossHp} rmax${regionMax}: boss p10 ${bt[3]} med ${bt[15]} p90 ${bt[27]} kills ${f(m('bosses'),1)} stuckW ${f(m('everStuckW'))} enBlk ${f(m('energyBlkPct'))} resBlk ${f(m('resBlkPct'))} unsold ${f(m('unsoldEnd'))} idle ${f(m('idleM'))}/${f(m('idleS'))}/${f(m('idleW'))} issued ${f(m('issuedStarter'))}+${f(m('issuedReward'))}`);
}
