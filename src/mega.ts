import type { Call } from "starknet";
import { type Beast, inventory, quoteSale, strkPerEth } from "./beasts.ts";
import { BEAST_NFT, DUNGEONS } from "./config.ts";
import { simulate } from "./live.ts";
import { provider } from "./wallet.ts";

export const MEGA_PLACES = 207;
const TAKEN_PER_DAY = 0.008;
const DAY = 86_400;
const TIERS = [1, 2, 3, 4, 5];

type Place = { reserved: number; waitDays: number };
type Stake = { beast: Beast; waitDays: number; survives: number };
type Choice = { transform: Beast[]; stake: Stake[]; keep: Beast[]; spares: Beast[] };

const survival = (days: number) => Math.exp(-TAKEN_PER_DAY * days);

export function choose(beasts: Beast[], places: Record<number, Place>, now: number): Choice {
  const out: Choice = { transform: beasts.filter((b) => b.state === "staked" && !b.queued && b.transformsAt! <= now), stake: [], keep: [], spares: [] };
  for (const species of [...new Set(beasts.map((b) => b.species))].sort((a, b) => a - b)) {
    const own = beasts.filter((b) => b.species === species);
    const [best, ...rest] = own.filter((b) => b.state === "held").sort((a, b) => b.level - a.level || b.health - a.health);
    if (!best) continue;
    out.keep.push(best);
    const place = places[species];
    if (rest.length && own.every((b) => b.state === "held") && place.reserved < MEGA_PLACES) out.stake.push({ beast: rest.shift()!, waitDays: place.waitDays, survives: survival(place.waitDays) });
    out.spares.push(...rest);
  }
  return out;
}

const u256 = (id: string) => ["0x" + (BigInt(id) & ((1n << 128n) - 1n)).toString(16), "0x" + (BigInt(id) >> 128n).toString(16)];

export function megaCalls(dungeon: string, { transform, stake }: Pick<Choice, "transform" | "stake">): Call[] {
  return [
    ...transform.map((b) => ({ contractAddress: dungeon, entrypoint: "transform_beast", calldata: u256(b.tokenId) })),
    ...stake.flatMap(({ beast }) => [
      { contractAddress: BEAST_NFT, entrypoint: "approve", calldata: [dungeon, ...u256(beast.tokenId)] },
      { contractAddress: dungeon, entrypoint: "stake_beast", calldata: u256(beast.tokenId) },
    ]),
  ];
}

export async function megaPlan(owner: string) {
  const d = DUNGEONS.lootBag;
  const beasts = (await inventory(owner)).lootBag;
  const read = async (entrypoint: string, species: number) => Number((await provider.callContract({ contractAddress: d.address, entrypoint, calldata: [String(species)] }))[0]);
  const places: Record<number, Place> = {};
  for (const species of new Set(beasts.map((b) => b.species))) {
    const [reserved, wait] = await Promise.all([read("transformation_reservations", species), read("next_transformation_period", species)]);
    places[species] = { reserved, waitDays: wait / DAY };
  }
  const choice = choose(beasts, places, Date.now() / 1000);
  const rate = await strkPerEth();
  const spares = [];
  for (const tier of TIERS) {
    const own = choice.spares.filter((b) => b.tier === tier);
    if (!own.length) continue;
    const reach = own.reduce((n, b) => n + survival(places[b.species].waitDays), 0) / own.length;
    const [regular, mega] = await Promise.all([quoteSale(d.sell!.normal[tier - 1], own.length), quoteSale(d.sell!.mega[tier - 1], own.length)]);
    spares.push({ tier, count: own.length, sellNow: regular * rate, asMegas: mega * rate * reach });
  }
  const calls = megaCalls(d.address, choice);
  const [checked] = calls.length ? await simulate(owner, [calls]) : [null];
  return { address: owner, ...choice, spares, calls, fee: checked?.strk ?? 0, revert: checked?.revert ?? null };
}
