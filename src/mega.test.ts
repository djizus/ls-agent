import assert from "node:assert/strict";
import { test } from "node:test";
import { type Beast, describe } from "./beasts.ts";
import { BEAST_NFT } from "./config.ts";
import { MEGA_PLACES, choose, megaCalls } from "./mega.ts";

const NOW = 1_800_000_000;
const beast = (species: number, tokenId: string, level: number, more: Partial<Beast> = {}): Beast => ({ ...describe(species, 1, 1), tokenId, level, health: 100, minted: 0, state: "held", transformsAt: null, queued: false, ...more });
const open = { reserved: 10, waitDays: 0 };
const ids = (beasts: Beast[]) => beasts.map((b) => b.tokenId);
const plan = (beasts: Beast[], place = open) => {
  const c = choose(beasts, Object.fromEntries(beasts.map((b) => [b.species, place])), NOW);
  return { transform: ids(c.transform), stake: ids(c.stake.map((s) => s.beast)), keep: ids(c.keep), spares: ids(c.spares) };
};

test("keeps the strongest regular, stakes the second, and leaves the rest as spares", () => {
  assert.deepEqual(plan([beast(96, "0x1", 20), beast(96, "0x2", 50), beast(96, "0x3", 40)]), { transform: [], stake: ["0x3"], keep: ["0x2"], spares: ["0x1"] });
});

test("never stakes the only regular of a species", () => {
  assert.deepEqual(plan([beast(79, "0x1", 36)]), { transform: [], stake: [], keep: ["0x1"], spares: [] });
});

test("stakes nothing for a species that has a Mega, a stake, or no place left", () => {
  const two = [beast(96, "0x1", 50), beast(96, "0x2", 40)];
  const none = { transform: [], stake: [], keep: ["0x1"], spares: ["0x2"] };
  assert.deepEqual(plan([...two, beast(96, "0x3", 60, { state: "mega" })]), none);
  assert.deepEqual(plan([...two, beast(96, "0x3", 60, { state: "staked", transformsAt: NOW + 1 })]), none);
  assert.deepEqual(plan(two, { reserved: MEGA_PLACES, waitDays: 90 }), none);
});

test("transforms a stake once its time has come", () => {
  assert.deepEqual(plan([beast(96, "0x1", 50, { state: "staked", transformsAt: NOW }), beast(97, "0x2", 50, { state: "staked", transformsAt: NOW + 1 })]).transform, ["0x1"]);
});

test("a longer wait survives less often", () => {
  const survives = (waitDays: number) => choose([beast(96, "0x1", 50), beast(96, "0x2", 40)], { 96: { reserved: 0, waitDays } }, NOW).stake[0].survives;
  assert.deepEqual([survives(0), +survives(20).toFixed(2), +survives(70).toFixed(2)], [1, 0.85, 0.57]);
});

test("approves each beast before its stake, after the transformations", () => {
  const id = "0x2" + "0".repeat(31) + "1";
  assert.deepEqual(megaCalls("0xd", { transform: [beast(96, "0x7", 50)], stake: [{ beast: beast(97, id, 40), waitDays: 1, survives: 1 }] }), [
    { contractAddress: "0xd", entrypoint: "transform_beast", calldata: ["0x7", "0x0"] },
    { contractAddress: BEAST_NFT, entrypoint: "approve", calldata: ["0xd", "0x1", "0x2"] },
    { contractAddress: "0xd", entrypoint: "stake_beast", calldata: ["0x1", "0x2"] },
  ]);
});
