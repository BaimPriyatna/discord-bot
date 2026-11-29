/**
 * Auction balancing simulation (no Discord, no database).
 *
 *   node scripts/simulate-auction.js --tier bronze --n 3000 --seed 1
 *   node scripts/simulate-auction.js --tier silver --mode proxy --proxy-shading 0.9 --proxy-luck 0
 *
 * Modes:
 *   bots   six bots only (default): measures early-win rate, price/value, per-bot win rate
 *   proxy  one rational "human" proxy bidding shading * publicExpectedValue + five bots:
 *          measures what an average player earns against the room
 */
import { createAuctionContext } from '../src/modules/auction/core/pool.js';
import { createRng } from '../src/modules/auction/core/rng.js';
import {
  createAuction, startRound, placeBid, runBotBids, endBidding, resolveAuction,
} from '../src/modules/auction/core/engine.js';
import { buildPublicSnapshot, expectedValue } from '../src/modules/auction/core/public-info.js';
import { measureCalibration } from '../src/modules/auction/core/calibration.js';

function parseArgs(argv) {
  const out = { tier: 'bronze', n: 2000, seed: 1, mode: 'bots', 'proxy-shading': 0.9, 'proxy-luck': 0 };
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i].replace(/^--/, '');
    const raw = argv[i + 1];
    out[key] = Number.isNaN(Number(raw)) ? raw : Number(raw);
  }
  return out;
}

const mean = xs => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
function percentile(xs, p) {
  if (xs.length === 0) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
}
const pct = x => `${(x * 100).toFixed(1)}%`;

function proxyBid(ctx, state, seat, shading) {
  const snapshot = buildPublicSnapshot(state, ctx.pool);
  const tierCfg = ctx.config.tiers[state.tier];
  const target = Math.min(shading * expectedValue(snapshot, ctx.stats), seat.funds);
  const opening = tierCfg.openingBid;
  const inc = tierCfg.minRaiseIncrement;
  if (target < opening) return;
  const snapped = opening + Math.floor((target - opening) / inc) * inc;
  if (seat.bid === 0 ? snapped >= opening : snapped >= seat.bid + inc) placeBid(ctx, state, seat.id, snapped);
}

