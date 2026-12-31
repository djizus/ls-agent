import { type Call, hash } from "starknet";
import { type Beast, batched, inventory, quoteSale, strkPerEth } from "./beasts.ts";
import { BEAST_NFT, DUNGEONS } from "./config.ts";
import { head, simulate } from "./live.ts";
import { provider } from "./wallet.ts";

export const TRADE = {
  places: 207,
  wait: { days: 3, perPlace: 0.4223 },
  takenPerDay: [0.0015, 0.004, 0.007, 0.009, 0.011],
  megaKeepsPerWeek: 0.8,
  floor: { normal: [0.5, 1, 1, 1, 1], mega: [1, 1, 1, 1, 1] },
  marketShare: 0.5,
  recentDays: 7,
  leastPaid: 0.9,
  gas: { sell: 0.05, stake: 0.08, transform: 0.1 },
};
const HISTORY_DAYS = 30;
const BLOCKS_PER_DAY = 52_000;
export const DAY = 86_400;
export const TIERS = [1, 2, 3, 4, 5];
const SWAPPED = ["SwapNFTInPair", "SpotPriceUpdate", "DeltaUpdate"].map((name) => hash.getSelectorFromName(name));

type Curve = { step: number; doublings: number; at: number };
type Sale = { tx: string; at: number; count: number; before: number; after: number };
export type Market = { price: number; step: number; perDay: number; recent: number };
type Markets = { normal: Market[]; mega: Market[] };
type Stake = { beast: Beast; waitDays: number; survives: number };
type Lot = { tier: number; mega: boolean; beasts: Beast[] };
type Choice = { transform: Beast[]; stake: Stake[]; sell: Lot[]; hold: Beast[]; keep: Beast[] };

export function curveOf(delta: bigint): Curve {
  return { step: Number(delta >> 88n) / 1e9, doublings: (Number((delta >> 48n) & ((1n << 40n) - 1n)) / 1e9) * DAY, at: Number(delta & ((1n << 48n) - 1n)) };
}

type Raw = { transaction_hash: string; keys: string[]; data: string[] };
export function salesOf(events: Raw[]): Sale[] {
  const [swaps, spots, deltas] = SWAPPED.map((key) => events.filter((e) => BigInt(e.keys[0]) === BigInt(key)));
  return swaps.map((swap, i) => {
    const [count, after, curve] = [Number(swap.data[2]), Number(spots[i].data[0]) / 1e18, curveOf(BigInt(deltas[i].data[0]))];
    return { tx: swap.transaction_hash, at: curve.at, count, before: after * curve.step ** count, after };
  });
}

export function recentPrice(sales: Pick<Sale, "at" | "before">[], now: number): number {
  const lately = sales.filter((s) => s.at <= now && s.at > now - TRADE.recentDays * DAY);
  const read = lately.length ? lately : sales.filter((s) => s.at <= now).slice(-1);
  return read.length ? Math.exp(read.reduce((n, s) => n + Math.log(s.before), 0) / read.length) : 0;
}

export async function poolEvents(pool: string, from: number): Promise<Raw[]> {
  const events: Raw[] = [];
  for (let token: string | undefined, first = true; first || token; first = false) {
    const page = await provider.getEvents({ address: pool, keys: [SWAPPED], from_block: { block_number: from }, to_block: "latest", chunk_size: 1000, continuation_token: token });
    events.push(...page.events);
    token = page.continuation_token;
  }
  return events;
}

async function market(pool: string, from: number, rate: number, now: number): Promise<Market> {
  const [quote, events] = await Promise.all([quoteSale(pool), poolEvents(pool, from)]);
  const curve = curveOf(quote.delta);
  return { price: (Number(quote.price) / 1e18) * rate, step: curve.step, perDay: curve.doublings / Math.log2(curve.step), recent: recentPrice(salesOf(events), now) * quote.paid * rate };
}

export function sellable(m: Pick<Market, "price" | "step" | "recent">, held: number, floor: number): number {
  const least = Math.max(m.recent * floor, TRADE.gas.sell);
  let count = 0;
  while (count < held && m.price / m.step ** count >= least) count++;
  return count;
}

const survival = (tier: number, days: number) => Math.exp(-TRADE.takenPerDay[tier - 1] * days);

export function stakeWorth(m: Market, tier: number, waitDays: number, ahead: number): number {
  const days = waitDays + ahead / (m.perDay * TRADE.marketShare);
  const sold = Math.min(m.recent, m.price) * TRADE.megaKeepsPerWeek ** (days / 7);
  return survival(tier, waitDays) * (sold - TRADE.gas.sell - TRADE.gas.transform) - TRADE.gas.stake;
}

export const waitOf = (reserved: number) => TRADE.wait.days + TRADE.wait.perPlace * reserved;
const strongest = (a: Beast, b: Beast) => b.level - a.level || b.health - a.health;

