import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Aggregator } from '../electron/services/aggregator';
import { defaultConfig } from '../electron/services/config';
import { DatabaseService } from '../electron/services/db';
import { dayRangeBucket, dayRangeUnix } from '../electron/services/time';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kmm-agg-'));
const db = new DatabaseService(dir);
const aggregator = new Aggregator(db, defaultConfig());
const base = Math.floor(Date.now() / 1000);

aggregator.handleEvent({ kind: 'foreground', exe: 'notepad', title: 'test.txt', ts: base });
for (let i = 0; i < 5; i++) {
  aggregator.handleEvent({ kind: 'key', vk: 0x41, scanCode: 0x1e, ts: base + i });
}
aggregator.handleEvent({ kind: 'button', button: 'left', down: true, x: 100, y: 100, ts: base + 6 });
aggregator.handleEvent({ kind: 'button', button: 'left', down: true, x: 101, y: 100, ts: base + 6 });
aggregator.handleEvent({ kind: 'wheel', delta: 120, ts: base + 7 });
aggregator.handleEvent({ kind: 'move', distance: 100, x: 200, y: 200, ts: base + 8 });
aggregator.flush();
aggregator.dispose();

const [fromB, toB] = dayRangeBucket(new Date());
const [fromTs, toTs] = dayRangeUnix(new Date());
const keys = db.queryTotalKeys(fromB, toB);
const mouse = db.queryMouseTotals(fromB, toB);
const apps = db.queryAppDurations(fromTs, toTs);
const keyCounts = db.queryKeyCounts(fromB, toB);

console.log(JSON.stringify({ keys, mouse, apps, keyCounts }, null, 2));
assert.equal(keys, 5);
assert.equal(mouse.clicksL, 2);
assert.equal(mouse.doubleClicks, 1);
assert.equal(mouse.wheel, 1);
assert.equal(mouse.distancePx, 100);
assert.ok(apps.some((a) => a.exe === 'notepad' && a.activeSec >= 0));
assert.ok(keyCounts.some((k) => k.keyCode === 0x41 && k.count === 5));

db.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log('PASS aggregator: key / click / double / wheel / distance / app segment');
