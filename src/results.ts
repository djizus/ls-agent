import type { dungeonFigures } from "./summary.ts";

type Baseline = { games?: number; mean: number; "30+": number; named?: number };
type Figures = ReturnType<typeof dungeonFigures>[number];

const HEADING = "## Results";
const n = (value: number | null | undefined, digits = 1) => (value == null ? "-" : value.toLocaleString("en", { maximumFractionDigits: digits }));

export const benchTable = (baselines: Record<string, Baseline>, names: Record<string, { name: string }>): string[] => [
  "| Dungeon | Games | Average level | Reach level 30 | Named beasts a game |",
  "|---|---|---|---|---|",
  ...Object.entries(baselines).map(([mode, b]) => `| ${names[mode]?.name ?? mode} | ${n(b.games, 0)} | ${n(b.mean)} | ${n(b["30+"])}% | ${n(b.named)} |`),
];

const cost = (f: Extract<Figures, { strk: number }>) =>
  `${n(f.strk / f.games)} STRK${f.survivor ? ` + ${n(f.survivor / f.games)} SURVIVOR` : ""}${f.usd == null ? "" : ` ($${n(f.usd / f.games, 2)})`}`;

export function resultsSection(date: string, baselines: Record<string, Baseline>, paid: Figures[], names: Record<string, { name: string }>): string {
  return [
    HEADING,
    "",
    `As of ${date}, written by \`npm run stats\`.`,
    "",
    "Paid games so far. Spent a game is the average for moves and loot bags when they were bought, with today's token prices for the dollars:",
    "",
    "| Dungeon | Games | Average level | Best level | Named beasts a game | Spent a game |",
    "|---|---|---|---|---|---|",
    ...paid.map((f) => (f.record ? `| ${f.name} | ${n(f.games, 0)} | ${n(f.mean)} | ${f.best} | ${n(f.slain)} | ${cost(f)} |` : `| ${f.name} | 0 | - | - | - | - |`)),
    "",
    "Practice games with the current rules, on fixed starts:",
    "",
    ...benchTable(baselines, names),
    "",
  ].join("\n");
}

export function withResults(readme: string, section: string): string {
  const start = readme.indexOf(`\n${HEADING}\n`);
  if (start < 0) {
    const before = readme.indexOf("\n## Feature map\n");
    if (before < 0) throw new Error("README.md has no Results section and no Feature map section to put it before");
    return `${readme.slice(0, before + 1)}${section}\n${readme.slice(before + 1)}`;
  }
  const next = readme.indexOf("\n## ", start + 1);
  return `${readme.slice(0, start + 1)}${section}${next < 0 ? "" : `\n${readme.slice(next + 1)}`}`;
}
