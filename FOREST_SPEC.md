# Obsidian Pomodoro Forest & Homestead: Technical Specification (PRD)

## 1. System Architecture

```
                      +-----------------------------+
                      |   Obsidian App / Workspace   |
                      +--------------+--------------+
                                     |
                         +-----------v-----------+
                         | PomodoroTimerPlugin   | (Plugin Lifecycle & Commands)
                         +-----------+-----------+
                                     |
              +----------------------+----------------------+
              |                                             |
   +----------v----------+                       +----------v----------+
   |   StorageManager    |                       |     Timer Engine    |
   | (Atomic data.json)  |                       | (clock.worker.ts)   |
   +----------+----------+                       +----------+----------+
              |                                             |
   +----------v----------+                                  |
   |    Forest Engine    |<---------------------------------+
   | (Gamification/Flora)|  (On start: seed, tick: grow, complete: harvest, abort: wither)
   +----+------+----+----+
        |      |    |
        |      |    +------------------------+
        |      |                             |
   +----v------+---v----+               +----v--------------------+
   |   SoundManager     |               |     ConfettiEngine      |
   | (Web Audio Chimes, |               | (Canvas Petals, Stars & |
   |  Rain, Stream, Wind)|              |  Sparkles Celebration)  |
   +--------------------+               +-------------------------+
              |
   +----------v---------------------------------------------+
   |               Svelte Component Layer                   |
   | - TimerViewComponent (Dial + Growth Preview + Canvas)  |
   | - ForestComponent (Grove + Homestead + Nursery + Stats)|
   | - HomesteadView (Full Workspace Leaf Tab)              |
   | - HtmlExportService (Web Snapshot Generator)           |
   +--------------------------------------------------------+
```

### Key Principles
1. **Single Source of Truth:** `StorageManager` encapsulates reading and writing `data.json`. Neither `Settings` nor `Forest` touches `plugin.saveData()` directly. This prevents data wipes.
2. **Offline-First & Zero Dependencies:** Everything operates strictly inside the vault with pure vector SVGs and native Web Audio synthesis. No external network requests or heavy binary assets required.
3. **Decoupled Growth State:** The active timer drives a normalized progress metric `growthProgress` (0.0 to 1.0) derived by the `Timer` store, allowing visual components to render exact growth stages reactively.
4. **Export Readiness:** `HtmlExportService` and `generateExportPayload()` produce standardized JSON schemas and self-contained HTML bundles that can be rendered independently in any web browser or uploaded to an online dashboard.

---

## 2. Core Game Loop

The loop is designed to pull you back daily without punishing you for resting.

| Action | Sunlight ☀️ | Coins 🪙 | XP | Other |
|---|---|---|---|---|
| Finish a focus session (25m) | ~30 (1.2/min) | ~2 (1 per 10m) | 1/min | +1 sapling of the species grown, +12 vitality |
| Hyperfocus landing (≥10m) | 1.2/min (≤90m) + 0.6/min (>90m) + check-ins | 1 per 10m (≤90m) + 1 per 20m (>90m) | 1/min (≤90m) + 0.5/min (>90m) + check-ins | +1 sapling, +12 vitality, fair pomodoro equivalents |
| Harvest early (focused task done, ≥5m) | 75% of 1.2/min | 75% of 1 per 10m | 0.75/min | Young tree in the grove, +4 vitality, no sapling |
| First tree of the day | | | +10 | |
| Reach the daily goal (setting, default 4) | +40 | +5 | +20 | |
| Streak bonus | +2% per streak day (max +20%) | | | |
| Check off a markdown task `[ ]`→`[x]` | | 3 (+2 if it had 🍅) | 5 | +2 vitality, max 30 rewarded/day, each task once/day |
| Finish a Kanban card (ticked, or moved into a done lane) | | 3 (+2 focus, +2 on time) | 6 (+2/🍅 up to 8, +4 estimate on target, +2 lanes within limits) | Counts as a task; shares the 30/day cap and once/day rule |
| Board milestone (10, 25, 50, 100, 250, 500 cards on one board) | 2 × cards | cards / 5 | cards | Once per board |
| Clear a board (every card done, ≥5 cards) | 30 | 4 | 25 | Once per board per day |
| Focus on a planned time block at its time | +10% (+ Sundial) | | | See section 9 |
| Finish a break | Tea Gazebo perk | | 3 | |
| Harvest a ripe crop | | 2–15 by crop | 3–18 by crop | Plot is re-sown; counts as a village action |
| Daily quest (3/day, deterministic by date) | 20–35 | 3–4 | 15–25 | Auto-claimed |
| Daily chest (all 3 quests) | 60 | 10 | 40 | + random unlocked sapling |
| Achievement (35) | varies | varies | varies | |
| Level up | 25 × level | 3 × level | | Unlocks species, buildings, biomes, land |

