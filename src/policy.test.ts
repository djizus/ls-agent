import assert from "node:assert/strict";
import { test } from "node:test";
import { itemOf } from "./items.ts";
import { enrich, type State } from "./play.ts";
import { plan } from "./policy.ts";

const KATANA = 42, FALCHION = 43, SCIMITAR = 44, SHORT_SWORD = 46;
const HOLY_CHESTPLATE = 77, PLATE_MAIL = 79, SHIRT = 21;
const PLATINUM_RING = 6, TITANIUM_RING = 7, GOLD_RING = 8;
const JUNK = [SHIRT, 26, 31, 36, 41, 51, 56, 61, 66, 71, 81, 86, 91, 96, 101];

const gear = (id: number, greatness: number, bonus?: State["bag"][number]["bonus"]) => ({ ...itemOf(id)!, greatness, ...(bonus && { suffix: "of Giant", bonus }) });
const offer = (id: number, price: number) => ({ ...itemOf(id)!, price });
const stats = { strength: 0, dexterity: 20, vitality: 0, intelligence: 0, wisdom: 0, charisma: 10 };

const state = (over: Partial<Parameters<typeof enrich>[0]>): State =>
  enrich({ over: false, level: 20, health: 100, maxHealth: 100, xp: 400, gold: 50, beast: null, statUpgradesAvailable: 0, stats, equipment: [], bag: [], market: [], ambush: 35, ...over });

const REST = [22, 27, 32, 37].map((id) => gear(id, 20));

test("bag items are kept while there is room", () => {
  assert.deepEqual(plan(state({ equipment: [gear(PLATE_MAIL, 5)], bag: [gear(SHIRT, 1)] })).actions, [{ type: "explore", tillDamage: 5 }]);
});

test("a full bag gives up its least useful item for a purchase, and never one with a vitality or charisma bonus", () => {
  const maxed = { equipment: [gear(PLATE_MAIL, 20), ...REST], market: [offer(HOLY_CHESTPLATE, 10)] };
  assert.deepEqual(plan(state({ ...maxed, bag: JUNK.map((id) => gear(id, 1)) })).actions, [
    { type: "drop", item: SHIRT },
    { type: "buy", item: HOLY_CHESTPLATE, equip: true },
    { type: "explore", tillDamage: 5 },
  ]);
  assert.deepEqual(plan(state({ ...maxed, bag: JUNK.map((id) => gear(id, 15, { vitality: 3 })) })).actions, [{ type: "explore", tillDamage: 5 }]);
});

test("a kept piece of a better tier is worn when the worn one is maxed", () => {
  assert.deepEqual(plan(state({ equipment: [gear(PLATE_MAIL, 20)], bag: [gear(HOLY_CHESTPLATE, 1)] })).actions, [{ type: "equip", item: HOLY_CHESTPLATE }, { type: "explore", tillDamage: 5 }]);
  assert.deepEqual(plan(state({ equipment: [gear(PLATE_MAIL, 19)], bag: [gear(HOLY_CHESTPLATE, 1)] })).actions, [{ type: "explore", tillDamage: 5 }]);
});

test("a tier 1 weapon replaces the worn one only when it would catch up by greatness 10, or the worn one is maxed", () => {
  const buys = (worn: number, greatness: number, offered: number) =>
    plan(state({ equipment: [gear(worn, greatness)], market: [offer(offered, 10)] })).actions.some((a) => a.type === "buy" && a.item === offered);
  assert.equal(buys(SHORT_SWORD, 20, KATANA), true);
  assert.equal(buys(SCIMITAR, 16, KATANA), true);
  assert.equal(buys(SCIMITAR, 17, KATANA), false);
  assert.equal(buys(SCIMITAR, 20, KATANA), true);
  assert.equal(buys(SHORT_SWORD, 1, FALCHION), false);
});

test("an armor upgrade is bought with the gold left after a full heal now and half a full heal kept back", () => {
  const maxed = { equipment: [gear(PLATE_MAIL, 20)], market: [offer(HOLY_CHESTPLATE, 10)], health: 60 };
  assert.deepEqual(plan(state({ ...maxed, gold: 19 })).actions, [{ type: "buy", item: HOLY_CHESTPLATE, equip: true }, { type: "potions", qty: 4 }, { type: "explore", tillDamage: 5 }]);
  assert.deepEqual(plan(state({ ...maxed, gold: 18 })).actions, [{ type: "potions", qty: 4 }, { type: "explore", tillDamage: 5 }]);
});

