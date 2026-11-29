// Final review I12: ?sim works only in a test build (dev server or a
// VITE_E2E=1 build). In production it is an ordinary address: no scripted
// face registration, no synthetic teach recording, no SIM phones or devices,
// and the live models stay on.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const src = (f: string): string => readFileSync(new URL(`../../src/${f}`, import.meta.url), 'utf8');

describe('?sim is a test-build switch only', () => {
  const main = src('canvas/canvasMain.ts');
  it('the canvas reads ?sim only when the build is a test build', () => {
    expect(main).toContain("const testBuild = import.meta.env.DEV || import.meta.env.VITE_E2E === '1';");
    // The flags come from bootFlags.ts (its behaviour: tests/canvas/judgesTour.test.ts).
    expect(main).toContain('canvasBootFlags(location.search, testBuild)');
    expect(main).not.toMatch(/params\.(?:has|get)\('sim'\)/);
    const flags = src('canvas/bootFlags.ts');
    // Every read of ?sim there is behind testBuild (the tour is ?tour=1, not ?sim).
    const lines = flags.split('\n').filter((l) => /p\.(?:has|get)\('sim'\)/.test(l));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line).toMatch(/testBuild/);
  });
  it('the old editor’s SIM_ACTIVE is a test-build switch too', () => {
    expect(src('sim.ts')).toMatch(/export const SIM_ACTIVE =\s*\(import\.meta\.env\.DEV \|\| import\.meta\.env\.VITE_E2E === '1'\) &&/);
  });
});