- **Sunlight** comes from focus; **Coins** mostly from tasks and quests. Tasks are worth ticking off.
- **Levels**: total XP to reach level *L* is `50·(L−1)·L` (L2 = 100, L5 = 1000, L10 = 4500).
- **Vitality (0–100)** fades 15 per day with zero sessions, never below 10, slowed by the Hearth Campfire. It changes how the village looks: villagers, chimney smoke, fireflies, butterflies, saturation and mist. **Nothing is ever destroyed.**
- **Streak**: breaks after a missed day unless the River Watermill has shields left this month.
- **Withering** (setting): giving up a work session after the first minute leaves a withered tree in today's grove. The UI asks for confirmation first. A session whose focused task was checked off never withers.
- **Early harvest** (setting, on by default): when the task the timer is focused on goes `[ ]`→`[x]` during a work session (matched by its block id), the session can end early. From `min(5, session/2)` minutes it grants a `young` tree with `round(1.2·m·0.75)` sunlight, `floor(m/10·0.75)` coins and `round(0.75·m)` XP for `m` focused minutes, with the streak and building percentages applied. No sapling, no `completedPomodoros`, no first-tree, daily-goal or `sessions` / `tagged_session` quest progress; it does check in the streak, add focus minutes, progress `minutes` and `linked_task` quests, and add +4 vitality. Before the minimum it ends with no tree. Past halfway it adds a 🍅 to the task and moves on to the break. Per minute it always pays less than finishing, so it can't be farmed with short tasks.
- **Hyperfocus mode** (setting, on by default): an open-ended count-up timer tailored for ADHD flow. Starts standalone via command or cycles from standard focus via the "Ride the wave" prompt.
  - **Growth stages**: absolute minutes (seed: 0–15m, sprout: 15–40m, sapling: 40–75m, mature: 75m+). Dial ring fills up smoothly to 1.0 at 90 minutes.
  - **Rewards**: full rate up to 90 minutes (`1.2·m` sunlight, `floor(m/10)` coins, `m` XP); beyond 90 minutes, additional time accrues at half rate (`0.6·m` sunlight, `1 per 20m` coins, `0.5·m` XP) with building/streak multipliers applied.
  - **Body check-in bonus**: acknowledging check-in prompts awards +5 Sunlight and +2 XP per check-in on landing (capped at 6 check-ins).
  - **Pomodoro equivalents**: awards `floor(m / workLen)` pomodoros towards daily goals, `completedPomodoros`, and focused task actual counts.
  - **Immunity from withering**: early termination or reset never withers the tree; stopping at ≥10m lands and harvests the tree and sapling, while stopping <10m cancels cleanly.
  - **Breadcrumb logging**: captures an optional re-entry note recorded to markdown task sub-bullets and session logs.
- **Garden plots** (`garden_plot`, max 6): each holds one crop in `cropId` / `cropGrowth` (focus minutes) on its `PlacedHomesteadItem`. Growth comes only from focus: `minutes × (1 + scarecrow %)` per finished session or early harvest, and `TASK_WATERING_MINUTES` (5) per rewarded task. Nothing grows with wall-clock time and **crops never wilt**; a ripe crop waits. Harvesting grants the crop's Coins and XP and re-sows the same crop at 0. A new plot starts with carrots, changing crop keeps the minutes grown (capped at the new crop's total), and stowing a plot harvests a ripe crop first. Slower crops pay slightly more per minute (0.04–0.06 Coins/min), so patience is rewarded, but a single plot never out-earns the session that grows it.
- **Village building**: every finished session puts a sapling of the tree you grew into your inventory. Purchases also go into inventory and are then placed on a tile. Items can be moved, stowed back to inventory and upgraded. Paths, brooks and decorations can be bought repeatedly. Land expands from 5×5 to 8×8.

## 3. Flora Catalog

