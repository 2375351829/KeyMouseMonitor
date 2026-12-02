import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseService } from '../electron/services/db';
import { exportData } from '../electron/services/export';
import { addDays } from '../electron/services/time';

const db = new DatabaseService(path.resolve('data'));
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'kmm-export-'));
const files = exportData(db, out, addDays(new Date(), -7), addDays(new Date(), 1), true, true, true);
console.log(files);
assert.equal(files.length, 3);
for (const file of files) {
  assert.ok(fs.existsSync(file), `missing ${file}`);
  assert.ok(fs.statSync(file).size > 0, `empty ${file}`);
}
const csv = fs.readFileSync(files[0], 'utf8');
assert.ok(csv.includes('type,bucket_or_exe,key_or_metric,count_or_value'));
const json = JSON.parse(fs.readFileSync(files[1], 'utf8'));
assert.ok(json.totals);
const md = fs.readFileSync(files[2], 'utf8');
assert.ok(md.includes('工作状态综合报告'));
db.close();
fs.rmSync(out, { recursive: true, force: true });
console.log('PASS export: csv / json / markdown');