function runOne(ctx, args, index) {
  const rng = createRng(`${args.seed}:${index}`);
  const humans = args.mode === 'proxy'
    ? [{ id: 'proxy', name: 'Proxy', luck: args['proxy-luck'], funds: 1e9 }]
    : [];
  const state = createAuction({ id: `sim-${index}`, tier: args.tier, humans, ctx, rng });
  const proxy = state.seats.find(s => s.id === 'proxy');

  let ended = null;
  for (let round = 1; round <= ctx.config.rounds.total; round++) {
    startRound(ctx, state);
    if (proxy) proxyBid(ctx, state, proxy, args['proxy-shading']);
    runBotBids(ctx, state, rng);
    ended = endBidding(ctx, state);
    if (ended.done) break;
  }
  const result = resolveAuction(ctx, state, rng);
  return { state, result, ended };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const ctx = createAuctionContext();

  if (args.calibrate !== undefined) {
    console.log('valueCalibration check (put `suggested` into config.tiers[tier].valueCalibration):');
    for (const tier of Object.keys(ctx.config.tiers)) {
      const m = measureCalibration(ctx, tier, { n: 3000, rng: createRng(`calibrate:${tier}`) });
      console.log(`  ${tier.padEnd(7)} bias ${pct(m.bias)}  expected ${m.meanExpected.toFixed(0)}  true ${m.meanTrue.toFixed(0)}  suggested ${m.suggested}`);
    }
    return;
  }
  const tierCfg = ctx.config.tiers[args.tier];
  if (!tierCfg) throw new Error(`Unknown tier ${args.tier}`);

  const earlyByRound = {};
  const itemCounts = [];
  const attempts = [];
  const totals = [];
  const ratios = [];
  const margins = [];
  const botAppear = {};
  const botWins = {};
  const proxy = { wins: 0, nets: [], winMargins: [] };
  let noWinner = 0;
  let swapAuctions = 0;

  for (let i = 0; i < args.n; i++) {
    const { state, result } = runOne(ctx, args, i);
    itemCounts.push(state.board.items.length);
    attempts.push(state.board.attempts);
    totals.push(result.totalValue);
    if (result.swaps.length > 0) swapAuctions++;

    if (result.reason === 'early_win') earlyByRound[result.round] = (earlyByRound[result.round] ?? 0) + 1;

    for (const s of state.seats.filter(x => x.kind === 'bot')) botAppear[s.name] = (botAppear[s.name] ?? 0) + 1;

    if (!result.winner) {
      noWinner++;
      continue;
    }
    ratios.push(result.winner.price / result.totalValue);
    margins.push((result.totalValue - result.winner.price) / result.winner.price);
    if (result.winner.kind === 'bot') botWins[result.winner.name] = (botWins[result.winner.name] ?? 0) + 1;

    if (args.mode === 'proxy') {
      if (result.winner.seatId === 'proxy') {
        proxy.wins++;
        proxy.nets.push(result.totalValue - result.winner.price);
        proxy.winMargins.push((result.totalValue - result.winner.price) / result.winner.price);
      } else {
        proxy.nets.push(0);
      }
    }
  }

  const n = args.n;
  const earlyTotal = Object.values(earlyByRound).reduce((s, x) => s + x, 0);
  console.log(`\n=== Auction simulation: tier=${args.tier} mode=${args.mode} n=${n} seed=${args.seed} ===`);
  console.log(`band ${tierCfg.valueBand.join('-')}  opening ${tierCfg.openingBid}  increment ${tierCfg.minRaiseIncrement}`);
  console.log(`items/board       mean ${mean(itemCounts).toFixed(1)}  min ${Math.min(...itemCounts)}  max ${Math.max(...itemCounts)}`);
  console.log(`board attempts    mean ${mean(attempts).toFixed(1)}  p95 ${percentile(attempts, 0.95)}  max ${Math.max(...attempts)}`);
  console.log(`board value       mean ${mean(totals).toFixed(0)}  p10 ${percentile(totals, 0.1)}  p90 ${percentile(totals, 0.9)}`);
  console.log(`early win         total ${pct(earlyTotal / n)}  by round: ${[1, 2, 3, 4].map(r => `R${r} ${pct((earlyByRound[r] ?? 0) / n)}`).join('  ')}`);
  console.log(`no winner         ${pct(noWinner / n)}`);
  console.log(`price / value     mean ${mean(ratios).toFixed(3)}  p10 ${percentile(ratios, 0.1).toFixed(3)}  p50 ${percentile(ratios, 0.5).toFixed(3)}  p90 ${percentile(ratios, 0.9).toFixed(3)}`);
  console.log(`winner margin     mean ${pct(mean(margins))} of price (value - price)`);
  console.log(`luck swaps        ${pct(swapAuctions / n)} of auctions had a Final Unveil swap`);

  console.log('\nbot win rate (wins / appearances):');
  for (const name of Object.keys(botAppear).sort()) {
    console.log(`  ${name.padEnd(18)} ${pct((botWins[name] ?? 0) / botAppear[name])}  (${botWins[name] ?? 0}/${botAppear[name]})`);
  }

  if (args.mode === 'proxy') {
    console.log(`\nproxy (shading ${args['proxy-shading']}, luck ${args['proxy-luck']}):`);
    console.log(`  win rate           ${pct(proxy.wins / n)}`);
    console.log(`  margin when wins   ${pct(mean(proxy.winMargins))} of price`);
    console.log(`  net per auction    ${mean(proxy.nets).toFixed(1)} chips (${pct(mean(proxy.nets) / mean(totals))} of mean board value)`);
  }
}

main();
