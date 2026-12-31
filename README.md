# ls-agent

A bot that plays Loot Survivor 2, a dungeon game on the Starknet blockchain. It picks each move with fixed rules, pays for it from its own wallet, and keeps the beasts it kills. It can play several games at once and send their moves in one transaction, which splits the network fee.

You watch it on a page your own machine serves, at http://127.0.0.1:4100. With the key, you also start games and trade beasts from there.

![The page while practice games run](docs/page.webp)

| Trade the beasts | Pick the next games |
|---|---|
| ![The plan Trade proposes, before signing](docs/trade.webp) | ![The Play panel with one bag picked twice](docs/play.webp) |
| Trade plans what pays most for the Loot Dungeon beasts today: turn a staked beast into a Mega, stake, sell or hold. You sign once, in your own wallet. | Choose a number of Beast Mode games and any loot bags for sale, the same bag several times if you like. The page states the cost before it spends. |

## Results

As of 2026-12-23, written by `npm run stats`.

Paid games so far. Spent a game is the average for moves and loot bags when they were bought, with today's token prices for the dollars:

| Dungeon | Games | Average level | Best level | Named beasts a game | Spent a game |
|---|---|---|---|---|---|
| Beast Mode | 1,016 | 15.8 | 43 | 1.8 | 1.2 STRK ($0.06) |
| Loot Bag | 36 | 24.1 | 42 | 5.3 | 2.4 STRK + 35.6 SURVIVOR ($1.39) |

Practice games with the current rules, on fixed starts:

| Dungeon | Games | Average level | Reach level 30 | Named beasts a game |
|---|---|---|---|---|
| Beast Mode | 10,000 | 16.4 | 9.3% | 2 |
| Loot Bag | 10,000 | 18 | 10.9% | 2.9 |

## Setup

You need Node 22.18 or newer and openssl.

```
npm install
npm link                 # puts ls-agent on your PATH
mkdir -p ~/.config/ls-agent && echo "LS_TOKEN=$(openssl rand -hex 32)" >> ~/.config/ls-agent/env   # the key for actions
ls-agent start           # the page and the API on :4100; keep it running
ls-agent play --practice beast 5   # in another terminal: practice games cost nothing
```

To play paid games, fund the wallet the service made:

1. `ls-agent wallet` prints its address. Send STRK there, then run `ls-agent deploy`.
2. `ls-agent play beast 5` plays five Beast Mode games.
3. Loot Dungeon games start from a loot bag, bought with SURVIVOR. Each beast claimed in Beast Mode pays the wallet 10 to 14 SURVIVOR; Loot Dungeon claims pay none. You can also send SURVIVOR to the address.

`var/wallet.json` holds the private key in plain text. Whoever reads it owns the funds, so back it up and keep it private.

To keep the service running after you log out, set `WorkingDirectory` and the node path in `deploy/ls-agent.service` to match this checkout, then:

```
ln -s "$PWD/deploy/ls-agent.service" ~/.config/systemd/user/
systemctl --user enable --now ls-agent
loginctl enable-linger $USER
```

### Settings

The service and the commands read `~/.config/ls-agent/env`, one `NAME=value` a line. A variable set in the shell wins over the file.

| Variable | Default | Meaning |
|---|---|---|
| `LS_TOKEN` | unset | The key every action needs. Unset, the service refuses every action |
| `LS_SEATS` | 1 | Paid games played at once, sharing one transaction per round |
| `LS_BEASTS_TO` | unset | Account that receives every beast once claimed, and whose beasts the page lists. Unset, they stay in the wallet |
| `LS_HOST`, `LS_PORT` | 127.0.0.1, 4100 | Where the service listens |
| `LS_VAR_DIR` | `var/` | Where the wallet, database and caches live. End it with a slash |
| `LS_RPC_URL` | public node | Starknet RPC |
| `LS_PACE_MS` | 0 | Pause between a decision and its move |

Anyone who reaches the service can read the page and its `GET` routes. Every action needs `Authorization: Bearer <LS_TOKEN>`, which `ls-agent` sends for you.

## What it spends

- **Moves.** Each one costs a little STRK, the network's token, so a long game costs more than a short one.
- **Tickets.** A Beast Mode game takes one. With less than one left, the bot buys 10, and refuses if they cost more than 2 STRK.
- **Loot bags.** A Loot Dungeon game buys one with SURVIVOR, for at most the `--max` you give. The cycle pays at most 100.
- **Floor.** The bot never spends its last 20 STRK: below that it sends nothing, and the games of the run stop.