test("below level 5 no gold is kept back to heal: an empty slot is filled with all of it", () => {
  const bare = { market: [offer(HOLY_CHESTPLATE, 10)], health: 60, gold: 10 };
  assert.deepEqual(plan(state({ ...bare, level: 4 })).actions.filter((a) => a.type === "buy"), [{ type: "buy", item: HOLY_CHESTPLATE, equip: true }]);
  assert.deepEqual(plan(state({ ...bare, level: 5 })).actions.filter((a) => a.type === "buy"), []);
});

test("a maxed ring makes way for the next one, bought only with two full heals of gold to spare", () => {
  const maxed = { equipment: [gear(TITANIUM_RING, 20)], market: [offer(GOLD_RING, 10)] };
  assert.deepEqual(plan(state({ ...maxed, gold: 30 })).actions, [{ type: "buy", item: GOLD_RING, equip: true }, { type: "explore", tillDamage: 5 }]);
  assert.deepEqual(plan(state({ ...maxed, gold: 29 })).actions, [{ type: "explore", tillDamage: 5 }]);
  assert.deepEqual(plan(state({ equipment: [gear(TITANIUM_RING, 19)], market: [offer(GOLD_RING, 10)] })).actions, [{ type: "explore", tillDamage: 5 }]);
  assert.deepEqual(plan(state({ ...maxed, bag: [gear(PLATINUM_RING, 5)] })).actions, [{ type: "equip", item: PLATINUM_RING }, { type: "explore", tillDamage: 5 }]);
  assert.deepEqual(plan(state({ equipment: [gear(GOLD_RING, 20)], bag: [gear(TITANIUM_RING, 20)] })).actions, [{ type: "equip", item: TITANIUM_RING }, { type: "explore", tillDamage: 5 }]);
  assert.deepEqual(plan(state({ equipment: [gear(TITANIUM_RING, 20)], bag: [gear(GOLD_RING, 20)] })).actions, [{ type: "explore", tillDamage: 5 }]);
});

test("a drop that takes vitality or charisma away is counted before healing and pricing", () => {
  const maxed = { equipment: [gear(PLATE_MAIL, 20), ...REST], market: [offer(HOLY_CHESTPLATE, 10)] };
  const stash = JUNK.slice(1).map((id) => gear(id, 15, { vitality: 3 }));
  const sturdy = state({ ...maxed, maxHealth: 115, health: 105, bag: [gear(SHIRT, 15, { vitality: 1 }), ...stash] });
  assert.deepEqual(plan(sturdy).actions, [{ type: "drop", item: SHIRT }, { type: "buy", item: HOLY_CHESTPLATE, equip: true }, { type: "explore", tillDamage: 5 }]);
  const charming = state({ ...maxed, health: 60, gold: 19, bag: [gear(SHIRT, 15, { charisma: 1 }), ...stash] });
  assert.deepEqual(plan(charming).actions, [{ type: "drop", item: SHIRT }, { type: "buy", item: HOLY_CHESTPLATE, equip: true }, { type: "potions", qty: 4 }, { type: "explore", tillDamage: 5 }]);
});

const beast = (health: number) => ({ id: 29, name: "Dragon", baseName: "Dragon", tier: 1, type: "Blade" as const, level: 30, health, specialPrefix: null, specialSuffix: null, isCollectable: false });
const hits = (yours: number, normal: number, crit: number, spare: { id: number; hit: { normal: number; crit: number } }[] = []) => ({ yours: { normal: yours, crit: 2 * yours }, theirs: Array.from({ length: 5 }, () => ({ normal, crit })), spare, arms: [] as { id: number; hit: { normal: number; crit: number } }[] });

