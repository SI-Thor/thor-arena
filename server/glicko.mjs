// Glicko-2 rating updates (Mark Glickman). Ratings start 1500/350/0.06;
// Thor Arena seeds new bots at 1200 to mirror the reference ladder's floor.
const SCALE = 173.7178;
export function glicko2(player, results, tau = 0.5) {
  // player: {rating, rd, vol}; results: [{oppRating, oppRd, score}] score 1/0.5/0
  const mu = (player.rating - 1500) / SCALE;
  const phi = player.rd / SCALE;
  const g = (p) => 1 / Math.sqrt(1 + (3 * p * p) / (Math.PI * Math.PI));
  const E = (m, mj, pj) => 1 / (1 + Math.exp(-g(pj) * (m - mj)));
  if (!results.length) {
    const phiStar = Math.sqrt(phi * phi + player.vol * player.vol);
    return { rating: player.rating, rd: Math.min(phiStar * SCALE, 350), vol: player.vol };
  }
  let vInv = 0, deltaSum = 0;
  for (const r of results) {
    const muj = (r.oppRating - 1500) / SCALE, phij = r.oppRd / SCALE;
    const e = E(mu, muj, phij);
    vInv += g(phij) ** 2 * e * (1 - e);
    deltaSum += g(phij) * (r.score - e);
  }
  const v = 1 / vInv;
  const delta = v * deltaSum;
  // volatility via Illinois algorithm
  const a = Math.log(player.vol ** 2);
  const f = (x) => {
    const ex = Math.exp(x);
    return (ex * (delta ** 2 - phi ** 2 - v - ex)) / (2 * (phi ** 2 + v + ex) ** 2) - (x - a) / (tau ** 2);
  };
  let A = a, B;
  if (delta ** 2 > phi ** 2 + v) B = Math.log(delta ** 2 - phi ** 2 - v);
  else { let k = 1; while (f(a - k * tau) < 0) k++; B = a - k * tau; }
  let fA = f(A), fB = f(B);
  for (let i = 0; i < 100 && Math.abs(B - A) > 1e-6; i++) {
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) { A = B; fA = fB; } else fA /= 2;
    B = C; fB = fC;
  }
  const vol = Math.exp(A / 2);
  const phiStar = Math.sqrt(phi ** 2 + vol ** 2);
  const phiNew = 1 / Math.sqrt(1 / phiStar ** 2 + 1 / v);
  const muNew = mu + phiNew ** 2 * deltaSum;
  return {
    rating: Math.round(muNew * SCALE + 1500),
    rd: Math.round(Math.min(phiNew * SCALE, 350) * 10) / 10,
    vol: Math.round(vol * 10000) / 10000,
  };
}