`ls-agent cycle` plays 40 Beast Mode games, then the best bag:

```
  40 Beast Mode games
      │
      ▼
  the best loot bag costs ≤ 100 SURVIVOR
  and the wallet has enough?
      ├──yes──► buy it, play one Loot Dungeon game ──► done
      └──no───► skip it and say why ─────────────────► done
```

A minute after a game ends, the bot settles it on chain and claims the beasts it killed. After a restart, an unfinished game resumes with the next run that asks for its dungeon and, in the Loot Dungeon, its bag. A run stops by itself if its local state differs from the contract.

## Commands

Every command but `start` and `bench` talks to the running service, which plays one run at a time.

| Command | What it does |
|---|---|
| `ls-agent start` | Runs the service: the page, the API and every run |
| `ls-agent play beast 40` | Plays 40 Beast Mode games |
| `ls-agent play lootBag 7273 7273 3378 --max 100` | Buys bag 7273 twice and 3378 once, each for at most 100 SURVIVOR, and plays a game on each. Buys nothing if the pool holds too few, a bag costs more than `--max`, or the wallet is short |
| `ls-agent play beast 10 lootBag 7273 --max 90` | Both dungeons in one run |
| `ls-agent play --practice beast 20 lootBag 5` | Practice games, for nothing |
| `ls-agent cycle` | Runs one cycle, drawn above |
| `ls-agent stop` | Ends the run and the cycle after the current move |
| `ls-agent status` | What runs now, the live games, the cycle's last step, and whether the key is accepted |
| `ls-agent logs` | Follows the current run to its end, as `play` and `cycle` do |
| `ls-agent wallet` | Address, STRK, tickets and SURVIVOR |
| `ls-agent deploy` | Deploys the wallet's account |
| `ls-agent beasts [address]` | The beasts held, staked and to claim |
| `ls-agent trade [address]` | Prints the trade plan and sends nothing |
| `ls-agent send-beasts <address>` | Sends every beast the wallet holds to the address |
| `ls-agent bag 7273` | A bag's price, whether the pool holds it, and a simulated purchase |
| `ls-agent rank` | Ranks the bags new in the pool, in the background |
| `ls-agent rules` | The rules the service plays with, and which differ from `src/rules.json` |
| `ls-agent rules set fightRisk=0.25` | Changes a rule for every game started after |
| `ls-agent bench fightRisk=0.25 --games 20000` | Compares a rule change with the current rules on the same practice starts. `--dungeon lootBag` uses Loot Dungeon starts |
| `ls-agent collect <game id>` | Settles a game and claims its beasts, which runs do by themselves |
| `ls-agent quote <game id>` | What settling a game would cost, simulated |

## Feature map

What the page does, and where.

| Feature | How to reach it |
|---|---|
| Live games | `/` shows one card per game, with the bot's last decisions and their odds. With no live game, it shows the latest one. |
| One game in the official spectator | "Details" on a card, or a game in the list. "Back to live" returns; "Reload" helps when the spectator opened too early. The bar below shows the last decision or how the game ended. |
| Past games | "Games" on the left, "Beast" or "Loot": six figures, the three best games, then the newest. "More" lists all. A gold skull marks a game with a beast claimed or to claim. |
| Wallet | "Wallet" on the right: STRK (red under the floor), tickets, SURVIVOR and the cycle's step. |
| Beasts | "Beasts" on the right: held, to claim, Megas, staked, when the next Mega is ready, and what the pools pay. "Collection" opens them all on lootsurvivor.io. |
| Trade beasts | "Trade" under "Beasts", with the key. "Sign" hands one transaction to the browser wallet that owns the beasts. |
| Loot bags | "Loot bags" on the right: the price of a bag and the best 25 for sale, by level or named kills. |
| Refresh | "Refresh" by the bags or in Play, with the key: ranks the new bags and plans the trade again. |
| Play, cycle, stop | `/#play` asks for the key once and keeps it in that browser until "Forget key"; "Play" then stays in the Wallet head. Play and Cycle ask before they spend. "Stop" shows while a run goes. |
| Contract check | A red line at the top when the daily check of the engine against the contract failed or is over 2 days old. |

How Trade decides: it keeps the strongest regular beast and one Mega of each species, and stakes the second strongest for that Mega. It stakes any other beast only where its Mega should pay more than selling now. It sells the rest, and holds those whose price is under what the pool paid lately (under half of it for T1 regulars), since each sale lowers the price of the next. Sales pay in ETH and fail if the pool pays much less than the plan said.

MIT licence.
