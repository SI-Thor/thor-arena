const controller = {
    hello(h) {
        // Reset state if necessary, though this controller is stateless.
    },

    tick(obs) {
        const units = obs.me.units;
        const enemies = obs.enemies;
        const rules = obs.rules;
        const tick = obs.tick;
        const rng = obs.rng();

        if (units.length === 0) return [];

        // --- 1. Check for Win/Loss ---
        if (enemies.length === 0) return [];

        // --- 2. Movement Phase ---
        const myUnits = units.filter(u => u.hp > 0);
        const enemyUnits = enemies.filter(e => e.hp > 0);

        for (const unit of myUnits) {
            if (unit.hp <= 0) continue;

            let targetPos;
            let moveSpeed = 3.4;
            let maxSpeed = 3.4;

            if (unit.kind === 'drone') {
                // Drone flies toward the enemy's current position
                const target = enemyUnits[0];
                targetPos = { x: target.x, y: target.y };
                moveSpeed = 7.0;
                maxSpeed = 7.0;
            } else {
                // Ground unit moves toward the hill center (40.5, 14.5)
                targetPos = { x: 40.5, y: 14.5 };
            }

            let dx = targetPos.x - unit.x;
            let dy = targetPos.y - unit.y;
            let dist = Math.sqrt(dx * dx + dy * dy);

            if (dist < 1e-6) {
                // Reached the target, move to a safe spot if stuck on a tile
                if (unit.kind !== 'drone') {
                    // Try moving sideways
                    const sidewaysX = unit.x + 0.5;
                    const sidewaysY = unit.y + 0.5;
                    const terrain = rules.terrainSpeed[Math.floor(sidewaysY)][Math.floor(sidewaysX)];
                    if (terrain > 0) {
                        unit.x = sidewaysX;
                        unit.y = sidewaysY;
                    }
                }
                continue;
            }

            // Normalize direction and scale by speed
            dx /= dist;
            dy /= dist;
            
            // Apply speed limit
            dx *= Math.min(moveSpeed, maxSpeed);
            dy *= Math.min(moveSpeed, maxSpeed);

            // --- Pathfinding Check ---
            const moveDist = Math.min(dist, 1.0); // Move 1 tile max per tick
            
            const nextX = unit.x + dx * moveDist;
            const nextY = unit.y + dy * moveDist;

            // Check bounds
            if (nextX < 0 || nextX >= 40 || nextY < 0 || nextY >= 28) {
                // Keep unit within bounds
                unit.x = Math.max(0.5, Math.min(40.5, nextX));
                unit.y = Math.max(0.5, Math.min(27.5, nextY));
                continue;
            }

            // Check terrain passability for movement
            const tileX = Math.floor(nextX);
            const tileY = Math.floor(nextY);
            
            const terrainClass = rules.terrainSpeed[tileY][tileX];

            if (unit.kind !== 'drone' && terrainClass === 0) {
                // Blocked by impassable terrain.
                // Since we move only 1 tile, if we hit a wall, we stop movement in this direction.
                // A more complex steering algorithm would be needed here for true wall-sliding, 
                // but stopping movement is safer than pushing through walls.
                continue;
            }

            // Move the unit
            unit.x = nextX;
            unit.y = nextY;
        }

        // --- 3. Combat Resolution ---
        for (const unit of myUnits) {
            if (unit.hp <= 0) continue;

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
                // Check line of sight (LOS)
                let blocked = false;
                const sightRange = unit.kind === 'drone' ? 11 : 7;
                
                const dx_to_target = target.x - unit.x;
                const dy_to_target = target.y - unit.y;
                const dist_to_target = Math.sqrt(dx_to_target * dx_to_target + dy_to_target * dy_to_target);

                if (dist_to_target > sightRange) {
                    // Cannot see the enemy, cannot shoot.
                    continue;
                }

                // Check terrain between unit and target
                const steps = Math.ceil(dist_to_target);
                
                for (let i = 1; i < steps; i++) {
                    const t = unit.x + (target.x - unit.x) * (i / dist_to_target);
                    const s = unit.y + (target.y - unit.y) * (i / dist_to_target);
                    
                    const tileX = Math.floor(t);
                    const tileY = Math.floor(s);

                    // Check bounds before accessing terrain data
                    if (tileX >= 0 && tileY < 28 && tileX < 40 && tileY < 28) {
                        if (rules.terrainSpeed[tileY][tileX] === 0) {
                            blocked = true;
                            break;
                        }
                    }
                }

                if (!blocked) {
                    // Fire!
                    if (unit.cooldown <= 0) {
                        unit.cooldown = 0.5; // Fire rate (approx 2 shots per second)
                        // Since we iterate over all units, this ensures combat resolution is fair.
                    }
                }
            }
        }

        // --- 4. Post-Tick Cleanup ---
        // Update state for next tick
        obs.me.units = units.filter(u => u.hp > 0);
        
        return [];
    },

    draft(h) {
        const costs = {
            "mbt": 30,
            "scout": 12,
            "artillery": 28,
            "engineer": 18,
            "drone": 14,
            "support": 20,
            "aa": 22,
        };

        const availableKinds = ["mbt", "scout", "artillery", "engineer", "drone", "support", "aa"];
        
        let draft = [];
        let currentCost = 0;
        let unitsDrawn = 0;

        // Sort available kinds by cost to prioritize cheaper units
        const sortedKinds = availableKinds.sort((a, b) => costs[a] - costs[b]);

        // Attempt to build the draft
        for (const kind of sortedKinds) {
            if (currentCost + costs[kind] <= h.seed) {
                draft.push(kind);
                currentCost += costs[kind];
                unitsDrawn++;
            }
        }

        // Fallback: If the draft is empty, return the default squad (mbt, scout, scout, drone, engineer)
        if (draft.length === 0) {
            const defaultDraft = ["mbt", "scout", "scout", "drone", "engineer"];
            // Note: In a real game, we would flag this as an error, but here we return a valid draft.
            return defaultDraft;
        }

        return draft;
    },
};

module.exports = controller;