| Species ID | Name | Category | Level | Cost (☀️ / 🪙) | Charm |
|---|---|---|---|---|---|
| `classic_pine` | Classic Pine | Tree | 1 | Free | 2 |
| `sunflower` | Sunflower Grove | Flower | 1 | 60 / 5 | 2 |
| `ancient_oak` | Ancient Oak | Tree | 2 | 120 / 10 | 3 |
| `lavender` | Lavender Field | Flower | 3 | 150 / 12 | 2 |
| `autumn_maple`| Autumn Maple | Tree | 4 | 220 / 18 | 3 |
| `sakura` | Cherry Blossom | Tree | 5 | 260 / 22 | 4 |
| `willow` | Weeping Willow | Tree | 6 | 300 / 25 | 4 |
| `bamboo` | Bamboo Grove | Zen | 7 | 350 / 30 | 3 |
| `bonsai` | Zen Bonsai | Zen | 9 | 450 / 40 | 5 |
| `mushroom_circle` | Fairy Ring | Rare | 11 | 600 / 55 | 6 |
| `golden_tree` | Celestial Gold Tree | Rare | 14 | 1000 / 90 | 10 |

Placed trees can be nurtured up to ★★★ (40·lvl ☀️ / 4·lvl 🪙) and render larger.

## 4. Homestead Structures, Perks & Biomes

Perks scale with level: `base + perLevel × (level − 1)`. Upgrade cost: `0.6 × price × currentLevel`. Repeat copies of the same building do not stack; the strongest one counts.

| Structure | Lvl | Cost | Unique | Max ★ | Perk (base / per level) |
|---|---|---|---|---|---|
| Hearth Campfire (starter) | 1 | 120 / 10 | ✓ | 5 | Village fades 20% (+10%) slower |
| Cobblestone Path | 1 | 15 / 1 | | 1 | — (ground tile) |
| Stone Lantern | 1 | 60 / 6 | | 3 | +10% (+5%) Sunlight 19:00–05:00 |
| Garden Bench | 1 | 80 / 8 | | 3 | +1 (+1) Coin per task |
| Garden Sundial | 2 | 140 / 14 | ✓ | 3 | +5% (+5%) Sunlight on sessions that keep to the plan (offered with time blocking on) |
| Babbling Brook | 2 | 25 / 2 | | 1 | — (water tile) |
| Village Well | 2 | 200 / 20 | ✓ | 5 | +10% (+5%) Coins per session |
| Wooden Footbridge | 3 | 120 / 12 | | 1 | — (sits on water) |
| Tea Gazebo | 4 | 320 / 30 | ✓ | 5 | +5 (+3) Sunlight per finished break |
| Cozy Cabin | 5 | 450 / 45 | ✓ | 5 | +10% (+5%) Sunlight per session |
| Torii Gate | 6 | 400 / 40 | ✓ | 5 | +20% (+10%) quest rewards |
| River Watermill | 8 | 700 / 65 | ✓ | 3 | 1 (+1) streak shield per month |
| Glass Conservatory | 10 | 850 / 80 | ✓ | 5 | +15% (+10%) XP |
| Dutch Windmill | 12 | 800 / 80 | ✓ | 5 | +20% (+10%) Sunlight on 45m+ sessions |

| Garden Plot | 2 | 60 / 6 | max 6 | 1 | — (soil tile that grows a crop) |
| Hay Bale | 2 | 30 / 3 | | 1 | — |
| Friendly Scarecrow | 3 | 90 / 9 | | 3 | Crops grow 15% (+10%) faster |
| Chicken Coop | 4 | 260 / 26 | ✓ | 3 | +3 (+2) Coins with the first tree of the day; 1 + level hens |

### Crops

| Crop ID | Name | Level | Focus minutes | Harvest (🪙 / XP) |
|---|---|---|---|---|
| `carrot` | Carrots | 1 | 50 | 2 / 3 |
| `tomato` | Tomatoes | 3 | 100 | 5 / 6 |
| `wheat` | Golden Wheat | 5 | 150 | 8 / 10 |
| `pumpkin` | Pumpkins | 8 | 250 | 15 / 18 |

Land: 6×6 at level 3 (300/30), 7×7 at level 7 (700/70), 8×8 at level 12 (1400/140).

