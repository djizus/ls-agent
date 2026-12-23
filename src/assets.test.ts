import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { beastArt, icon, lootArt, statArt } from "../web/art.js";
import { NAMES } from "./beast.ts";
import { STATS } from "./codec.ts";
import { ITEMS } from "./items.ts";

async function missing(urls: string[]): Promise<string[]> {
  const gone: string[] = [];
  for (let i = 0; i < urls.length; i += 10) {
    await Promise.all(
      urls.slice(i, i + 10).map(async (url) => {
        const res = await fetch(url, { method: "HEAD" });
        if (!res.ok || !res.headers.get("content-type")?.startsWith("image/")) gone.push(url);
      }),
    );
  }
  return gone.sort();
}

test("every item has art on the site", async () => {
  assert.deepEqual(await missing(ITEMS.map((i) => lootArt(i.name))), []);
});

test("every beast has a portrait on the site", async () => {
  assert.deepEqual(await missing(NAMES.map((n) => beastArt(n))), []);
});

test("every ability has an icon on the site", async () => {
  assert.deepEqual(await missing(STATS.map(statArt)), []);
});

test("every icon the page shows is on the site", async () => {
  assert.deepEqual(await missing(Object.values(icon)), []);
});

test("the page's script compiles", () => {
  const script = readFileSync(new URL("../web/index.html", import.meta.url), "utf8").match(/<script type="module">(.*)<\/script>/s)![1];
  const { status, stderr } = spawnSync(process.execPath, ["--check", "--input-type=module", "-"], { input: script, encoding: "utf8" });
  assert.equal(status, 0, stderr);
});
