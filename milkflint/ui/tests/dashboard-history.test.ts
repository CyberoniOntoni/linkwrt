// Home's charts go on where they were when a person comes back from another page.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { continued } from '@/features/dashboard/keep-history';
import type { Sample } from '@/features/dashboard/use-dashboard';

const at = (t: number, wanDown: number, devices = 5): Sample => ({
  t,
  cpu: 0.1,
  memory: 0.3,
  wanDown,
  wanUp: 1,
  wifiDown: 1,
  wifiUp: 1,
  devices,
});

test('one point follows the other', () => {
  assert.deepEqual(continued([], at(100, 1), 2, 60), [at(100, 1)]);
  assert.deepEqual(continued([at(100, 1)], at(102.4, 2), 2, 60), [at(100, 1), at(102.4, 2)]);
});

test('twenty seconds on another page: the average of that time is in between, and no hole', () => {
  const points = continued([at(98, 9), at(100, 9, 4)], at(120, 3, 6), 2, 60);
  assert.equal(points.length, 12);
  assert.deepEqual(
    points.map((p) => p.t),
    [98, 100, 102, 104, 106, 108, 110, 112, 114, 116, 118, 120],
  );
  assert.ok(points.slice(2).every((p) => p.wanDown === 3));
  assert.ok(points.slice(2, -1).every((p) => p.devices === 4));
  assert.equal(points[11]?.devices, 6);
});

test('longer than the chart, or a clock that was set back: it starts again', () => {
  assert.equal(continued([at(100, 1)], at(220, 2), 2, 60).length, 1);
  assert.equal(continued([at(100, 1)], at(40, 2), 2, 60).length, 1);
});

test('never more points than the chart has', () => {
  let all: Sample[] = [];
  for (let i = 0; i < 80; i++) all = continued(all, at(i * 2, i), 2, 60);
  all = continued(all, at(200, 1), 2, 60);
  assert.equal(all.length, 60);
});
