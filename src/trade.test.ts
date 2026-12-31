import assert from "node:assert/strict";
import { test } from "node:test";
import { hash } from "starknet";
import { type Beast, describe, quoteSale } from "./beasts.ts";
import { BEAST_NFT, DUNGEONS } from "./config.ts";
import { DAY, TRADE, type Market, choose, curveOf, recentPrice, salesOf, sellable, stakeWorth, tradeCalls, waitOf } from "./trade.ts";
import { provider } from "./wallet.ts";

const NOW = 1_800_000_000;
const beast = (species: number, tokenId: string, level: number, more: Partial<Beast> = {}): Beast => ({ ...describe(species, 1, 1), tokenId, level, health: 100, minted: 0, state: "held", transformsAt: null, queued: false, ...more });
const market = (price: number, more: Partial<Market> = {}): Market => ({ price, step: 1.25, perDay: 2, recent: price, ...more });
const all = (m: Market) => [m, m, m, m, m];
const dear = { normal: all(market(10)), mega: all(market(1)) };
const cheap = { normal: all(market(1)), mega: all(market(100)) };
const ids = (beasts: Beast[]) => beasts.map((b) => b.tokenId);
const plan = (beasts: Beast[], markets = dear, reserved = 10) => {
  const c = choose(beasts, Object.fromEntries(beasts.map((b) => [b.species, reserved])), markets, NOW);
  return { transform: ids(c.transform), stake: ids(c.stake.map((s) => s.beast)), sell: c.sell.map((s) => [s.tier, s.mega, ids(s.beasts)]), hold: ids(c.hold), keep: ids(c.keep) };
};

test("keeps the strongest regular, stakes the second for the species' Mega, and sells the rest", () => {
  assert.deepEqual(plan([beast(96, "0x1", 20), beast(96, "0x2", 50), beast(96, "0x3", 40)]), { transform: [], stake: ["0x3"], sell: [[5, false, ["0x1"]]], hold: [], keep: ["0x2"] });
});

test("never stakes or sells the only regular of a species", () => {
  assert.deepEqual(plan([beast(79, "0x1", 36)], cheap), { transform: [], stake: [], sell: [], hold: [], keep: ["0x1"] });
});

test("keeps the strongest Mega of a species and sells the others", () => {
  const megas = [beast(96, "0x1", 20, { state: "mega" }), beast(96, "0x2", 50, { state: "mega" })];
  assert.deepEqual(plan(megas), { transform: [], stake: [], sell: [[5, true, ["0x1"]]], hold: [], keep: ["0x2"] });
});

test("beyond the first Mega a spare is staked only where its Mega pays more than selling it now, and a place is left", () => {
  const beasts = [beast(96, "0x1", 50), beast(96, "0x2", 40), beast(96, "0x3", 60, { state: "mega" })];
  assert.deepEqual(plan(beasts, cheap).stake, ["0x2"]);
  assert.deepEqual(plan(beasts, dear).stake, []);
  assert.deepEqual(plan(beasts, cheap, TRADE.places).stake, []);
  assert.deepEqual(plan([...beasts, beast(96, "0x4", 30)], cheap, TRADE.places - 1).stake, ["0x2"]);
});

test("transforms a stake once its time has come", () => {
  assert.deepEqual(plan([beast(96, "0x1", 50, { state: "staked", transformsAt: NOW }), beast(97, "0x2", 50, { state: "staked", transformsAt: NOW + 1 })]).transform, ["0x1"]);
});

test("sells while the price stays at its share of the recent one or more and above the gas, weakest first, and holds the rest", () => {
  assert.equal(sellable({ price: 10, step: 2, recent: 10 }, 5, 0.5), 2);
  assert.equal(sellable({ price: 4.9, step: 2, recent: 10 }, 5, 0.5), 0);
  assert.equal(sellable({ price: TRADE.gas.sell, step: 2, recent: 0 }, 5, 1), 1);
  const spares = [beast(96, "0x1", 50), beast(96, "0x2", 40), beast(96, "0x3", 30), beast(96, "0x4", 20), beast(96, "0x5", 60, { state: "mega" })];
  const { sell, hold } = plan(spares, { normal: all(market(20, { step: 2, recent: 10 })), mega: all(market(1)) });
  assert.deepEqual([sell, hold], [[[5, false, ["0x4", "0x3"]]], ["0x2"]]);
});

test("T1 regulars sell down to half the recent price; the regulars of other tiers and every spare Mega sell at the recent price or more, and are held below it", () => {
  const sold = (species: number, state: Beast["state"], price: number) => {
    const spares = ["1", "2", "3", "4"].map((n) => beast(species, `0x${n}`, 60 - Number(n), { state }));
    const markets = all(market(price, { recent: 10, step: 1.5 }));
    const rest = [...spares, beast(species, "0x9", 70, { state: "mega" })];
    const { sell } = choose(rest, { [species]: TRADE.places }, { normal: markets, mega: markets }, NOW);
    return sell.flatMap((lot) => lot.beasts).length;
  };
  const tiers = [78, 80, 82, 84, 86];
  assert.deepEqual(tiers.map((s) => describe(s, 1, 1).tier), [1, 2, 3, 4, 5]);
  assert.deepEqual(tiers.map((s) => sold(s, "held", 7.5)), [2, 0, 0, 0, 0]);
  assert.deepEqual(tiers.map((s) => sold(s, "held", 9.9)), [2, 0, 0, 0, 0]);
  assert.deepEqual(tiers.map((s) => sold(s, "held", 10)), [2, 1, 1, 1, 1]);
  assert.deepEqual(tiers.map((s) => sold(s, "mega", 9.9)), [0, 0, 0, 0, 0]);
  assert.deepEqual(tiers.map((s) => sold(s, "mega", 10)), [1, 1, 1, 1, 1]);
});

