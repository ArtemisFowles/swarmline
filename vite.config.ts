import { defineConfig } from 'vitest/config';
import { viteSingleFile } from 'vite-plugin-singlefile';

// The build is one self-contained HTML file, so it can be hosted anywhere or opened directly.
export default defineConfig({ base: './', plugins: [viteSingleFile()], test: { testTimeout: 20000 } });
