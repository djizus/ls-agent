import { hash } from "starknet";
import { describe, quoteSale, strkPerEth } from "../src/beasts.ts";
import { BEASTS_TO, BEAST_NFT, DUNGEONS } from "../src/config.ts";
import { head } from "../src/live.ts";
import { DAY, TIERS, TRADE, type Market, curveOf, poolEvents, recentPrice, salesOf, sellable, stakeWorth } from "../src/trade.ts";
import { keys, provider } from "../src/wallet.ts";

const d = DUNGEONS.lootBag;
const owner = process.argv[2] ?? BEASTS_TO ?? keys().address;
const FIRST_BLOCK = 18_100_000;
const STEP = DAY / 4;
const WAITS = [14, 21, 28];
const [CLAIMED, STAKED, TRANSFORMED] = ["BeastClaimed", "BeastStaked", "BeastTransformed"].map((name) => BigInt(hash.getSelectorFromName(name)));
const token = (low: string, high: string) => `${BigInt(low) + (BigInt(high) << 128n)}`;
const mean = (a: number[]) => a.reduce((n, x) => n + x, 0) / a.length;
const middle = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const starts = (from: number, to: number) => Array.from({ length: Math.max(0, Math.floor((to - from) / STEP)) }, (_, i) => from + i * STEP);

const [rate, block] = await Promise.all([strkPerEth(), head()]);
const now = (await provider.getBlock(block)).timestamp;
type Pool = { sales: ReturnType<typeof salesOf>; curve: ReturnType<typeof curveOf>; perDay: number; paid: number };
const load = async (address: string): Promise<Pool> => {
  const [events, quote] = await Promise.all([poolEvents(address, FIRST_BLOCK), quoteSale(address)]);
  const curve = curveOf(quote.delta);
  return { sales: salesOf(events), curve, perDay: curve.doublings / Math.log2(curve.step), paid: quote.paid };
};
const pools: { normal: Pool[]; mega: Pool[] } = { normal: [], mega: [] };
for (const tier of TIERS) for (const kind of ["normal", "mega"] as const) pools[kind].push(await load(d.sell![kind][tier - 1]));

const price = (p: Pool, at: number) => {
  const last = p.sales.filter((s) => s.at <= at).at(-1)!;
  return last.after * 2 ** ((p.curve.doublings * (at - last.at)) / DAY);
};
const market = (p: Pool, at: number): Market => ({ price: price(p, at) * p.paid * rate, step: p.curve.step, perDay: p.perDay, recent: recentPrice(p.sales, at) * p.paid * rate });

const errors = [...pools.normal, ...pools.mega].flatMap((p) => p.sales.slice(1).map((s, i) => Math.abs((p.sales[i].after * 2 ** ((p.curve.doublings * (s.at - p.sales[i].at)) / DAY)) / s.before - 1)));
console.log(`the price formula against ${errors.length} real sales: largest error ${(100 * Math.max(...errors)).toFixed(2)}%`);

const events: { block_number?: number; transaction_hash: string; keys: string[]; data: string[] }[] = [];
for (let next: string | undefined, first = true; first || next; first = false) {
  const page = await provider.getEvents({ address: d.address, keys: [[CLAIMED, STAKED, TRANSFORMED].map((k) => "0x" + k.toString(16))], from_block: { block_number: FIRST_BLOCK }, to_block: "latest", chunk_size: 1000, continuation_token: next });
  events.push(...page.events);
  next = page.continuation_token;
}
const clock = events.filter((e) => BigInt(e.keys[0]) === STAKED).map((e) => [e.block_number!, Number(e.data[1])]);
const secondsPerBlock = (now - clock[0][1]) / (block - clock[0][0]);
const at = (b: number) => now - (block - b) * secondsPerBlock;
const tierOf = new Map<string, number>();
const ended = new Map<string, { at: number; taken: boolean }>();
for (const e of events) {
  const kind = BigInt(e.keys[0]);
  if (kind === CLAIMED) {
    tierOf.set(token(e.keys[2], e.keys[3]), describe(Number(e.data[1]), 1, 1).tier);
    ended.set(token(e.data[7], e.data[8]), { at: at(e.block_number!), taken: true });
  }
  if (kind === TRANSFORMED) ended.set(token(e.keys[1], e.keys[2]), { at: at(e.block_number!), taken: false });
}
console.log("\nstakes taken by other players, a day");
for (const tier of TIERS) {
  const stakes = events.filter((e) => BigInt(e.keys[0]) === STAKED && tierOf.get(token(e.keys[1], e.keys[2])) === tier).map((e) => ({ from: Number(e.data[1]), end: ended.get(token(e.keys[1], e.keys[2])) }));
  const days = stakes.reduce((n, s) => n + Math.max(0, (s.end?.at ?? now) - s.from) / DAY, 0);
  const taken = stakes.filter((s) => s.end?.taken).length;
  console.log(`T${tier}: ${((100 * taken) / days).toFixed(2)}% ± ${((100 * Math.sqrt(taken)) / days).toFixed(2)} (${taken} of ${stakes.length} stakes); the plan uses ${(100 * TRADE.takenPerDay[tier - 1]).toFixed(2)}%`);
}

