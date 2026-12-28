# Swarmline (working title)

A base-building defense game on a grid. Harvest ore, turn it into buildings and ammunition, and hold off the swarm.
You start by moving small loads around by hand and end up running a huge automated machine.

This is an early prototype: steps 1 and 2 of the roadmap. There are no enemies yet.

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
| `src/sim/objectives.ts` | The goals shown to the player |
| `src/view/` | 3D drawing, mouse and touch input, on-screen panels |
| `tests/` | Rules tests, including a scripted player that finishes 12 maps |

- The player changes the world only through `command()`. Time changes it only through `step()`.
- The world is plain JSON, so saving is `JSON.stringify`.
- The same map seed and the same commands always give the same result.

Keep these true as the game grows. They make saves, replays, fast testing and large factories much easier.

## Rules so far

- Each ore tile fits one drone. A drone carries 4 ore per trip, to the nearest storage with room.
- Ore is physical: it sits in a particular building until a drone moves it. New drones use only ore in the Core.
- Buildings are placed as sites, and drones carry the ore to them.
- Patches run dry. Bigger, richer ones are farther out.

## Roadmap

- [x] 1. Grid, camera, ore patches, building placement
- [x] 2. Manual economy: drones, ore, storage, build costs
- [ ] 3. First defense: an ammo-fed turret, one enemy, timed waves
- [ ] 4. Production: extractor, smelter, ammo factory
- [ ] 5. Belts, splitters and cranes
- [ ] 6. Swarms, nests, walls, attacks that react to expansion
- [ ] 7. Research tree
- [ ] 8. Win and lose, tutorial, balancing
