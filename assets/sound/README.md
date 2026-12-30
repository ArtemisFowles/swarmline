# Replacement sounds

The game can make all its sound effects in code (`src/audio/synth.ts`). The files here take their place. To replace another one, put a file here with the same name,
for example `gun.mp3` or `wave.ogg`, and build again. Use `gun-1.mp3`, `gun-2.mp3` and so on for several versions, which are picked at random.
Mono, trimmed to start at once. The names that end in `Loop` repeat without a gap, so their end should flow into their start.

The names are the entries of `SOUNDS` in `src/audio/synth.ts`.

## Where these come from

`tools/sounds.py` mixes them from the recordings below, together with bass and echoes it makes itself.
All recordings are in the public domain ([CC0](https://creativecommons.org/publicdomain/zero/1.0/)), found through the [copy kept by zuujis-cc0](https://github.com/zuujis-cc0/free-game-assets):

- [Sci-fi Sounds](https://kenney.nl/assets/sci-fi-sounds) by Kenney
- [100 CC0 metal and wood SFX](https://opengameart.org/content/100-cc0-metal-and-wood-sfx) by rubberduck
- [50 CC0 Sci-Fi SFX](https://opengameart.org/content/50-cc0-sci-fi-sfx) by rubberduck
- [80 CC0 creature SFX](https://opengameart.org/content/80-cc0-creature-sfx) by rubberduck
- [Catching fire](https://opengameart.org/content/catching-fire) by themightyglider
- [Chunky Explosion](https://opengameart.org/content/chunky-explosion) by Joth
- [Fireball](https://opengameart.org/content/fireball-1) by diligentcircle
- [Muffled Distant Explosion](https://opengameart.org/content/muffled-distant-explosion) by NenadSimic
- [The Free Firearm Sound Library](https://opengameart.org/content/the-free-firearm-sound-library) by bart
- [8 wet squish, slurp impacts](https://opengameart.org/content/8-wet-squish-slurp-impacts) by qubodup
- [Dull explosion](https://opengameart.org/content/dull-explosion) by qubodup
- [Insect or alien scream (short)](https://opengameart.org/content/insect-or-alien-scream-short) by qubodup
- [Small pest alien/creature](https://opengameart.org/content/small-pest-aliencreature) by HaelDB
- [Space Ship Shield Sounds](https://opengameart.org/content/space-ship-shield-sounds) by bart
- [Crunchy bite](https://opengameart.org/content/crunchy-bite) by fvcalderan
- [Electricity Game Sound Pack](https://opengameart.org/content/electricity-game-sound-pack) by faxcorp
- [Cannon fire](https://opengameart.org/content/cannon-fire) by Thimras
- [Cannon hit](https://opengameart.org/content/cannon-hit) by Thimras
- [Electricity Sound Effects](https://opengameart.org/content/electricity-sound-effects-0) by BMacZero