const RECEIPTS = 15;
async function gas(txs: string[]): Promise<string> {
  const counts = new Map<string, number>();
  for (const tx of txs) counts.set(tx, (counts.get(tx) ?? 0) + 1);
  const fees = [];
  for (const [tx, count] of [...counts].slice(-RECEIPTS)) {
    const receipt = await provider.getTransactionReceipt(tx);
    if (receipt.isSuccess()) fees.push(Number(receipt.actual_fee.amount) / 1e18 / count);
  }
  return `${middle(fees).toFixed(3)} STRK, ${Math.min(...fees).toFixed(3)} to ${Math.max(...fees).toFixed(3)}`;
}
const of = (kind: bigint) => events.filter((e) => BigInt(e.keys[0]) === kind).map((e) => e.transaction_hash);
const sold = [...pools.normal, ...pools.mega].flatMap((p) => p.sales).sort((a, b) => a.at - b.at).flatMap((s) => Array<string>(s.count).fill(s.tx));
console.log(`\ngas a beast, median and range of the last ${RECEIPTS} transactions, other calls in them included`);
for (const [name, txs, used] of [["sale", sold, TRADE.gas.sell], ["stake", of(STAKED), TRADE.gas.stake], ["transformation", of(TRANSFORMED), TRADE.gas.transform]] as const) console.log(`${name}: ${await gas(txs)}; the plan uses ${used}, one more in a batch`);

console.log(`\nwhat a Mega price keeps a week, from the recent price at the start; the plan uses ${TRADE.megaKeepsPerWeek}`);
for (const wait of [7, ...WAITS]) {
  const kept = pools.mega.flatMap((p) => starts(p.sales[0].at + 2 * DAY, now - wait * DAY).map((t) => price(p, t + wait * DAY) / recentPrice(p.sales, t)));
  console.log(`${wait} days: mean ${(mean(kept) ** (7 / wait)).toFixed(2)}, median ${(middle(kept) ** (7 / wait)).toFixed(2)} (${kept.length} overlapping starts)`);
}

const TRANSFER = hash.getSelectorFromName("Transfer");
const mine = new Set<string>();
const received = new Map<string, number>();
for (const keys of [[[TRANSFER], [owner]], [[TRANSFER], [], [owner]]])
  for (let next: string | undefined, first = true; first || next; first = false) {
    const page = await provider.getEvents({ address: BEAST_NFT, keys, from_block: { block_number: FIRST_BLOCK }, to_block: "latest", chunk_size: 1000, continuation_token: next });
    for (const e of page.events) {
      if (BigInt(e.keys[1]) === BigInt(owner)) mine.add(e.transaction_hash);
      else if (BigInt(e.keys[1]) !== BigInt(d.address)) received.set(token(e.keys[3], e.keys[4]), at(e.block_number!));
    }
    next = page.continuation_token;
  }
const WINDOW = 14;
const arriving = TIERS.map((tier) => [...received].filter(([id, when]) => tierOf.get(id) === tier && when > now - WINDOW * DAY).length / WINDOW);
const unlocks = TIERS.map((tier) => {
  const own = events.filter((e) => BigInt(e.keys[0]) === STAKED && BigInt(e.data[0]) === BigInt(owner) && !ended.has(token(e.keys[1], e.keys[2])) && tierOf.get(token(e.keys[1], e.keys[2])) === tier);
  return own.map((e) => Math.max(0, (Number(e.data[2]) - now) / DAY)).sort((a, b) => a - b).slice(d.speciesCount / TIERS.length);
});

