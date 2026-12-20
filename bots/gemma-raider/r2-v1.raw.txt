const controller = {
    // State variables to persist between ticks
    pathfinder: null,
    lastPathTick: {}, // per-unit: id -> tick of last re-path
    hillZone: null,

    hello(h) {
        this.pathfinder = null;
        this.lastPathTick = {};
        this.hillZone = null;
    },

    draft(h) {
        // Fixed draft: 1 MBT, 1 Scout, 1 Drone, 1 Engineer. Cost: 30 + 12 + 14 + 18 = 74.
        // This is legal for all seeds.
        return ["mbt", "scout", "drone", "engineer"];
    },

    tick(obs) {
        const units = obs.me.units;
        const enemies = obs.enemies;
        const rules = obs.rules;
        const tick = obs.tick;

        if (units.length === 0) return [];

        const orders = [];
        const myUnits = units.filter(u => u.hp > 0);
        const enemyUnits = enemies.filter(e => e.hp > 0);

        // --- 1. Combat Resolution ---
        for (const unit of myUnits) {
            let target = null;
            let minDistSq = Infinity;

            // Find the closest enemy unit
            for (const enemy of enemyUnits) {
                const dx = unit.x - enemy.x;
                const dy = unit.y - enemy.y;
                const distSq = dx * dx + dy * dy;

                if (distSq < minDistSq) {
                    minDistSq = distSq;
                    target = enemy;
                }
            }

            if (target) {
                // Check if unit can fire at target
                const distToTarget = Math.sqrt(Math.pow(unit.x - target.x, 2) + Math.pow(unit.y - target.y, 2));
                
                if (distToTarget <= rules.kinds[unit.kind].range) {
                    // Check line of sight (LOS)
                    let blocked = false;
                    const sightRange = unit.kind === 'drone' ? 11 : 7;
                    
                    if (distToTarget > sightRange) {
                        continue; // Cannot see, cannot shoot
                    }

                    const steps = Math.ceil(distToTarget);
                    
                    for (let i = 1; i < steps; i++) {
                        const t = unit.x + (target.x - unit.x) * (i / distToTarget);
                        const s = unit.y + (target.y - unit.y) * (i / distToTarget);
                        
                        const tileX = Math.floor(t);
                        const tileY = Math.floor(s);

                        if (tileX >= 0 && tileY < 28 && tileX < 40 && tileY < 28) {
                            if (rules.terrain[tileY][tileX].blocksSight) {
                                blocked = true;
                                break;
                            }
                        }
                    }

                    if (!blocked) {
                        // Fire!
                        if (unit.cooldown <= 0) {
                            if (unit.kind === "artillery") {
                                orders.push({ id: unit.id, fireAt: [target.x, target.y] });
                            } else {
                                orders.push({ id: unit.id, fire: target.id });
                            }
                            unit.cooldown = 0.5; // Fire rate
                        }
                    }
                }
            }
        }

        // --- 2. Movement Phase ---
        for (const unit of myUnits) {
            // Movement logic is handled by the pathfinder, which checks for arrival.
            // We only need to ensure the unit keeps moving toward its goal, 
            // but the goal setting is handled below.
        }

        // --- 3. Post-Tick Cleanup ---
        // Update state for next tick
        obs.me.units = units.filter(u => u.hp > 0);

        return orders;
    },

    // Find the enemy unit with the lowest HP in range
    findFocusTarget(unit, enemies, obs) {
        let lowestHp = Infinity;
        let target = null;

        for (const enemy of enemies) {
            const dx = unit.x - enemy.x;
            const dy = unit.y - enemy.y;
            const distSq = dx * dx + dy * dy;

            const weaponRange = obs.rules.kinds[unit.kind].range;
            
            if (distSq <= weaponRange * weaponRange) {
                if (enemy.hp < lowestHp) {
                    lowestHp = enemy.hp;
                    target = enemy;
                }
            }
        }
        return target;
    },

    // Check if unit is in hill zone
    isInHillZone(unit, hillZone) {
        const unitTileX = Math.floor(unit.x);
        const unitTileY = Math.floor(unit.y);
        return (
            unitTileX >= hillZone.x && 
            unitTileX < hillZone.x + hillZone.w &&
            unitTileY >= hillZone.y && 
            unitTileY < hillZone.y + hillZone.h
        );
    },

    // Check if unit is at waypoint
    isAtWaypoint(unit, waypoint) {
        const unitTileX = Math.floor(unit.x);
        const unitTileY = Math.floor(unit.y);
        const wpX = Math.floor(waypoint[0]);
        const wpY = Math.floor(waypoint[1]);
        return unitTileX === wpX && unitTileY === wpY;
    },
};

// BFS Pathfinding Class
class BFSPathfinder {
    constructor(rules, map) {
        this.rules = rules;
        this.map = map;
    }

    findPath(startX, startY, endX, endY, isAirUnit = false) {
        // If start equals end, return no path
        if (Math.hypot(startX - endX, startY - endY) < 0.15) {
            return [];
        }

        // Queue for BFS
        const queue = [[startX, startY]];
        // Visited set to avoid cycles
        const visited = new Set();
        visited.add(`${Math.floor(startX)},${Math.floor(startY)}`);
        
        // Parent map to reconstruct path
        const parent = new Map();
        parent.set(`${startX},${startY}`, null);

        // Directions: 8 directions for grid movement
        const directions = [[0, -1], [0, 1], [-1, 0], [1, 0], [-1, -1], [-1, 1], [1, -1], [1, 1]];

        while (queue.length > 0) {
            const [x, y] = queue.shift();
            
            // Check if we reached the target
            if (Math.hypot(x - endX, y - endY) < 0.15) {
                // Reconstruct path
                const path = [];
                let current = `${x},${y}`;
                while (current !== null) {
                    const [px, py] = current.split(',').map(Number);
                    path.unshift([px, py]);
                    current = parent.get(current);
                }
                return path;
            }

            // Explore neighbors
            for (const [dx, dy] of directions) {
                const nx = x + dx;
                const ny = y + dy;
                const key = `${nx},${ny}`;

                // Check bounds
                if (nx < 0 || nx >= this.map.w || ny < 0 || ny >= this.map.h) {
                    continue;
                }

                // Check if passable
                if (isAirUnit) {
                    continue; // Air units fly anywhere
                }
                
                const terrainClass = this.map.terrain[ny][nx];
                const speed = this.rules.terrainSpeed[terrainClass];
                
                if (speed <= 0) {
                    continue; // Impassable terrain
                }

                // Check if already visited
                if (visited.has(key)) {
                    continue;
                }

                visited.add(key);
                parent.set(key, `${x},${y}`);
                queue.push([nx, ny]);
            }
        }

        // No path found
        return null;
    }
};

module.exports = controller;
