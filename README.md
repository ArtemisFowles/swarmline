# Swarmline (working title)

A base-building defense game on a grid. Harvest ore, turn it into buildings and ammunition, and hold off the swarm.
You start by moving small loads around by hand and end up running a huge automated machine.

This is an early prototype: steps 1 to 4 of the roadmap. Survive 10 waves to win.

## Run it

```bash
npm install
npm run dev
```

`npm test` runs the rules tests. `npm run build` writes the whole game to one file, `dist/index.html`.

## How the code is organised

| Folder | What it does |
|---|---|
| `src/sim/` | The rules. No graphics or browser code, runs at a fixed 20 ticks per second |
| `src/sim/data.ts` | **All balance numbers**: costs, speeds, storage, building sizes |
| `src/sim/combat.ts` | Waves, enemy movement, turrets, damage |
| `src/sim/belts.ts` | Conveyor belts |
| `src/sim/objectives.ts` | The goals shown to the player |
| `src/view/` | 3D drawing, mouse and touch input, on-screen panels |
| `tests/` | Rules tests, including scripted players that check the balance on 10 maps |

- The player changes the world only through `command()`. Time changes it only through `step()`.
- The world is plain JSON, so saving is `JSON.stringify`.
- The same map seed and the same commands always give the same result.

Keep these true as the game grows. They make saves, replays, fast testing and large factories much easier.

## Rules so far

- **Two ores.** Blue is common and pays for everything. Red is rare and goes into higher-level buildings.
- Each ore tile fits one drone. A drone carries 4 of one ore per trip, to the nearest storage that takes it.
- The Core holds both ores. A depot holds only one, and can be switched while it is empty.
- Ore is physical: it sits in a particular building until a drone moves it. New drones use only blue ore in the Core.
- Buildings are placed as sites, and drones carry the ore to them.
- Turrets fire blue ore. They hold little and empty in seconds, so what matters is how fast ore reaches them.
- With auto-load on, idle drones top turrets up, and miners are borrowed when a turret runs low. A drone can also be assigned to a turret by hand.
- Belts move ore along the grid:
  - pointing into a building delivers to it (the Core, a depot or a turret)
  - beside a building that stores ore, it takes ore from it, unless that building is its destination
  - on or beside an ore patch, it digs it
  - pointing into another belt, it merges
  - it only picks up ore its destination can hold, so it does not jam itself
- Waves arrive on a timer from a side announced in advance, and from two sides from wave 6.
- The swarm prefers some targets: turrets, then drone bays, depots and the Core, with unfinished sites and belts last. It weighs that against distance, so a far-off decoy does not work. Factories and smelters will rank just below turrets.
- Shoot one and it turns on that turret, along with others nearby (they turn orange). They go around obstacles, and break through only when walled off.
- Drones fly, so the swarm ignores them.
- Damaged buildings mend by themselves after 10 quiet seconds. Losing the Core ends the game.

## Roadmap

- [x] 1. Grid, camera, ore patches, building placement
- [x] 2. Manual economy: drones, ore, storage, build costs
- [x] 3. First defense: loaded turrets, one enemy, timed waves, a second ore
- [x] 4. Conveyor belts, automatic turret loading
- [ ] 5. Production: smelter, ammo factory, belt splitters
- [ ] 6. Swarms, nests, walls, attacks that react to expansion
- [ ] 7. Research tree
- [ ] 8. Tutorial, balancing, polish
