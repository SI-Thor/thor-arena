// Thor Arena — Season 1 "Foundry" ruleset (t1.0.0)
// Single source of truth for terrain, vehicle kinds and match constants.
// Controllers must read passability/speed from the rules data handed to them
// (obs.rules), never hardcode terrain classes.

export const RULES_ID = "t1.0.0";
// Simulator build stamp, recorded in every replay header so public results
// can be tied to the exact sim that produced them (re-simulation checks).
export const SIM_VERSION = "thor-arena-sim 1.0.0";
export const TICKS_PER_SECOND = 20;
export const MAX_TICKS = 6000; // 5 simulated minutes
export const MAP_W = 40;
export const MAP_H = 28;
export const DRAFT_BUDGET = 100;
export const SQUAD_MIN = 3;
export const SQUAD_MAX = 6;
export const CAPTURE_TARGET = 1000;
export const CAPTURE_PER_TICK = 1; // per capturing ground unit in the zone (paused while contested)
export const MINE_DAMAGE = 45;
export const MINE_STUN_TICKS = 60; // 3 s
export const TICK_TIME_LIMIT_MS = 50; // soft per-tick controller budget
export const MAX_SOURCE_BYTES = 65536;

// Terrain classes. speed 0 = impassable for ground units (air ignores speed).
export const TERRAIN = {
  0: { name: "open",     speed: 1.0, blocksSight: false, blocksShot: false },
  1: { name: "rough",    speed: 0.6, blocksSight: false, blocksShot: false },
  2: { name: "forest",   speed: 0.7, blocksSight: true,  blocksShot: false },
  3: { name: "water",    speed: 0.0, blocksSight: false, blocksShot: false },
  4: { name: "road",     speed: 1.3, blocksSight: false, blocksShot: false },
  8: { name: "building", speed: 0.0, blocksSight: true,  blocksShot: true  },
  9: { name: "hill",     speed: 0.8, blocksSight: false, blocksShot: false },
};

// Vehicle kinds. speed is tiles/second; the sim divides by TICKS_PER_SECOND.
export const KINDS = {
  mbt:       { cost: 30, hp: 130, speed: 3.2, sight: 7,  range: 6,  minRange: 0, damage: 16, cooldown: 20, armour: "heavy", air: false, canCapture: true,  indirect: false },
  scout:     { cost: 12, hp: 45,  speed: 5.6, sight: 10, range: 4,  minRange: 0, damage: 6,  cooldown: 16, armour: "light", air: false, canCapture: true,  indirect: false },
  artillery: { cost: 28, hp: 65,  speed: 2.4, sight: 6,  range: 11, minRange: 4, damage: 22, cooldown: 50, armour: "light", air: false, canCapture: true,  indirect: true, splash: 1 },
  engineer:  { cost: 18, hp: 70,  speed: 3.4, sight: 7,  range: 4,  minRange: 0, damage: 5,  cooldown: 20, armour: "light", air: false, canCapture: true,  indirect: false, mines: 6, mineCooldown: 100 },
  drone:     { cost: 14, hp: 30,  speed: 7.0, sight: 11, range: 5,  minRange: 0, damage: 7,  cooldown: 18, armour: "air",   air: true,  canCapture: false, indirect: false },
  support:   { cost: 20, hp: 90,  speed: 3.2, sight: 7,  range: 4,  minRange: 0, damage: 4,  cooldown: 24, armour: "light", air: false, canCapture: true,  indirect: false, heal: 6, healRange: 3 },
  aa:        { cost: 22, hp: 80,  speed: 3.4, sight: 8,  range: 7,  minRange: 0, damage: 10, cooldown: 16, armour: "light", air: false, canCapture: true,  indirect: false, vsAir: 2.2 },
};

export const DEFAULT_DRAFT = ["mbt", "mbt", "scout", "engineer"];

// Damage multiplier of an attacker kind against a target armour class.
export function damageMultiplier(attackerKind, targetArmour) {
  const a = KINDS[attackerKind];
  if (targetArmour === "air") {
    if (attackerKind === "artillery") return 0; // indirect fire cannot hit air
    return a.vsAir ?? 0.5;
  }
  if (targetArmour === "heavy") {
    return (attackerKind === "mbt" || attackerKind === "artillery") ? 1.0 : 0.6;
  }
  return 1.0;
}

// Public rules view handed to controllers (obs.rules).
export function publicRules() {
  return {
    id: RULES_ID,
    ticksPerSecond: TICKS_PER_SECOND,
    maxTicks: MAX_TICKS,
    draftBudget: DRAFT_BUDGET,
    squadMin: SQUAD_MIN,
    squadMax: SQUAD_MAX,
    captureTarget: CAPTURE_TARGET,
    terrain: TERRAIN,
    terrainSpeed: Object.fromEntries(Object.entries(TERRAIN).map(([k, v]) => [k, v.speed])),
    kinds: KINDS,
  };
}