export function choose(beasts: Beast[], reserved: Record<number, number>, markets: Markets, now: number): Choice {
  const out: Choice = { transform: beasts.filter((b) => b.state === "staked" && !b.queued && b.transformsAt! <= now), stake: [], sell: [], hold: [], keep: [] };
  const regulars: Beast[] = [];
  const megas: Beast[] = [];
  const ahead = TIERS.map(() => 0);
  const places = { ...reserved };
  const stake = (beast: Beast) => {
    const waitDays = waitOf(places[beast.species]++);
    out.stake.push({ beast, waitDays, survives: survival(beast.tier, waitDays) });
  };
  for (const species of [...new Set(beasts.map((b) => b.species))].sort((a, b) => a - b)) {
    const own = beasts.filter((b) => b.species === species);
    const of = (state: Beast["state"]) => own.filter((b) => b.state === state).sort(strongest);
    const [best, ...rest] = of("held");
    const [mega, ...more] = of("mega");
    const coming = of("staked").length;
    out.keep.push(...[best, mega].filter(Boolean));
    if (rest.length && !mega && !coming && places[species] < TRADE.places) stake(rest.shift()!);
    ahead[own[0].tier - 1] += more.length + Math.max(0, coming - (mega ? 0 : 1));
    regulars.push(...rest);
    megas.push(...more);
  }
  for (const tier of TIERS) {
    const [normal, mega] = [markets.normal[tier - 1], markets.mega[tier - 1]];
    const spare = regulars.filter((b) => b.tier === tier).sort((a, b) => places[a.species] - places[b.species] || strongest(a, b));
    const left = spare.filter((b) => {
      if (places[b.species] >= TRADE.places || stakeWorth(mega, tier, waitOf(places[b.species]), ahead[tier - 1]) <= normal.price - TRADE.gas.sell) return true;
      ahead[tier - 1]++;
      stake(b);
      return false;
    });
    for (const [held, m, isMega] of [[left, normal, false], [megas.filter((b) => b.tier === tier), mega, true]] as const) {
      const weakest = [...held].sort(strongest).reverse();
      const count = sellable(m, weakest.length, TRADE.floor[isMega ? "mega" : "normal"][tier - 1]);
      if (count) out.sell.push({ tier, mega: isMega, beasts: weakest.slice(0, count) });
      out.hold.push(...weakest.slice(count));
    }
  }
  return out;
}

const u256 = (n: bigint) => ["0x" + (n & ((1n << 128n) - 1n)).toString(16), "0x" + (n >> 128n).toString(16)];
const id = (b: Beast) => u256(BigInt(b.tokenId));
const approve = (to: string, b: Beast): Call => ({ contractAddress: BEAST_NFT, entrypoint: "approve", calldata: [to, ...id(b)] });

export function tradeCalls(dungeon: string, owner: string, { transform, stake }: Pick<Choice, "transform" | "stake">, sales: { pool: string; beasts: Beast[]; least: bigint }[]): Call[] {
  return [
    ...transform.map((b) => ({ contractAddress: dungeon, entrypoint: "transform_beast", calldata: id(b) })),
    ...stake.flatMap(({ beast }) => [approve(dungeon, beast), { contractAddress: dungeon, entrypoint: "stake_beast", calldata: id(beast) }]),
    ...sales.flatMap(({ pool, beasts, least }) => [
      ...beasts.map((b) => approve(pool, b)),
      { contractAddress: pool, entrypoint: "swap_nfts_for_token_with_property_check", calldata: ["0x" + beasts.length.toString(16), ...beasts.flatMap(id), ...u256(least), owner, "0x0", "0x0", "0x0"] },
    ]),
  ];
}

export async function tradePlan(owner: string) {
  const d = DUNGEONS.lootBag;
  const now = Date.now() / 1000;
  const [beasts, rate, block] = await Promise.all([inventory(owner).then((held) => held.lootBag), strkPerEth(), head()]);
  const species = [...new Set(beasts.map((b) => b.species))];
  const reserved = Object.fromEntries(await batched(species, async (s) => [s, Number((await provider.callContract({ contractAddress: d.address, entrypoint: "transformation_reservations", calldata: [String(s)] }))[0])]));
  const markets = await batched([...d.sell!.normal, ...d.sell!.mega], (pool) => market(pool, block - HISTORY_DAYS * BLOCKS_PER_DAY, rate, now));
  const choice = choose(beasts, reserved, { normal: markets.slice(0, TIERS.length), mega: markets.slice(TIERS.length) }, now);
  const sales = choice.sell.map((lot) => {
    const { price, step } = markets[TIERS.length * Number(lot.mega) + lot.tier - 1];
    const strk = lot.beasts.reduce((n, _, i) => n + price / step ** i, 0);
    return { ...lot, pool: d.sell![lot.mega ? "mega" : "normal"][lot.tier - 1], strk, least: BigInt(Math.floor((strk / rate) * TRADE.leastPaid * 1e18)) };
  });
  const calls = tradeCalls(d.address, owner, choice, sales);
  const [checked] = calls.length ? await simulate(owner, [calls]) : [null];
  return { address: owner, ...choice, sell: sales.map(({ least: _, pool: __, ...lot }) => lot), calls, fee: checked?.strk ?? 0, revert: checked?.revert ?? null };
}
