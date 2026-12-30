import { expect, test } from "vite-plus/test";
import { panAxis, zoomAt } from "../../src/ui/treeViewport.js";

test("wheel zoom preserves the graph point under the cursor, including at the limits", () => {
  const offset = { x: -160, y: 20 };
  const cursor = { x: 240, y: 100 };
  const next = zoomAt(offset, cursor, 100, 10);
  expect(next.percent).toBe(110);
  expect(next.x).toBeCloseTo(-200);
  expect(next.y).toBeCloseTo(12);
  const large = zoomAt(offset, cursor, 100, 150);
  expect(large).toEqual({ percent: 200, x: -560, y: -60 });
  expect(zoomAt(large, cursor, 200, 10)).toEqual(large);
  const small = zoomAt(large, cursor, 200, -180);
  expect(small).toEqual({ percent: 25, x: 140, y: 80 });
  expect(zoomAt(small, cursor, 25, 75)).toEqual({ ...offset, percent: 100 });
});

test("panning keeps both edges reachable and cannot lose a small or oversized tree", () => {
  expect(panAxis(0, 300, 600)).toEqual({ inset: 0, scroll: 0, extent: 600 });
  expect(panAxis(80, 300, 600)).toEqual({ inset: 80, scroll: 0, extent: 600 });
  expect(panAxis(-900, 300, 600)).toEqual({ inset: 0, scroll: 150, extent: 750 });
  expect(panAxis(-340, 900, 600)).toEqual({ inset: 0, scroll: 340, extent: 940 });
  expect(panAxis(800, 900, 600)).toEqual({ inset: 300, scroll: 0, extent: 1200 });
});