test("a fight that can be lost is taken one exchange at a time, while winning it is at most 35 points less likely than escaping", () => {
  const twoBlows = { beast: beast(100), hits: hits(50, 10, 200), health: 100 };
  assert.deepEqual(plan(state({ ...twoBlows, level: 20 })).actions, [{ type: "attack", tillHealth: 99 }]);
  assert.deepEqual(plan(state({ ...twoBlows, level: 40, stats: { ...stats, dexterity: 40 } })).actions, [{ type: "flee" }]);
  assert.deepEqual(plan(state({ ...twoBlows, level: 40, stats: { ...stats, dexterity: 20 } })).actions, [{ type: "attack", tillHealth: 99 }]);
  assert.deepEqual(plan(state({ beast: beast(50), hits: hits(50, 200, 400), health: 1 })).actions, [{ type: "attack" }]);
  assert.deepEqual(plan(state({ beast: beast(1000), hits: hits(4, 200, 400), health: 100, stats: { ...stats, dexterity: 0 } })).actions, [{ type: "attack", tillHealth: 99 }]);
});

const warlock = (health: number, suffix = "Whisper") => ({ ...beast(health), id: 1, name: `"Pain ${suffix}" Warlock`, baseName: "Warlock", type: "Magic" as const, specialPrefix: "Pain", specialSuffix: suffix, isCollectable: true });

test("the Pain Whisper Warlock is fought whenever a win is possible, however long the fight, and fled only when none is", () => {
  const sure = { level: 40, stats: { ...stats, dexterity: 40 }, health: 100 };
  assert.deepEqual(plan(state({ ...sure, beast: beast(100), hits: hits(50, 10, 200) })).actions, [{ type: "flee" }]);
  assert.deepEqual(plan(state({ ...sure, beast: warlock(100), hits: hits(50, 10, 200) })).actions, [{ type: "attack", tillHealth: 99 }]);
  assert.deepEqual(plan(state({ ...sure, beast: warlock(100, "Bane"), hits: hits(50, 10, 200) })).actions, [{ type: "flee" }]);
  assert.deepEqual(plan(state({ ...sure, beast: beast(1000), hits: hits(10, 0, 0) })).actions, [{ type: "flee" }]);
  assert.deepEqual(plan(state({ ...sure, beast: warlock(1000), hits: hits(10, 0, 0) })).actions, [{ type: "attack" }]);
  assert.deepEqual(plan(state({ ...sure, beast: warlock(100), hits: hits(1, 100, 200) })).actions, [{ type: "flee" }]);
});

test("against the Pain Whisper Warlock any weapon in the bag that makes a win likelier is taken, whatever its tier", () => {
  const armed = { bag: [gear(SCIMITAR, 10)], health: 100, hits: { ...hits(10, 60, 60), arms: [{ id: SCIMITAR, hit: { normal: 150, crit: 300 } }] } };
  assert.deepEqual(plan(state({ ...armed, beast: beast(140) })).actions, [{ type: "flee" }]);
  assert.deepEqual(plan(state({ ...armed, beast: warlock(140) })).actions, [{ type: "equip", item: SCIMITAR }]);
});

test("a move never holds more than 15 actions: a purchase that does not fit waits", () => {
  const better = [17, 22, 27, 32, 37];
  const busy = state({
    level: 60,
    gold: 500,
    maxHealth: 550,
    health: 500,
    statUpgradesAvailable: 6,
    stats: { strength: 0, dexterity: 30, vitality: 30, intelligence: 0, wisdom: 0, charisma: 29 },
    equipment: [gear(SHORT_SWORD, 20), ...JUNK.slice(0, 5).map((id) => gear(id, 20)), gear(TITANIUM_RING, 20), gear(3, 20)],
    bag: [KATANA, ...better, ...JUNK.slice(5, 14)].map((id) => gear(id, 1)),
    market: [offer(GOLD_RING, 1), offer(1, 1)],
  });
  const actions = plan(busy).actions;
  assert.equal(actions.length, 15);
  assert.deepEqual(actions.at(-1), { type: "explore", tillDamage: 5 });
  assert.equal(actions.filter((a) => a.type === "upgrade").length, 4);
  assert.equal(actions.filter((a) => a.type === "equip").length, 6);
  assert.equal(actions.filter((a) => a.type === "buy").length, 1);
});