### Biomes (unlocked by level; three more are found on islands)
- 🌿 **Emerald Meadow** (1): lush green turf with wildflowers.
- 🌸 **Sakura Grove** (3): pink petals on soft grass.
- 🍂 **Autumn Valley** (5): amber earth with fallen leaves.
- ❄️ **Alpine Frost** (8): snowy ground and rocks.
- 🌌 **Twilight Sanctuary** (12): indigo moss that always glows.
- 🐚 **Coral Lagoon**, 🌋 **Ember Highlands** (always glows), 🍃 **Jade Marsh**: no level unlocks these. Each comes home with the first island reached in it.

### Visuals
The village and the daily grove render as an isometric floating island (`src/render/VillageScene.ts`). The sky follows the real time of day: dawn, day, dusk and night, with sun/moon, stars and drifting clouds. After dusk, lit windows and lanterns cast glows. Windmill sails, the watermill wheel, chimney smoke, flames, water and trees are animated with CSS. All animation stops with *Low animation frame rate* or `prefers-reduced-motion`.

### Villagers and hens
The renderer stays a pure SVG string; anything that walks is added on top by `src/render/VillageLife.ts`, which the village tab feeds each rendered scene.

- `src/render/villageGrid.ts` classifies every tile (grass, path, bridge, water, soil, object) and finds routes. Actors walk between the centres of side-by-side tiles over grass, paths and bridges only, with paths and bridges preferred, so they never cross a tree, building, plot or open water.
- Scene objects and actors share one draw list sorted by `x + y` (`data-depth`). As an actor moves it is re-slotted between the objects, so it passes behind anything nearer the viewer.
- Villagers (count from vitality and buildings) stroll, visit buildings and ripe plots, and favour the campfire at dusk and night. Hens (1 + coop level) stay within two tiles of the coop. Clicking one makes it hop and speak; villagers comment on today's trees, streak and ripe crops, and cheer on harvests, quests, chests, achievements and level-ups. Their lines only ever encourage.
- Actor state lives in `VillageLife`, not the markup, so they carry on when the scene re-renders. The loop pauses while the scene is off screen.
- With motion off, and in HTML snapshots, the renderer draws everyone standing (`standingActors`), sorted into the same draw list.

### The archipelago (`src/services/Islands.ts`)

The home village is island 0. `gamification.islands` holds the others in the order they were sighted; a placed item belongs to one through the optional `PlacedHomesteadItem.island` (left out at home). Everything about an island except its name, focus and progress follows from its `index`, so devices agree without syncing a random choice.

| Rule | Value |
|---|---|
| Sighting | The first at level 2 (`ISLAND_SIGHT_LEVEL`); the next as soon as the last one is reached. At most one island is unreached at any time (`frontier`). |
| Focus (`IslandFocus`) | `tag` (nested tags match), `folder` (notes at or below it), `note` (the note itself, or a note whose resolved links include it), `any` (every session, rate 0.5). Two islands cannot share a focus. |
| Bridge | `bridgeTarget(n) = min(3000, round25(60n + 20n²))` focus minutes: 75, 200, 350, 550, 800… Only matching minutes count; overflow is not carried. |
| What counts | Finished sessions and hyperfocus landings (their minutes), early harvests (minutes focused), and each rewarded task (`TASK_WATERING_MINUTES`), all times the focus rate. |
| Landing | `reachReward(n)`, the island's biome added to `unlockedBiomes`, +10 vitality, `lifetimeStats.islandsReached`. The library baseline is set to the notes already there. |
| Mastery | Minutes on the subject after landing. Level L at `30·L·(L+1)` minutes (60, 180, 360, 600…), no cap. Each level pays `masteryReward(L)`. |
| Land | `islandLandSize(level)`: 4×4, +1 at mastery 1, 3, 5 and 8 (max 8×8). Never bought. |
| Boon | `min(25, 5 + 2·level)`% Sunlight on sessions matching a reached island (strongest one only; halved for `any`). |
| Library | Notes matching the focus, counted from the metadata cache (`surveyVault`). Milestones 5, 10, 25, 50, 100, 200, 350, 500, 750, 1000, then every 500, pay `libraryReward` once each, only when passed after landing. |
| Map | Four arms from home: island *n* lies on side `['se','sw','ne','nw'][(n−1) % 4]` at ring `ceil(n/4)`, bridged from island *n*−4 (home for the first four). Biomes cycle through `coral_lagoon, sakura_garden, ember_highlands, autumn_valley, jade_marsh, alpine_frost, twilight_moss, meadow`. |

