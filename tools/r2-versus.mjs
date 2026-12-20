#!/usr/bin/env node
// node tools/r2-versus.mjs <fileA> <fileB> [seeds]
// A vs B across families x spawns, ladder-ish seeds.
import { readFileSync } from "node:fs";
import { runMatch, loadController } from "../sim/arena-sim.mjs";
import { MAP_FAMILIES } from "../sim/maps.mjs";
const [fa, fb, seedsArg] = process.argv.slice(2);
const seeds = parseInt(seedsArg || "5", 10);
const sa = readFileSync(fa, "utf8"), sb = readFileSync(fb, "utf8");
let w=0,l=0,d=0,g=0,dmgA=0,dmgB=0,capA=0,capB=0,toA=0,exA=0,shotsA=0,minesA=0;
let n=0;
for (let s=0;s<seeds;s++) for (const family of MAP_FAMILIES) for (const side of [0,1]) {
  const seed=500000+(n++)*7919;
  const A=loadController(sa,{seed,side}), B=loadController(sb,{seed,side:1-side});
  const r= side===0? runMatch(A,B,{seed,family}) : runMatch(B,A,{seed,family});
  g++; if(r.winner===side)w++; else if(r.winner===-1)d++; else l++;
  dmgA+=r.diagnostics[side].damage; dmgB+=r.diagnostics[1-side].damage;
  capA+=r.capture[side]; capB+=r.capture[1-side];
  toA+=r.diagnostics[side].timeouts; exA+=r.diagnostics[side].exceptions;
  shotsA+=r.diagnostics[side].shots; minesA+=r.diagnostics[side].minesLaid;
}
console.log(`${fa} vs ${fb}: W${w} L${l} D${d} (${(w/g*100).toFixed(0)}% of ${g}) avgDmgA ${(dmgA/g).toFixed(0)} avgDmgB ${(dmgB/g).toFixed(0)} avgCapA ${(capA/g).toFixed(0)} avgCapB ${(capB/g).toFixed(0)} shotsA ${shotsA} minesA ${minesA} toA ${toA} exA ${exA}`);
