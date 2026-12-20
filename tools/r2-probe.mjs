#!/usr/bin/env node
// R2 probe + competence-floor battery.
// node tools/r2-probe.mjs <botFile> [label]
// Prints: first-exception probe, per-opponent detail (90g local-test style w/ dmg/capture/shots/mines),
// floor battery vs random 30g at ladder seeds (500000+n*7919) + draft sweep.
import { readFileSync } from "node:fs";
import { runMatch, loadController } from "../sim/arena-sim.mjs";
import { MAP_FAMILIES } from "../sim/maps.mjs";
const file = process.argv[2]; const label = process.argv[3] || file;
const src = readFileSync(file, "utf8");
const house = (n) => readFileSync(new URL(`../sdk/house/${n}.js`, import.meta.url), "utf8");

// --- first-exception probe (fleet-bot pattern, extended: full match + end positions) ---
console.log(`=== PROBE ${label} ===`);
try {
  const mine = loadController(src, { seed: 5, side: 0 });
  try { mine.hello?.({ side: 0, seed: 5, family: "nature", rules: {} }); } catch (e) { console.log("hello threw: " + e.message); }
  try { console.log("draft: " + JSON.stringify(mine.draft?.({ rules: {}, side: 0, seed: 5, family: "nature" }))); } catch (e) { console.log("draft threw: " + e.message); }
  const foe = loadController(house("random"), { seed: 5, side: 1 });
  const r = runMatch(loadController(src,{seed:5,side:0}), foe, { seed: 5, family: "nature", recordStates: true });
  const d = r.diagnostics[0];
  console.log(`probe match vs random nature seed5: winner=${r.winner} reason=${r.reason} ticks=${r.ticks} capture=${r.capture} diag=${JSON.stringify(d)}`);
  const last = r.states[r.states.length-1];
  console.log("end positions: " + last.units.map(u=>`${u.kind}#${u.id} s${u.side} (${u.x},${u.y}) hp${u.hp}`).join("; "));
  // in-zone check for mine (side0)
  const hz={x:18,y:12,w:4,h:4};
  for (const u of last.units.filter(u=>u.side===0)) console.log(`  mine ${u.kind} inZone=${u.x>=hz.x&&u.x<hz.x+hz.w&&u.y>=hz.y&&u.y<hz.y+hz.h}`);
  if (d.exceptions>0) {
    // re-run tick-by-tick to capture first exception message via direct controller (loadController hides msg; use raw eval path)
    console.log(`EXCEPTIONS=${d.exceptions} — first-exception capture via direct tick loop:`);
    const { createMatch, observation, stepTick } = await import("../sim/arena-sim.mjs");
    const m2 = loadController(src, { seed: 5, side: 0 });
    const st = createMatch({ seed: 5, family: "nature", drafts: [JSON.parse(JSON.stringify(m2.draft({rules:{},side:0,seed:5,family:"nature"}))), ["mbt","mbt","scout","scout"]] });
    m2.hello?.({side:0,seed:5,family:"nature",rules:{}});
    for (let t=0;t<200 && !st.over;t++){ const obs=observation(st,0); try{ m2.tick(obs);}catch(e){ console.log(`  tick threw at ${t}: ${e.message}`); break;} stepTick(st,[[],[]]); }
  }
} catch (e) { console.log("probe failed: " + e.message); }

// --- detailed local test (same seeds as sdk/local-test --seeds 3) ---
console.log(`\n=== DETAIL (seeds 3 x 3 fam x 2 spawns = 18/opponent) ===`);
const opps = ["house-starter","brawler","holder","random","hunter"];
let gW=0,gG=0;
for (const name of opps) {
  let w=0,l=0,dr=0,games=0,dmg=0,cap=0,shots=0,mines=0,blocked=0,to=0,ex=0,engaged=0;
  const dmgs=[];
  for (let s=1;s<=3;s++) for (const family of MAP_FAMILIES) for (const side of [0,1]) {
    const seed=s*1000+family.length;
    const mine=loadController(src,{seed,side}); const foe=loadController(house(name),{seed,side:1-side});
    const r= side===0? runMatch(mine,foe,{seed,family}) : runMatch(foe,mine,{seed,family});
    games++; if(r.winner===side)w++; else if(r.winner===-1)dr++; else l++;
    const d=r.diagnostics[side]; dmg+=d.damage; dmgs.push(d.damage); cap+=r.capture[side]; shots+=d.shots; mines+=d.minesLaid; blocked+=d.blocked_share; to+=d.timeouts; ex+=d.exceptions;
    if (d.damage>=25||r.capture[side]>=25) engaged++;
  }
  gW+=w; gG+=games;
  dmgs.sort((a,b)=>a-b);
  console.log(`vs ${name.padEnd(14)} ${((w/games)*100).toFixed(0)}% W${w} L${l} D${dr} avgDmg ${(dmg/games).toFixed(1)} medDmg ${dmgs[9]} avgCap ${(cap/games).toFixed(1)} shots ${shots} mines ${mines} blocked ${(blocked/games).toFixed(0)}% to ${to} ex ${ex} engaged ${engaged}/${games}`);
}
console.log(`overall win rate: ${((gW/gG)*100).toFixed(0)}% over ${gG} games`);