- **Views.** `islandView(g, id)` returns the game as seen from one island (its items, land size and biome); the scene renderer, `VillageLife` and the village tab work on a view and know nothing of islands. Perks (`perkValue`) and charm read the whole `homestead`, so a building counts wherever it stands. `ForestEngine.placeFromInventory(key, x, y, islandId)` and `moveHomesteadItem` keep items within their island's land.
- **Suggestions.** `suggestFocuses` ranks tags and folders by focus minutes over the last 60 days of `dailyLogs` (weight 2) plus notes held (up to 200), drops subjects that already have an island, and keeps one of a folder and its subfolders.
- **Rendering.** `src/render/ArchipelagoMap.ts` draws the overview for the *Isles* tab. In the village scene, `islandLinks(g, id)` feeds the renderer's `links` option: a rope bridge on the island's edge toward each neighbour, planked up to the bridge's progress.
- **Quest.** With a charted island the daily pool gains `island_focus` ("Give *N* minutes of focus to *island*").
- **Endless charter.** Past rank 6 `currentChapter` generates `legacyChapter(n)`: hours `200 + 50k`, tasks `300 + 75k`, requests `25 + 10k`, `ceil(k/2)` islands reached and `2k` island mastery levels in all (k = n + 1). Signing one increments `charter.legacy` (shown as *City ★k*); the rank itself stays 6.

## 5. Smart Tag Auto-Detection Rules
When a focus session starts, the plugin collects hashtags from the tracked task, its text, and the note (frontmatter + inline tags). The first tag mapped to an unlocked species picks the seed (and counts toward the "#tagged" quest):
- `#code`, `#dev`, `#programming` $\to$ `classic_pine`
- `#write`, `#writing`, `#draft`, `#blog` $\to$ `sakura`
- `#study`, `#reading`, `#research` $\to$ `ancient_oak`
- `#zen`, `#meditate`, `#review` $\to$ `bonsai`
- `#creative`, `#design`, `#art` $\to$ `autumn_maple`
- `#sprint`, `#quick`, `#urgent` $\to$ `sunflower`

---

## 6. Dataview-Compatible Daily Note Format
When enabled in settings, completing a Pomodoro appends the following structured inline-field markdown to the daily note:
```markdown
- 🌲 **Pomodoro Forest** (14:35): [[Task Name]] · *Cherry Blossom* · [duration:: 25m] [tree:: sakura] [sunlight:: +30] [coins:: +2] [status:: completed]
```
Users can query their entire focus history across daily notes via Dataview:
```dataview
TABLE duration, tree, sunlight, coins
FROM "Daily Notes"
WHERE tree
SORT file.name DESC
```

---

## 7. Web Dashboard Export Schema
```json
{
  "$schema": "https://obsidian-pomodoro-forest.dev/schemas/v1/export.json",
  "exportTimestamp": 1727617000000,
  "pluginVersion": "2.0.0",
  "activeBiome": "sakura_garden",
  "streak": {
    "current": 14,
    "longest": 21,
    "lastCheckInDate": "2026-09-29"
  },
  "lifetimeStats": {
    "totalFocusMinutes": 2450,
    "totalPomodoros": 98,
    "treesGrown": 94,
    "treesWithered": 4
  },
  "homestead": [
    { "id": "b_1", "itemType": "building", "itemId": "cabin", "gridX": 2, "gridY": 2, "level": 2 },
    { "id": "t_1", "itemType": "tree", "itemId": "sakura", "gridX": 1, "gridY": 2, "level": 1 }
  ],
  "dailyLogsSummary": [
    {
      "date": "2026-09-29",
      "totalMinutes": 75,
      "completedPomodoros": 3,
      "trees": [
        {
          "id": "tree_101",
          "speciesId": "sakura",
          "plantedAt": "2026-09-29T10:30:00.000Z",
          "durationMinutes": 25,
          "status": "mature",
          "taskText": "Draft Architecture RFC"
        }
      ]
    }
  ]
}
```

## 8. Kanban Boards

