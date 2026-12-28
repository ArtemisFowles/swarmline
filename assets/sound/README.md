# Replacement sounds

The game makes its own sound effects in code (`src/audio/synth.ts`). To replace one, put a file here with the same name,
for example `gun.mp3` or `wave.ogg`, and build again. Use `gun-1.mp3`, `gun-2.mp3` and so on for several versions, which are picked at random.
Mono, trimmed to start at once. The names that end in `Loop` repeat without a gap, so their end should flow into their start.

The names are the entries of `SOUNDS` in `src/audio/synth.ts`.