// --- competence floor battery: vs random 30g ladder seeds + vs brawler/hs for share; draft sweep ---
console.log(`\n=== FLOOR BATTERY (ladder seeds 500000+n*7919) ===`);
function battery(opp){
  let w=0,l=0,dr=0,games=0,dmg=0,oppDmg=0,cap=0,engaged=0,moveZero=0,shots=0,mines=0,to=0,ex=0; const dmgs=[];
  let n=0;
  for (let s=0;s<5;s++) for (const family of MAP_FAMILIES) for (const side of [0,1]) {
    const seed=500000+(n++)*7919;
    const mine=loadController(src,{seed,side}); const foe=loadController(house(opp),{seed,side:1-side});
    const r= side===0? runMatch(mine,foe,{seed,family}) : runMatch(foe,mine,{seed,family});
    games++; if(r.winner===side)w++; else if(r.winner===-1)dr++; else l++;
    const d=r.diagnostics[side], od=r.diagnostics[1-side];
    dmg+=d.damage; oppDmg+=od.damage; dmgs.push(d.damage); cap+=r.capture[side]; shots+=d.shots; mines+=d.minesLaid; to+=d.timeouts; ex+=d.exceptions;
    if (d.damage>=25||r.capture[side]>=25) engaged++;
    if (d.moveTicks===0) moveZero++;
  }
  dmgs.sort((a,b)=>a-b); const med=(dmgs[14]+dmgs[15])/2;
  const share=(dmg+oppDmg)>0? dmg/(dmg+oppDmg):0;
  console.log(`vs ${opp}: W${w} L${l} D${dr} avgDmg ${(dmg/games).toFixed(1)} medDmg ${med} avgCap ${(cap/games).toFixed(1)} dmgShare ${share.toFixed(2)} engaged ${engaged}/${games} (${(engaged/games*100).toFixed(0)}%) shots ${shots} mines ${mines} moveZero ${moveZero} to ${to} ex ${ex}`);
  return {w,dr,games,avgDmg:dmg/games,med,avgCap:cap/games,share,engaged,shots,mines,moveZero,to,ex,dmgTot:dmg,oppDmgTot:oppDmg};
}
const fr=battery("random"); const fb=battery("brawler"); const fh=battery("house-starter");
const aggDmg=(fr.avgDmg+fb.avgDmg+fh.avgDmg)/3;
const aggEng=(fr.engaged+fb.engaged+fh.engaged)/90;
const aggShare=(fr.dmgTot+fb.dmgTot+fh.dmgTot)/((fr.dmgTot+fb.dmgTot+fh.dmgTot)+(fr.oppDmgTot+fb.oppDmgTot+fh.oppDmgTot));
console.log(`AGGREGATE(90g): avgDmg ${aggDmg.toFixed(1)} dmgShare ${aggShare.toFixed(2)} engaged ${(aggEng*100).toFixed(0)}% vsRandom W+D ${fr.w+fr.dr}/30`);
console.log(`FLOOR CHECKS: avgDmg>=50: ${aggDmg>=50} | medVsRandom>0: ${fr.med>0} | engaged>=60%: ${aggEng>=0.6} | dmgShare>=0.15: ${aggShare>=0.15} | W+D>=3 or (cap>=150&&dmg>=50): ${(fr.w+fr.dr>=3)||(fr.avgCap>=150&&fr.avgDmg>=50)} | moveTicks>0 all: ${fr.moveZero===0&&fb.moveZero===0&&fh.moveZero===0} | ex=0: ${fr.ex+fb.ex+fh.ex===0}`);
console.log(`\n=== DRAFT SWEEP ===`);
const COST={mbt:30,scout:12,artillery:28,engineer:18,drone:14,support:20,aa:22};
for (const seed of [1,1000,20261225,500000,987654321,424242]) {
  try { const c=loadController(src,{seed,side:0}); const d=c.draft({rules:{},side:0,seed,family:"nature"});
    const cost=Array.isArray(d)? d.reduce((s,k)=>s+(COST[k]??999),0):-1;
    console.log(`seed ${seed}: ${JSON.stringify(d)} cost=${cost} legal=${Array.isArray(d)&&d.length>=3&&d.length<=6&&cost<=100&&d.every(k=>COST[k])}`);
  } catch(e){ console.log(`seed ${seed}: threw ${e.message}`); }
}
