# Swarmline (working title)

A base-building defense game on a grid. Harvest ore, turn it into buildings and ammunition, and hold off the swarm.
You start by moving small loads around by hand and end up running a huge automated machine.

This is an early prototype. It has:

- **A story in six missions, Bring Them Down**, from first landing to guiding a colony ship down. Each has its own map, special goals and three stars.
- **Four scored games**: Endless, Ten Waves, Big Order and Weekly Map. Best scores stay on your device.
- **Three difficulties for the story**: Beginner, Veteran (20% more creatures) and Nightmare (50% more). The last two add ironbacks from mission 4 on, which bullets barely hurt. The numbers are `HARD` in `src/sim/data.ts` and `IRONBACKS` in `src/sim/missions.ts`.
- **Tower Defense**: three maps with fixed lanes, and 30 waves. The open basin (`src/sim/maze.ts`) is a trial instead: build a maze, and 20 waves run through it at speed. Whatever is killed comes straight back, and the damage and kills are the score. No drones or mining: buy turrets with credits from kills and place them on high ground, in square blocks of up to 3 by 3 patches with one turret to a patch. Turrets earn upgrades with the kills they have a part in, creatures have weaknesses, and a shop sells upgrades for all turrets plus one big trade-off won from the mini boss in wave 15, out of four drawn from ten. The rules are in `src/sim/siege.ts`, the numbers at the end of `src/sim/data.ts`.
- **Open map**: free play against 10 waves and beyond, choosing which creatures come.
- **Rail World**: the open map's long game on a bigger map, where rich patches lie far apart behind canyons and trains bring everything home.

## Play it

`docs/index.html` is the whole game in one file. Download it and open it in a browser. It needs no installation.
If GitHub Pages is turned on for this repository (Settings, Pages, branch `main`, folder `/docs`), it can also be played at the Pages address.

## Run it from the source

```bash
npm install
npm run dev
```

`npm test` runs the rules tests. `npm run build` writes the whole game to one file, `dist/index.html`, and `npm run release` also copies it to `docs/`.

## How the code is organised

| Folder | What it does |
|---|---|
| `src/sim/` | The rules. No graphics or browser code, runs at a fixed 20 ticks per second |
| `src/sim/data.ts` | **All balance numbers**: costs, speeds, storage, building sizes |
| `src/sim/combat.ts` | Waves, enemy movement, turrets, damage |
| `src/sim/belts.ts` | Conveyor belts |
| `src/sim/research.ts` | Upgrades, what they change, and production rates |
| `src/sim/shields.ts` | Shield walls between pylons |
| `src/sim/objectives.ts` | The goals of the open map and the scored games |
| `src/sim/missions.ts` | **The story missions**: maps, waves, goals and everything people say. `TOUGH` sets how hard each one is |
| `src/sim/story.ts` | Runs a mission: special machines, heavy loads, who speaks when |
| `src/audio/` | Sound effects made in code, playback, and the story's recorded lines |
| `assets/sound/`, `assets/music/` | Sound effects mixed from public domain recordings (`tools/sounds.py`), and the music. Their READMEs name the authors and say how to replace a file |
| `assets/voice/` | Computer-generated dialogue and announcer calls. Run `tools/voices.py` after changing what anyone says, or `src/audio/calls.json` |
| `src/progress.ts` | Stars and best scores kept on the device |
| `src/view/` | 3D drawing, mouse and touch input, on-screen panels |
| `tests/` | Rules tests, including scripted players that check the balance on 10 maps and play every mission to the end |

- The player changes the world only through `command()`. Time changes it only through `step()`.
- The world is plain JSON, so saving is `JSON.stringify`.
- The same map seed and the same commands always give the same result.

Keep these true as the game grows. They make saves, replays, fast testing and large factories much easier.

## Rules so far