test("armor that takes less from this beast is put on in the fight when that beats staying, the free strike counted", () => {
  const other = JUNK.slice(0, 5);
  const spare = (normal: number, crit: number) => other.map((id) => ({ id, hit: { normal, crit } }));
  const stuck = { stats: { ...stats, dexterity: 0 }, bag: other.map((id) => gear(id, 20)) };
  const long = state({ ...stuck, beast: beast(500), health: 300, hits: hits(50, 40, 80, spare(4, 8)) });
  assert.deepEqual(plan(long).actions, other.map((item) => ({ type: "equip", item })));
  const short = state({ ...stuck, beast: beast(100), health: 100, level: 30, hits: hits(50, 60, 120, spare(55, 110)) });
  assert.deepEqual(plan(short).actions, [{ type: "attack", tillHealth: 99 }]);
});

test("after the fight the real armor goes back on", () => {
  assert.deepEqual(plan(state({ equipment: [gear(SHIRT, 20)], bag: [gear(HOLY_CHESTPLATE, 20)] })).actions, [{ type: "equip", item: HOLY_CHESTPLATE }, { type: "explore", tillDamage: 5 }]);
});

test("the chance to escape counts every failed try as a hit taken", () => {
  const cornered = state({ level: 4, health: 100, stats: { ...stats, dexterity: 3 }, beast: beast(1000), hits: hits(4, 60, 60) });
  assert.match(plan(cornered).why, /94% to escape/);
});

const GHOST_WAND = 9, WARHAMMER = 72;

test("once a tier 1 weapon is maxed, the type that covers its weak matchup is bought with three full heals to spare and carried", () => {
  const first = { equipment: [gear(KATANA, 20), gear(PLATE_MAIL, 5)], market: [offer(WARHAMMER, 10), offer(GHOST_WAND, 10)] };
  assert.deepEqual(plan(state({ ...first, gold: 40 })).actions, [{ type: "buy", item: GHOST_WAND, equip: false }, { type: "explore", tillDamage: 5 }]);
  assert.deepEqual(plan(state({ ...first, gold: 39 })).actions, [{ type: "explore", tillDamage: 5 }]);
  assert.deepEqual(plan(state({ ...first, bag: [gear(GHOST_WAND, 3)] })).actions, [{ type: "equip", item: GHOST_WAND }, { type: "explore", tillDamage: 5 }]);
});

test("the weapon that wins the fight is taken up when that beats staying, the free strike counted", () => {
  const carried = { equipment: [gear(GHOST_WAND, 3)], bag: [gear(KATANA, 20)], stats: { ...stats, dexterity: 0 }, beast: beast(300), health: 300 };
  const strong = { ...hits(10, 20, 40), arms: [{ id: KATANA, hit: { normal: 100, crit: 200 } }] };
  assert.deepEqual(plan(state({ ...carried, hits: strong })).actions, [{ type: "equip", item: KATANA }]);
  const weak = { ...hits(10, 20, 40), arms: [{ id: KATANA, hit: { normal: 8, crit: 16 } }] };
  assert.deepEqual(plan(state({ ...carried, hits: weak })).actions, [{ type: "attack", tillHealth: 299 }]);
});

test("a stat point goes to vitality before dexterity while max health is not above 98 of 100 hits an explore can deal", () => {
  const slow = { stats: { ...stats, dexterity: 0 }, statUpgradesAvailable: 1 };
  const spent = (over: Parameters<typeof state>[0]) => plan(state({ ...slow, ...over })).actions[0];
  assert.deepEqual(spent({ maxHealth: 477, health: 477 }), { type: "upgrade", stat: "vitality", amount: 1 });
  assert.deepEqual(spent({ maxHealth: 478, health: 478 }), { type: "upgrade", stat: "dexterity", amount: 1 });
  const armored = { equipment: [PLATE_MAIL, ...REST.map((g) => g.id)].map((id) => gear(id, 20)) };
  assert.deepEqual(spent({ ...armored, maxHealth: 293, health: 293 }), { type: "upgrade", stat: "vitality", amount: 1 });
  assert.deepEqual(spent({ ...armored, maxHealth: 294, health: 294 }), { type: "upgrade", stat: "dexterity", amount: 1 });
});
