import { defineConfig } from 'vitest/config';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Two players can only play together if their copies of the game follow the same rules.
const hash = createHash('sha256');
for (const f of readdirSync('src/sim').sort()) hash.update(readFileSync(`src/sim/${f}`));
const RULES = JSON.stringify(hash.digest('hex').slice(0, 12));

// The build is one self-contained HTML file, so it can be hosted anywhere or opened directly.
export default defineConfig({ base: './', define: { __RULES__: RULES }, plugins: [viteSingleFile()], test: { testTimeout: 20000 } });