Boards are notes in the [Kanban plugin](https://github.com/mgmeyers/obsidian-kanban)'s markdown format, so both plugins read and write the same files.

| Part | Format |
|---|---|
| Board marker | `kanban-plugin: board` (or `basic`, `list`, `table`) in the frontmatter |
| Lane | A heading (`## Title`), with an optional card limit: `## Doing (3)` |
| Complete lane | `**Complete**` right under the heading (translated like the Kanban plugin: `**Fertiggestellt**`, `**完了**`…); cards moved in are ticked, moved out are unticked |
| Card | A top-level list item, `- [ ] text`, with its other lines indented under it (tab or 4 spaces, from the vault's *Use tabs* setting) |
| Card id | A block id at the end of the first line, `^a1b2c3` |
| Dates | `@{YYYY-MM-DD}` and `@@{HH:mm}` (triggers and date format from the board's settings), or Tasks / Dataview fields |
| Archive | `***`, then `## Archive` and its cards |
| Board settings | `%% kanban:settings` + a JSON code block at the end; `list-collapse`, `lane-width`, `date-trigger`, `time-trigger`, `date-format` and `new-card-insertion-method` are honoured |

**Editing.** `src/board/BoardModel.ts` parses a note into line ranges and every edit returns the new text with only the touched lines changed. It has no Obsidian dependency and is unit-tested against the Kanban plugin's output.

**Opening.** `BoardOpening` wraps `WorkspaceLeaf.setViewState` once the layout is ready (after the Kanban plugin's own wrapper, so it runs first). A board note opened as `markdown` (or as `kanban`, with *Open Kanban boards in* set to *Forest board*) opens as `pomodoro-forest-board` when the setting allows it; switching a leaf that already shows the note is never redirected. On *Automatic* nothing is redirected while the Kanban plugin is enabled.

**Rewards.** `BoardWatcher` snapshots a board when it is opened (in any view) and diffs every `metadataCache` change: a card is finished when it was open and is now ticked or in a done lane, *and* it moved or its checkbox changed. Cards are matched by block id, else by their first line without tracking fields; a card whose text changed in place keeps its memory. `TaskRewardWatcher` skips a board's top-level cards (checklist items inside cards stay tasks).

**Lane roles.** `done` for the Complete marker; otherwise from the title (multilingual word lists) or a per-board override in `gamification.boards[path].laneRoles`.

**Memory** (`gamification.boards`, by note path):

```json
{
  "Projects/Website relaunch.md": {
    "title": "Website relaunch",
    "cards": { "^onb1": { "lane": "In progress", "since": "2026-10-05", "seen": "2026-09-28", "started": "2026-10-05" } },
    "shipped": 44,
    "history": [{ "date": "2026-10-06", "days": 2, "actual": 3, "expected": 3, "onTime": true }],
    "milestones": [10, 25],
    "laneRoles": { "Waiting on client": "active" },
    "clearedOn": "2026-09-30"
  }
}
```

`history` keeps the last 60 finished cards. `cards` only holds cards still on the board and is written only when a card appears, moves or disappears.

---

## 9. Time Blocking

Off by default (`settings.timeBlocking`). While it is off, `PlanService` registers no listeners and reads no notes, and the ribbon icon, menu items, chips, quest and Sundial are not offered.

**Format.** List items under one heading (`settings.planHeading`, "Day planner") of the daily note, as in the [Day Planner](https://github.com/ivan-lednev/obsidian-day-planner) plugin: `- 09:00 - 10:30 text`. The note's path comes from the Daily notes or Periodic Notes settings.

| Block | Line | Done when |
|---|---|---|
| Of a task or card | `- 09:00 - 10:30 [[Note#^id\|Title]]`, without a checkbox | The linked task is ticked, or the card is in a done lane |
| Of its own | `- [ ] 13:00 - 13:45 Lunch` | Its checkbox is ticked |

A linked block has no checkbox on purpose: a second one would pay twice and show up twice in task queries.

**Editing.** `src/plan/PlanModel.ts` is pure and unit-tested. An edit finds a block by its line and exact text, changes only its lines, and gives up when the note changed in the meantime. Moving to another day writes the new day first, so a failure leaves a duplicate rather than a loss.

**Reading.** Only the days on screen and today are read, with the notes their blocks link to; they are read again when one of those files changes. The task list reads the 12 most recently changed boards when it is opened.

**Rewards.** A session keeps to the plan when the timer's task is the block's and the two overlap by at least half of the shorter one. Each such session gets the bonus; each block counts once a day (`dailyLogs[date].keptBlocks`) toward `lifetimeStats.blocksKept`, the `plan_block` quest and the `plan_25` achievement.