test("a stake is worth less the longer the wait, the more Megas wait to be sold before it, and the likelier its tier is taken", () => {
  const m = market(100);
  assert.equal(+stakeWorth(m, 1, 7, 0).toFixed(2), +(Math.exp(-0.0105) * (80 - TRADE.gas.sell - TRADE.gas.transform) - TRADE.gas.stake).toFixed(2));
  assert.ok(stakeWorth(m, 1, 14, 0) < stakeWorth(m, 1, 7, 0));
  assert.ok(stakeWorth(m, 1, 7, 5) < stakeWorth(m, 1, 7, 0));
  assert.ok(stakeWorth(m, 5, 7, 0) < stakeWorth(m, 1, 7, 0));
  assert.equal(stakeWorth(market(500, { recent: 100 }), 1, 7, 0), stakeWorth(m, 1, 7, 0));
});

const event = (name: string, ...data: string[]) => ({ transaction_hash: "0x1", keys: [hash.getSelectorFromName(name)], data });
const REAL = [
  event("SwapNFTInPair", "0x6b1f980594de", "0x0", "0x3"),
  event("SpotPriceUpdate", "0x1cd41fc26d93"),
  event("DeltaUpdate", "0x458d25b5000000111d00006b24fefe"),
  event("SwapNFTInPair", "0x9f26b7eedf05", "0x0", "0x2"),
  event("SpotPriceUpdate", "0x45be4c8d8e73"),
  event("DeltaUpdate", "0x458d25b5000000111d00006b2afc7b"),
];

test("two real sales: the price after the first, grown by the pool's curve, is the price before the second", () => {
  const [first, second] = salesOf(REAL);
  const { step, doublings } = curveOf(BigInt(REAL[2].data[0]));
  assert.deepEqual([step, +doublings.toFixed(4)], [1.166878133, 0.3785]);
  assert.deepEqual([first.count, second.count], [3, 2]);
  assert.ok(Math.abs((first.after * 2 ** ((doublings * (second.at - first.at)) / DAY)) / second.before - 1) < 1e-6);
});

test("the recent price is the mean of the last 7 days' sales, or the last sale before them", () => {
  const sale = (daysAgo: number, before: number) => ({ at: NOW - daysAgo * DAY, before });
  assert.equal(+recentPrice([sale(9, 50), sale(5, 1), sale(1, 4)], NOW).toFixed(6), 2);
  assert.equal(+recentPrice([sale(20, 7), sale(9, 50)], NOW).toFixed(6), 50);
  assert.equal(recentPrice([], NOW), 0);
});

test("one transaction transforms, then approves and stakes, then approves and sells for no less than the least accepted", () => {
  const id = "0x2" + "0".repeat(31) + "1";
  assert.deepEqual(tradeCalls("0xd", "0xme", { transform: [beast(96, "0x7", 50)], stake: [{ beast: beast(97, id, 40), waitDays: 1, survives: 1 }] }, [{ pool: "0xf", beasts: [beast(97, "0x8", 1), beast(97, "0x9", 1)], least: 255n }]), [
    { contractAddress: "0xd", entrypoint: "transform_beast", calldata: ["0x7", "0x0"] },
    { contractAddress: BEAST_NFT, entrypoint: "approve", calldata: ["0xd", "0x1", "0x2"] },
    { contractAddress: "0xd", entrypoint: "stake_beast", calldata: ["0x1", "0x2"] },
    { contractAddress: BEAST_NFT, entrypoint: "approve", calldata: ["0xf", "0x8", "0x0"] },
    { contractAddress: BEAST_NFT, entrypoint: "approve", calldata: ["0xf", "0x9", "0x0"] },
    { contractAddress: "0xf", entrypoint: "swap_nfts_for_token_with_property_check", calldata: ["0x2", "0x8", "0x0", "0x9", "0x0", "0xff", "0x0", "0xme", "0x0", "0x0", "0x0"] },
  ]);
});

test("what a pool says it pays for a beast is after its own fee and the collection's royalty", async () => {
  const quote = await quoteSale(DUNGEONS.lootBag.sell!.normal[0]);
  assert.ok(quote.royalty > 0n && quote.protocolFee > 0n);
  assert.equal(quote.paid.toFixed(4), "0.9025");
});

test("the wait worked out from a species' reserved places is the contract's", async () => {
  const read = async (entrypoint: string, species: string) => Number((await provider.callContract({ contractAddress: DUNGEONS.lootBag.address, entrypoint, calldata: [species] }))[0]);
  for (const species of ["79", "106"]) assert.ok(Math.abs(waitOf(await read("transformation_reservations", species)) - (await read("next_transformation_period", species)) / DAY) < 0.05);
});
