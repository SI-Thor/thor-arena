const controller = {
    hello(h) {
        // Initialization logic if needed, currently empty.
    },

    tick(obs) {
        const units = obs.me.units;
        const enemies = obs.enemies;
        const rules = obs.rules;
        const tick = obs.tick;
        const rng = obs.rng();

        if (units.length === 0) return [];

        // --- 1. Check for Win/Loss ---
        if (enemies.length === 0) {
            return []; // Should be handled by the game loop, but safe to return early.
        }

        // --- 2. AI Logic ---
        const myUnits = units.filter(u => u.hp > 0);
        const enemyUnits = enemies.filter(e => e.hp > 0);

        // Check for loss
        if (myUnits.length === 0) return [];

        // Check for win (no enemy units left)
        if (enemyUnits.length === 0) return [];

        // --- 3. Movement and Combat ---
        for (const unit of myUnits) {
            if (unit.hp <= 0) continue;

            // Movement Phase
            let targetPos;

            if (unit.kind === 'drone') {
                // Drone flies toward the enemy's current position
                const target = enemyUnits[0];
                targetPos = { x: target.x, y: target.y};
            } else {
                // Ground unit moves toward the hill center
                const hillCenter = {
                    x: 40.5,
                    y: 14.5,
                };
                targetPos = hillCenter;
            }

            // Pathfinding (Simple Steering)
            const speed = unit.kind === 'drone' ? 7.0 : 3.4;
            const maxSpeed = unit.kind === 'drone' ? 7.0 : 3.4;
            
            let dx = targetPos.x - unit.x;
            let dy = targetPos.y - unit.y;
            let dist = Math.sqrt(dx * dx + dy * dy);

            if (dist > 0) {
                // Normalize direction and scale by speed
                dx /= dist;
                dy /= dist;
                
                // Apply speed limit
                dx *= Math.min(speed, maxSpeed);
                dy *= Math.min(speed, maxSpeed);
            }

            // Check Passability (Move only if the next tile is passable)
            const moveDist = Math.min(Math.sqrt(dx * dx + dy * dy), 1.0); // Move 1 tile max per tick
            
            if (moveDist > 0) {
                const nextX = unit.x + dx * moveDist;
                const nextY = unit.y + dy * moveDist;

                // Check terrain passability
                const tileX = Math.floor(nextX);
                const tileY = Math.floor(nextY);
                
                // Check bounds (shouldn't happen often if movement is slow)
                if (tileX >= 40 || tileY >= 28 || tileX < 0 || tileY < 0) continue;

                const terrainClass = rules.terrainSpeed[tileY][tileX];
                
                // Ground units cannot move onto impassable terrain (0 means passable)
                if (unit.kind !== 'drone' && terrainClass === 0) {
                    // Blocked, try moving sideways if blocked by a wall
                    const currentX = unit.x + dx * moveDist;
                    const currentY = unit.y + dy * moveDist;
                    
                    // Check if moving sideways is possible
                    const sidewaysX = unit.x + (unit.x - targetPos.x) * 0.5;
                    const sidewaysY = unit.y + (unit.y - targetPos.y) * 0.5;

                    const sidewaysTileX = Math.floor(sidewaysX);
                    const sidewaysTileY = Math.floor(sidewaysY);
                    
                    if (rules.terrainSpeed[sidewaysTileY][sidewaysTileX] > 0) {
                        // Move sideways
                        unit.x = sidewaysX;
                        unit.y = sidewaysY;
                    }
                } else {
                    // Move forward
                    unit.x = nextX;
                    unit.y = nextY;
                }
            }
        }

        // --- 4. Combat Resolution ---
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
                // Check line of sight (simple check: no terrain between unit and target)
                let blocked = false;
                const sightRange = unit.kind === 'drone' ? 11 : 7;
                
                // Check tiles along the line of sight
                const steps = Math.ceil(Math.sqrt((unit.x - target.x)**2 + (unit.y - target.y)**2));
                
                for (let i = 1; i < steps; i++) {
                    const t = unit.x + (target.x - unit.x) * (i / steps);
                    const s = unit.y + (target.y - unit.y) * (i / steps);
                    
                    // Check terrain passability for sight
                    const tileX = Math.floor(t);
                    const tileY = Math.floor(s);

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
                        
                        // Find the next enemy unit to shoot (simple targeting)
                        const shootTarget = enemyUnits.find(e => e.hp > 0);
                        if (shootTarget) {
                            unit.cooldown = 0.5;
                            // Assuming damage/10 is the formula, and damage vs heavy armor is handled by the sim.
                            // We just need to report the shot.
                            // (The sim handles damage calculation and hit registration.)
                        }
                    }
                }
            }
        }
        
        // --- 5. Post-Tick Cleanup ---
        // Check for deaths
        const survivingUnits = units.filter(u => u.hp > 0);
        
        // Update state for next tick
        obs.me.units = survivingUnits;
        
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

        // Sort available kinds by cost to prioritize cheaper units
        const sortedKinds = availableKinds.sort((a, b) => costs[a] - costs[b]);

        for (const kind of sortedKinds) {
            if (currentCost + costs[kind] <= h.seed) {
                draft.push(kind);
                currentCost += costs[kind];
            }
        }

        // Check if draft is valid (must have at least 1 unit)
        if (draft.length === 0) {
            return [];
        }

        return draft;
    },
};

// Export the controller object
module.exports = controller;
