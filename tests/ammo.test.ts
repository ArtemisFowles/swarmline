import { expect, it, vi } from 'vitest';
import { BUILDINGS, NOUN, type BuildingType } from '../src/sim/data';

vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {} }));

it('every turret can say what it fires and how that is made', async () => {
  const { ammoFor } = await import('../src/view/hud');
  const armed = (Object.keys(BUILDINGS) as BuildingType[]).filter((t) => BUILDINGS[t].turret);
  expect(armed.length).toBeGreaterThanOrEqual(11);
  for (const t of armed) { const a = ammoFor(t)!; expect(a.name, t).toBe(NOUN[BUILDINGS[t].turret!.feeds[0]]); expect(a.how, t).toMatch(/^made from .+ in an? \w/); }
  expect(ammoFor('arc')).toMatchObject({ name: 'coils', how: 'made from flux and screws in an assembler' });
  expect(ammoFor('smelter')).toBeNull();
});
