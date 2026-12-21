import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const parser = require('../js/parser.js');

// Load sample data from browser global script
const sampleScript = fs.readFileSync(path.resolve('js/sample-data.js'), 'utf8');
const ctx = { window: {} };
vm.runInNewContext(sampleScript, ctx);
const sample = ctx.window.SAMPLE_QAQC_DATA;

// 1. JSON snapshot parsing
const dataset = parser.parseDataset(sample, 'sample-revit-qaqc.json');
assert.equal(dataset.meta.projectName, 'Maple Creek Community Centre');
assert.equal(dataset.issues.length, sample.issues.length);
assert.equal(dataset.sheets.length, sample.sheets.length);

// 2. Sheet compliance & missing metadata detection
const wipSheet = dataset.sheets.find((s) => s.number === 'A105-WIP');
assert.ok(wipSheet, 'Expected A105-WIP sheet');
assert.equal(wipSheet.namingCompliant, false);
assert.deepEqual(wipSheet.missingFields, ['Checked By', 'Revision']);

const coverSheet = dataset.sheets.find((s) => s.number === 'G001');
assert.equal(coverSheet.namingCompliant, true);
assert.deepEqual(coverSheet.missingFields, []);

// 3. Metrics & health score calculation
const metrics = parser.computeMetrics(dataset.issues, dataset.meta);
assert.equal(metrics.totalIssues, sample.issues.length);
assert.equal(
  metrics.bySeverity.Critical + metrics.bySeverity.Warning + metrics.bySeverity.Info,
  dataset.issues.length
);
assert.ok(metrics.healthScore >= 0 && metrics.healthScore <= 100);
assert.ok(metrics.missingParams >= 4, 'Expected missing parameter findings');
assert.ok(metrics.duplicateMarks >= 3, 'Expected duplicate mark findings');
assert.ok(metrics.roomIssues >= 3, 'Expected room issues');

// 4. CSV round-trip parsing with quoted commas & escaped quotes
const csv = parser.issuesToCSV(dataset.issues);
const reparsed = parser.parseDataset(csv, 'roundtrip.csv');
assert.equal(reparsed.issues.length, dataset.issues.length);
assert.equal(reparsed.issues[0].elementId, dataset.issues[0].elementId);
assert.equal(reparsed.issues[0].severity, dataset.issues[0].severity);
assert.equal(reparsed.issues[0].message, dataset.issues[0].message);

// 5. Generic Revit CSV import with mixed column names
const customCsv = [
  'Priority,Revit Category,Discipline,Floor,Revit ID,Family,Rule,Description',
  'High,Doors,Architecture,L1,123456,"Single-Flush, 900mm",Duplicate Mark,"Mark ""D-101"" duplicated"',
  'low,Views,Mechanical,Unassigned,999001,Working Plan,Unplaced View,Not on sheet',
].join('\n');
const imported = parser.parseDataset(customCsv, 'custom.csv');
assert.equal(imported.issues.length, 2);
assert.equal(imported.issues[0].severity, 'Critical');
assert.equal(imported.issues[0].elementId, '123456');
assert.equal(imported.issues[0].familyType, 'Single-Flush, 900mm');
assert.equal(imported.issues[0].message, 'Mark "D-101" duplicated');
assert.equal(imported.issues[1].severity, 'Info');

// 6. Error handling on invalid inputs
assert.throws(() => parser.parseDataset('', 'empty.json'), /empty/i);
assert.throws(() => parser.parseDataset('{bad json', 'broken.json'), /invalid json/i);
assert.throws(() => parser.parseDataset('{"meta":{}}', 'no-issues.json'), /issues/i);

// 7. Empty issue list scores 100
const healthy = parser.computeMetrics([], { totalElements: 5000 });
assert.equal(healthy.healthScore, 100);
assert.equal(healthy.grade, 'A');

console.log('ALL JS PARSER TESTS PASSED');
