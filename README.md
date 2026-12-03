# Dungeon Crawl: The Health Floor

A multiplayer d20 tabletop RPG about how nations pay for health care, for a Grade 12 health and global policy class.
The teacher hosts a table as Game Master; students join from phones or laptops with a five-letter code,
pick a nation (health system) and a D&D-style class, and play through a campaign together in real time.

## Features

- **Multiplayer:** live tables over WebSockets. Join with a code or invite link; reconnects automatically.
- **Server-side dice:** every d20 check, boss damage roll, death save and free dice-tray roll (`2d6+3`, `4d6kh3`, `2d20kl1`) is rolled on the server and posted to the table log, so nobody can fudge a roll.
- **D&D mechanics:** stat modifiers, DCs, proficiency (+2 for the right class), advantage and disadvantage, natural 20 crits and natural 1 "Mimic" fumbles, boss fights with HP and AC, death saves, per-floor class abilities, XP.
- **Four campaigns**, five floors each (two events, a boss and a quest question per floor):
  1. *The Health Floor*: the original crawl (outbreak, aging, recession, pharma, pandemic)
  2. *The Pandemic Spire*: surveillance, supply chains, hospital surge, vaccines, the long tail
  3. *The Pharma Labyrinth*: generics, insulin, antibiotic resistance, gene therapy, patents
  4. *The Road to Universal Coverage*: primary care, maternal health, brain drain, climate, UHC
- **Saving:** every change is saved to Postgres (or JSON files locally). Players' seats are remembered in their browser, so anyone can close the tab and resume later with the same code. The GM can export the whole game (policies, quest answers, every roll) as JSON for grading.
- **Classroom-friendly:** the GM can type policies and roll for any nation from the projector, adjust scores, and auto-roll for absent teams.

## Run locally

```bash
npm install
npm start          # http://localhost:3000, saves to ./data
npm test           # rules engine + end-to-end WebSocket tests
```

Set `DATABASE_URL` to use Postgres instead of files.

## Deploy on Render

`render.yaml` defines a free Node web service and a free Postgres database. On Render, choose
**New > Blueprint** and point it at this repository, or create the two resources by hand and set
`DATABASE_URL` on the web service to the database's internal connection string.

## Layout

- `server.js`: HTTP API, WebSocket hub, save scheduling
- `src/engine.js`: authoritative game rules (rounds, rolls, abilities, scoring)
- `src/content.js`: nations, classes, the four campaigns
- `src/dice.js`: cryptographic dice and the dice-expression parser
- `src/store.js`: Postgres or file persistence
- `public/`: the browser client (no build step)
- `docs/original-single-page.html`: the original single-page version this grew from