- **Three minerals.** Cyrium (blue; `blue` in the code) is common and pays for everything. Emberite (red) is rare and goes into higher-level buildings. Verdanite (green) lies far out and goes into alloy.
- Each ore tile fits one drone. A drone carries 4 of one ore per trip, to the nearest storage that takes it.
- The Core holds both ores. A depot holds only one item (either ore, plates or ammo), and can be changed at any time. Drones then move the old contents to other storage, and whatever has no room there is lost.
- Ore is physical: it sits in a particular building until a drone moves it. New drones use only cyrium in the Core.
- Buildings are placed as sites, and drones carry the ore to them.
- Turrets fire ammo or raw cyrium. They hold little and empty in seconds, so what matters is how fast ore reaches them.
- With auto-load on, idle drones top turrets up, and miners are borrowed when a turret runs low. A drone can also be assigned to a turret by hand.
- Behind the menu, `src/demo.ts` plays the real game by a script: a base that builds itself and holds off an attack, always the same.
- The open map and the challenges can be played by two people together: pick one, choose Multiplayer co-op, and send the code or link. The host's browser runs and saves the game; the other follows it step by step (`src/net`). PeerJS only helps the two find each other. Tower defense maps can also be raced: each plays a copy made from the same seed (`src/net/race.ts`).
- Tower defense is played side by side instead, by two to four people: everybody has a copy of the same map, and sees the others' next to it. Each game is passed on step by step, and drawn by a renderer of its own into the same picture (`src/net/race.ts`).
- Belts move ore along the grid:
  - pointing into a building delivers to it (the Core, a depot or a turret)
  - pointing straight out of a depot, machine or the Core, it takes from it; passing alongside does nothing
  - drawn off the side of a belt, it makes a splitter, which sends items each way in turn
  - drawn straight across other belts, it goes over them on a bridge, one storey up; R makes it split into them instead
  - it only carries: drones do all the mining
  - pointing into another belt, it merges: the lines take turns at the merger, and one tile too far still joins
  - drawn on through a turret, it runs underneath and the turret takes what it needs, so one line can feed a whole row
  - drawn on through a depot or machine, it goes in one side and comes out of the other with the finished product
- R turns the building in hand by a quarter: ammo factories, fabricators and train stations, which are longer one way.
- Trains (researched, wide maps only) carry a lot between two stations, in both directions. Track costs plates and crosses belts, chasms and high ground. Each station sends what you choose; belts and drones fill it, and take away what arrived. The swarm attacks stations but not track. Where lines cross, trains wait for each other. A station takes one line, which leaves from either of its short ends. Two more technologies make trains faster and let them carry more.
- On wide maps drones only work inside their own network: 26 tiles around the Core, or 16 around a network mast. Where networks overlap, the drones of each can work. Move selected drones to another network with P or by right-clicking its mast. Goods go between networks by belt or train. Building is the exception: drones take parts to a site in any network, and masts can be built anywhere. The campaign's small maps have no such limit.
  - it only picks up what its last stop can hold, so it does not jam itself