const WEEKS = 8;
const VISIT = 2.5;
const IDLE_SELL_AT = 2;
function replay(p: Pool, floor: number, held: (day: number) => number, repeat: number, idle: boolean): number {
  const days = WEEKS * 7;
  const start = recentPrice(p.sales, now) * p.paid * rate;
  const others = p.sales.filter((s) => s.at > now - repeat * DAY && !mine.has(s.tx)).map((s) => ({ day: repeat - (now - s.at) / DAY, count: s.count }));
  const seen = p.sales.map((s) => ({ at: s.at, before: s.before * p.paid * rate }));
  const turns = [
    ...Array.from({ length: days / repeat }, (_, i) => others.map((s) => ({ day: s.day + i * repeat, count: s.count, own: false }))).flat(),
    ...Array.from({ length: Math.floor(days / VISIT) }, (_, i) => ({ day: (i + 1) * VISIT, count: 0, own: true })),
  ].sort((a, b) => a.day - b.day);
  const last = turns.findLast((turn) => turn.own);
  let [price, day, sold, got] = [market(p, now).price, 0, 0, 0];
  for (const turn of turns) {
    price *= 2 ** (p.curve.doublings * (turn.day - day));
    day = turn.day;
    while (idle && price > start * IDLE_SELL_AT) price /= p.curve.step;
    const m = { price, step: p.curve.step, recent: recentPrice(seen, now + day * DAY) };
    const count = turn.own ? sellable(m, Math.floor(held(day)) - sold, turn === last ? 0 : floor) : turn.count;
    if (count) seen.push({ at: now + day * DAY, before: price });
    for (let i = 0; i < count; i++) {
      if (turn.own) got += price - TRADE.gas.sell;
      price /= p.curve.step;
    }
    if (turn.own) sold += count;
  }
  return got;
}
console.log(`\n${WEEKS} weeks of selling the spares of ${owner.slice(0, 8)} every ${VISIT} days down to a share of the recent price, the rest at the end: STRK, T1 to T5, while the other players' last sales repeat`);
for (const kind of ["normal", "mega"] as const) {
  const spares = TIERS.map((_, i) => (day: number) => (kind === "normal" ? arriving[i] * day : unlocks[i].filter((u) => u <= day).length));
  console.log(`${kind === "normal" ? "regulars" : "Megas"}: ${spares.map((held) => Math.floor(held(WEEKS * 7))).join(" ")} to sell; the plan uses ${TRADE.floor[kind].join(" ")}`);
  for (const [name, repeat, idle] of [["last 14 days", 14, false], [`last 14 days, and idle holders sell above ${IDLE_SELL_AT} times the recent price`, 14, true], ["last 28 days", 28, false]] as const)
    for (const floor of [0, 0.5, 0.7, 1]) {
      const got = pools[kind].map((p, i) => replay(p, floor, spares[i], repeat, idle));
      console.log(`${name}, floor ${floor}: ${got.map((x) => x.toFixed(0)).join(" ")}, total ${got.reduce((n, x) => n + x, 0).toFixed(0)}`);
    }
}

console.log("\nthe staking rule on past days: STRK a beast from staking then selling the Mega, against selling the regular that day");
for (const wait of WAITS)
  for (const said of [true, false]) {
    const rows = TIERS.flatMap((tier) => {
      const [normal, mega] = [pools.normal[tier - 1], pools.mega[tier - 1]];
      return starts(Math.max(normal.sales[0].at, mega.sales[0].at) + DAY, now - wait * DAY).flatMap((t) => {
        const sell = market(normal, t).price - TRADE.gas.sell;
        if (stakeWorth(market(mega, t), tier, wait, 0) > sell !== said) return [];
        const survives = Math.exp(-TRADE.takenPerDay[tier - 1] * wait);
        return [{ tier, sell, stake: survives * (market(mega, t + wait * DAY).price - TRADE.gas.sell - TRADE.gas.transform) - TRADE.gas.stake }];
      });
    });
    const won = rows.filter((r) => r.stake > r.sell).length;
    console.log(`${wait} days, the rule says ${said ? "stake" : "sell"}: ${rows.length ? `${rows.length} starts of T${[...new Set(rows.map((r) => r.tier))].join(", T")}, staking made ${mean(rows.map((r) => r.stake)).toFixed(1)}, selling ${mean(rows.map((r) => r.sell)).toFixed(1)}, staking won ${((100 * won) / rows.length).toFixed(0)}%` : "never"}`);
  }