- A smelter turns 2 cyrium into 1 plate, and an ammo factory turns 1 plate into 2 ammo. Turrets still accept raw cyrium, but ammo does twice the damage (the bar under a turret is yellow for ammo and blue for ore) and spare damage carries into the next enemy.
- Shield walls stand between two pylons up to 8 tiles apart, at any angle. Every hit on a shield is split between its two pylons, and it falls when either is lost. Turret fire, drones and belts pass through.
- Waves arrive on a timer from a side announced in advance, and from two sides from wave 6. From wave 20 on, outside the story and tower defense, ironbacks come along, which no bullet hurts (`WAVES.iron` in `src/sim/data.ts`). They are announced five waves ahead.
- The swarm prefers some targets: turrets, then drone bays, depots and the Core, with unfinished sites and belts last. It weighs that against distance, so a far-off decoy does not work. Factories and smelters rank just below turrets. Shield pylons are only attacked when the shield is in the way.
- Shoot one and it turns on that turret, along with others nearby (they turn orange). They go around obstacles, and break through only when walled off.
- Drones fly, so the swarm ignores them.
- Research is a tree (`UPGRADES` in `src/sim/research.ts`). Every technology lists what has to come first and the items it needs. Labs collect exactly those items, one technology at a time, from a list the player puts together. What was handed in stays if the order changes. The story uses the same tree; what needs verdanite is out of reach on its maps before the last.
- Drones repair damaged buildings with cyrium. Idle ones do it by themselves while auto-repair is on, and miners help when something is badly hurt. Loading turrets comes first. A drone sent to a pylon or drone bay stays there and looks after everything around it.
- Smelters turn cyrium into plates or screws, or emberite into flux. Assemblers combine two items: plate + screw = sprocket, 2 flux + screw = coil, plate + sprocket = 2 shells, flux + cyrium = 3 chemicals, coil + sprocket = 2 power cells. One belt can bring both. Research adds alloy (2 verdanite + 2 plates) and circuits (2 coils + plate), and the fabricator, which makes frames (2 alloy, 2 sprockets, 4 screws) and processors (2 circuits, power cell, 2 chemicals). These take 4 and 8 seconds, so several machines side by side pay off.
- Machines and rigs are upgraded one by one, once Mark 2 and Mark 3 have been researched (`MARKS` in `src/sim/data.ts`). Drones bring the components and the machine keeps working meanwhile. Mark 2 is twice as fast as a new machine, Mark 3 three times. What each turret fires is shown on its build button, in its panel and in the research tree (`ammoFor` in `src/view/hud.ts`), and an empty one says what it needs.
- The open map and the scored games are played on 128 by 128 tiles, the story on 64. Wide maps (`carve` in `src/sim/world.ts`) have high ground (a natural wall: the swarm can't climb it, and only track can be built on it), chasms that only drones cross, and heat vents (a machine built over one works 50% faster).
- On wide maps waves come from five nests, next to rich verdanite. From wave 6 on, half of each comes from a random place at the edge instead, and once all nests are gone only that is left (`origins` in `src/sim/combat.ts`).
- Track can be laid part of the way (`tracks` in the world) and finished later. How high it runs is worked out in `railHeights` in `src/sim/trains.ts`, which also decides when a belt or a hill is too close to a station to climb over.
- A nest hatches guards while something stands close to it, and mends when left alone. The verdanite around it can't be mined while it lives (`guarded` in `src/sim/world.ts`), and opening the Gate takes more than the open patches and two nests hold, so at least three have to go. Each one destroyed makes every wave 12% smaller. The first one gone completes “Break a nest”, a step of the research tree that asks for a deed instead of items (`task` in `UPGRADES`); everything that takes verdanite, other than the way to the siege cannon and its warheads, comes after it, so nobody runs out of verdanite by accident. The siege cannon does it from 40 tiles away: it fires only at nests, and its warheads take 2 frames, a processor and 4 shells each.
- Each kind of game saves itself in the browser as it is played. Beside that there are saved games (`src/saves.ts`): those the player saves from the menu, and open maps or Rail Worlds set aside when a new one is started. A co-op save is loaded by way of the lobby. Storage always keeps some room for the game under way.
- Rail World (`RAIL` in `src/sim/data.ts`, `farPatches` and `canyons` in `src/sim/world.ts`) is the same game on 192 by 192 tiles, and its size is what tells it apart. Beyond the starting area it has half as many patches of cyrium and emberite as the open map, with twice as much on each tile. They reach all the way out: the richest lie in the corners, and nests stand along the edges. A ring of canyons with four passes surrounds the start, and each far patch has a canyon on the side of the Core, so that track gets there by a shorter way than belts. Waves come two at a time after twice the wait (`pack`), so attacks are rarer and stronger but bring as many creatures over time. The first eight are smaller than that (`ease`), and the first four come from one side only.
- The open map is won by opening the Gate (`GATE` in `src/sim/data.ts`). It is built up in four stages. Each needs hundreds of items, by belt or drone, and then has to be powered up for 90 seconds while every nest attacks at once. It breaks down instead of being destroyed, and the countdown waits for repairs. Finished stages give 6 more drones, 25% faster machines and 25% more damage. After wave 10 the open map's waves grow by the same amount each time and come every 2 minutes; the scored games keep their steeper ones.
- A mining rig stands on ore and digs up everything under and right beside it, for a belt to take away.
- Special turrets are unlocked by research and need their own supplies: mortar (shells), flamethrower and venom (chemicals), cryo and tesla (coils), laser and marking beacon (power cells), railgun (alloy).
- Effects work together. Lightning hits chilled creatures twice as hard, fire blows up poisoned ones, fire and ice cancel each other, poison jumps on when its victim dies, and marked creatures take 50% more damage from everything.
- The base is modelled in code, in one style: pale panels, slate frames, amber edges, cyan lights and an inked outline. `src/view/kit.ts` has the paints and shapes, `src/view/models.ts` every building, belt piece, item and drone, `src/view/bugs.ts` every creature. Buildings that work are lit from inside, and go dark when switched off. `src/view/land.ts` makes the ground, rocks, minerals and plants from the map's seed.
- L hides the labels with ammo and stock. Clicking the wave box shrinks it to a timer, and clicking an open menu tab folds it away. The browser remembers all three.
- Eleven kinds of creatures, brought in one wave at a time. The Swarm screen (N) shows them all, sends a few of any kind on demand, and switches each one in or out of the waves. Numbers are in `ENEMIES` in `src/sim/data.ts`.
- Selecting a building or belt shows its rates at full speed, including upgrades. The game never balances a factory for the player.
- Damaged buildings mend by themselves after 10 quiet seconds. Losing the Core ends the game.

## Roadmap

- [x] 1. Grid, camera, ore patches, building placement
- [x] 2. Manual economy: drones, ore, storage, build costs
- [x] 3. First defense: loaded turrets, one enemy, timed waves, a second ore
- [x] 4. Conveyor belts, automatic turret loading
- [x] 5. Production: smelter, ammo factory, belts through buildings, splitters, shield walls
- [x] 6. Swarms, nests, wide maps with terrain
- [x] A long end goal that takes large amounts of crafted parts
- [x] 7. Research tree
- [x] Special turrets, two-ingredient assemblers, tabbed build menu
- [ ] 8. Tutorial, balancing, polish
