import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, linkSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const bin = '_build/js/debug/build/cmd/main/main.js';
const baseline = 'examples/baseline.csv';
const delivery = 'examples/delivery-ok.csv';
const policy = 'examples/policy.json';
const gerberExamples = 'examples/gerber';

function run(args, expectedExit, nodeArgs = []) {
  const result = spawnSync(process.execPath, [...nodeArgs, bin, ...args], { encoding: 'utf8' });
  assert.ifError(result.error);
  assert.equal(result.status, expectedExit, result.stderr || result.stdout);
  return JSON.parse(result.stdout);
}

test('rejects duplicate and misnamed tolerances before judging a board', t => {
  const work = mkdtempSync(join(tmpdir(), 'moonplacement-policy-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const input = join(work, 'policy.json');
  const shifted = join(work, 'shifted.csv');
  const copper = join(work, 'offset.gbr');
  const settings = JSON.parse(readFileSync(policy, 'utf8'));
  settings.delivery = settings.baseline;
  const audit = (text, args, expectedExit) => {
    writeFileSync(input, text);
    return run([baseline, args[0], input, ...args.slice(1)], expectedExit);
  };
  writeFileSync(shifted, readFileSync(baseline, 'utf8').replace('U3,MCU,QFN-16,20,20', 'U3,MCU,QFN-16,21,20'));
  const correctPose = audit(JSON.stringify(settings), [shifted], 1);
  assert.deepEqual(correctPose.differences.map(({ ref, distance_mm }) => [ref, distance_mm]), [['U3', 1]]);
  const duplicate = JSON.stringify(settings).replace(/}$/, ',"position_tolerance_mm":2}');
  const duplicateError = audit(duplicate, [shifted], 64);
  assert.equal(duplicateError.status, 'input_error');
  assert.equal(duplicateError.field, 'position_tolerance_mm');
  assert.match(duplicateError.message, /重复/);

  writeFileSync(copper, readFileSync('examples/top-copper.gbr', 'utf8').replace('X24000000Y13000000', 'X24050000Y13000000'));
  const correctPad = audit(JSON.stringify({ ...settings, pad_tolerance_mm: 0.04 }), [baseline, copper], 1);
  assert.deepEqual(correctPad.pad_differences.map(({ ref }) => ref), ['D1']);
  assert.ok(Math.abs(correctPad.pad_differences[0].distance_mm - 0.05) < 1e-9);
  const typo = audit(JSON.stringify({ ...settings, pad_tolerence_mm: 0.04 }), [baseline, copper], 64);
  assert.equal(typo.status, 'input_error');
  assert.equal(typo.field, 'pad_tolerence_mm');
  assert.match(typo.message, /未知配置项/);
});

test('placement profiles validate the chosen columns, literal prefix and scope', t => {
  const work = mkdtempSync(join(tmpdir(), 'moonplacement-import-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const input = join(work, 'policy.json');
  const fixture = 'examples/hardware/antmicro-usb-c-power-adapter';
  const base = join(fixture, 'kicad-placement.csv');
  const target = join(fixture, 'easyeda-pro-placement.csv');
  const settings = JSON.parse(readFileSync(join(fixture, 'import-policy.json'), 'utf8'));
  const { expected_refs, delivery: rule } = settings.placement_import;
  const audit = (profile, exit) => {
    writeFileSync(input, JSON.stringify({ ...settings, placement_import: profile }));
    return run([base, target, input], exit);
  };
  for (const [profile, field] of [
    [{ expected_refs, exclude_refs: ['TP1'] }, 'placement_import'],
    [{ expected_refs: ['C1', 'c1'] }, 'placement_import.expected_refs'],
    [{ exclude_refs: [' c1 '] }, 'placement_import'],
    [{ expected_refs: [] }, 'placement_import.expected_refs'],
    [{ delivery: { coordinates: 'center' } }, 'placement_import.delivery.coordinates'],
    [{ delivery: { footprint_prefix: 'antmicro-footprints' } }, 'placement_import.delivery.footprint_prefix'],
    [{ delivery: { coordinate: 'ref' } }, 'placement_import.delivery.coordinate'],
  ]) {
    assert.equal(audit(profile, 64).field, field);
  }
  const missingPair = audit({ baseline: { coordinates: 'ref' } }, 64);
  assert.match(missingPair.message, /Ref X 和 Ref Y/);
  const centre = audit({ expected_refs, delivery: { ...rule, coordinates: 'mid' } }, 1);
  assert.equal(centre.placement_import.delivery.x_column, 'Mid X');
  assert.deepEqual(centre.differences.map(({ kind }) => kind), Array(4).fill('position'));
  const wrongPrefix = audit({ expected_refs, delivery: { ...rule, footprint_prefix: 'other:' } }, 1);
  assert.deepEqual(wrongPrefix.differences.map(({ kind }) => kind), Array(97).fill('package'));
  const excluded = audit({ delivery: rule, exclude_refs: [' tp1 '] }, 1);
  assert.equal(excluded.placement_import.scope, 'excluded');
  assert.deepEqual(excluded.placement_import.delivery.excluded_refs, ['TP1']);
  assert.ok(excluded.differences.some(item => item.ref === 'TP2' && item.kind === 'extra'));
});

test('evaluates flash scaling and transformed aperture macros before auditing pads', () => {
  for (const [file, exit, status, count, distance] of [
    ['pad-scaled.gbr', 1, 'different', 2, 0.6],
    ['macro-transformed.gbr', 1, 'different', 1, 2.0],
    ['macro-transformed-pass.gbr', 0, 'pass', 1, 0.0],
  ]) {
    const report = run([baseline, delivery, policy, join(gerberExamples, file)], exit);
    assert.equal(report.status, status, file);
    assert.equal(report.pad_status, 'complete', file);
    assert.deepEqual(report.differences, [], file);
    assert.deepEqual(report.pad_warnings, [], file);
    const pad = report.pad_evidence.find(item => item.ref === 'D1');
    assert.equal(pad.evidence.pad_count, count, file);
    assert.equal(pad.evidence.within_tolerance, exit === 0, file);
    assert.ok(Math.abs(pad.evidence.distance_mm - distance) < 0.0001, file);
    assert.deepEqual(report.pad_differences.map(({ ref, kind }) => [ref, kind]),
      exit === 1 ? [['D1', 'pad_offset']] : [], file);
  }
});

test('distinguishes transparent holes from solid copper and preserves earlier copper', () => {
  for (const [file, evidence] of [
    ['hole-solid.gbr', 'copper_only'],
    ['hole-standard.gbr', 'unverified'],
    ['hole-macro.gbr', 'unverified'],
    ['hole-macro-underlay.gbr', 'copper_only'],
  ]) {
    const report = run([baseline, delivery, policy, join(gerberExamples, file)], 2);
    assert.equal(report.reason, 'insufficient_pad_evidence', file);
    assert.equal(report.pad_checked, 4, file);
    assert.equal(report.pad_status, 'incomplete', file);
    assert.deepEqual(report.pad_evidence.find(({ ref }) => ref === 'D1').evidence,
      { status: evidence }, file);
    assert.deepEqual(report.pad_differences, [], file);
    assert.deepEqual(report.pad_warnings, [], file);
  }
});

test('rejects Gerber commands whose geometry cannot be isolated', t => {
  const work = mkdtempSync(join(tmpdir(), 'moonplacement-gerber-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const file = join(work, 'case.gbr');
  const original = readFileSync(join(gerberExamples, 'macro-transformed-pass.gbr'), 'utf8');
  for (const [input, message] of [
    [original.replace('1,1,$1,$2,0,0*%', '1,1,$1,$2,0,0*1,0,0.2,0,0,0*%'), /圆孔必须/],
    [original.replace('1,1,$1,$2,0,0*%', '1,1,$1,$2,0,0*1,0,0.2,0,0,0*1,1,0.1,0,0,0*%'), /多图元光圈宏/],
    [original.replace('M02*', '%SRX2Y1I1J0*%M02*'), /步进重复缺少结束/],
    [original.replace('M02*', '%ABD20*%M02*'), /块光圈缺少结束/],
  ]) {
    writeFileSync(file, input);
    assert.match(run([baseline, delivery, policy, file], 64).message, message);
  }
});

test('AB inside SR agrees with manually expanded flashes and flags only duplicate ownership', () => {
  const compact = run([baseline, delivery, policy, join(gerberExamples, 'panel-ab-sr.gbr')], 2);
  const explicit = run([baseline, delivery, policy, join(gerberExamples, 'panel-ab-expanded.gbr')], 2);
  assert.deepEqual(compact.pad_differences, explicit.pad_differences);
  assert.equal(compact.pad_checked, 4);
  assert.deepEqual(compact.pad_evidence.filter(e => e.ref !== 'D1'),
    explicit.pad_evidence.filter(e => e.ref !== 'D1'));
  assert.deepEqual(compact.pad_evidence.find(e => e.ref === 'D1').evidence,
    { status: 'unverified', reason: 'repeated_reference' });
  assert.deepEqual(explicit.pad_evidence.find(e => e.ref === 'D1').evidence,
    { status: 'copper_only' });
});

test('panel repeats do not average duplicated references into a phantom pad offset', t => {
  const work = mkdtempSync(join(tmpdir(), 'moonplacement-panel-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const html = join(work, 'panel.html');
  const report = run([baseline, delivery, policy, join(gerberExamples, 'panel-sr.gbr'), '--html', html], 2);
  assert.equal(report.status, 'indeterminate');
  assert.equal(report.pad_checked, 4);
  assert.deepEqual(report.pad_differences, []);
  assert.deepEqual(report.pad_evidence.find(({ ref }) => ref === 'D1').evidence,
    { status: 'unverified', reason: 'repeated_reference' });
  assert.match(readFileSync(html, 'utf8'), /D1（顶面）：拼板中位号重复，请按单元拆分后核验/);
});

test('selects each cell of a 2x2 panel and identifies only the shifted D1', t => {
  const work = mkdtempSync(join(tmpdir(), 'moonplacement-cell-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const panel = join(gerberExamples, 'panel-cell-2x2.gbr');
  for (const row of [1, 2]) {
    for (const column of [1, 2]) {
      const html = join(work, `cell-${row}-${column}.html`);
      const shifted = row === 2 && column === 2;
      const report = run([baseline, delivery, policy, panel, '--panel-cell', `${row},${column}`, '--html', html],
        shifted ? 1 : 0);
      assert.equal(report.pad_checked, 5);
      assert.equal(report.pad_status, 'complete');
      assert.deepEqual(report.differences, []);
      assert.deepEqual(report.panel_cells, [{ side: 'top', row, column, rows: 2, columns: 2,
        offset_x_mm: (column - 1) * 40, offset_y_mm: (row - 1) * 40 }]);
      const expected = shifted ? [['D1', 'pad_offset']] : [];
      assert.deepEqual(report.pad_differences.map(({ ref, kind }) => [ref, kind]), expected);
      if (shifted) assert.ok(Math.abs(report.pad_differences[0].distance_mm - 0.30) < 0.0001);
      assert.match(readFileSync(html, 'utf8'), new RegExp(`顶面拼板单元：第 ${row} 行，第 ${column} 列`));
    }
  }
});

test('panel cell selection rejects invalid indexes, missing grids and crossing geometry', t => {
  const work = mkdtempSync(join(tmpdir(), 'moonplacement-bad-panel-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const panel = join(gerberExamples, 'panel-cell-2x2.gbr');
  const original = readFileSync(panel, 'utf8');
  const scratch = join(work, 'bad.gbr');
  for (const [args, message] of [
    [[panel, '--panel-cell', '3,1'], /超出范围/],
    [[panel, '--panel-cell', '0,1'], /从 1 开始/],
    [[panel, '--panel-cell', '1,2,3'], /行,列/],
    [[panel, '--panel-cell', '1,2', '--panel-cell', '1,1'], /只能提供一次/],
    [[panel, '--panel-cell'], /只能提供一次/],
    [['--panel-cell', '1,2'], /需要提供 Gerber/],
    [['examples/top-copper.gbr', '--panel-cell', '1,1'], /恰好有一组/],
  ]) {
    assert.match(run([baseline, delivery, policy, ...args], 64).message, message);
  }
  for (const [edited, message] of [
    [original.replace('I40J40', 'I20J40'), /重叠、相切/],
    [original.replace('M02*', 'D10*X40000000Y13000000D03*M02*'), /跨越拼板单元边界/],
  ]) {
    writeFileSync(scratch, edited);
    assert.match(run([baseline, delivery, policy, scratch, '--panel-cell', '1,1'], 64).message, message);
  }
  writeFileSync(scratch, original.replace('I40J40', 'I41J40'));
  const mixed = run([baseline, delivery, policy, panel, scratch, '--panel-cell', '1,1'], 2);
  assert.deepEqual(mixed.panel_cells.map(({ side }) => side), ['top']);
  assert.equal(mixed.pad_layers[0].status, 'complete');
  assert.match(mixed.pad_layers[1].message, /顶层与底层 SR 网格/);
});

test('keeps unrelated flash evidence when a layer has arcs or clear objects', t => {
  const work = mkdtempSync(join(tmpdir(), 'moonplacement-clearance-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const file = join(work, 'case.gbr');
  const original = readFileSync(join(gerberExamples, 'macro-transformed-pass.gbr'), 'utf8');
  const reset = '%LMN*%%LR0*%%LS1*%D10*';
  const arc = direction => reset + 'X24000000Y13400000D02*G75*' + direction +
    '*X24400000Y13000000I0J-400000D01*';
  for (const [statement, message] of [
    [arc('G02'), null],
    [arc('G03'), null],
    [reset + '%LPC*%X40000000Y40000000D03*', /清除对象/],
  ]) {
    writeFileSync(file, original.replace('M02*', statement + 'M02*'));
    const report = run([baseline, delivery, policy, file], 0);
    assert.equal(report.pad_status, 'complete');
    assert.equal(report.pad_checked, 5);
    if (message) assert.match(report.pad_warnings[0].message, message);
    else assert.deepEqual(report.pad_warnings, []);
  }
  for (const [statement, kind] of [
    [reset + '%LPC*%X24000000Y13000000D03*', 'flash'],
    [reset + '%LPC*%G01*X23500000Y13000000D02*X24500000D01*', 'line'],
    ['%LPC*%' + arc('G03'), 'arc'],
    ['%LPC*%G75*G36*X24000000Y13400000D02*G03*' +
      'X24400000Y13000000I0J-400000D01*G01*X24000000Y13400000D01*G37*', 'region'],
  ]) {
    writeFileSync(file, original.replace('M02*', statement + 'M02*'));
    const report = run([baseline, delivery, policy, file], 2);
    assert.equal(report.reason, 'insufficient_pad_evidence');
    assert.equal(report.pad_status, 'incomplete');
    assert.equal(report.pad_checked, 4);
    const { clearance, ...status } = report.pad_evidence.find(item => item.ref === 'D1').evidence;
    assert.deepEqual(status, { status: 'unverified', reason: 'possible_clearance' });
    assert.equal(clearance.pad.pin, '1');
    assert.ok(Math.abs(clearance.pad.x_mm - 24) < 1e-8);
    assert.ok(Math.abs(clearance.pad.y_mm - 13) < 1e-8);
    assert.equal(clearance.object.kind, kind);
    assert.ok(clearance.object.object_number > clearance.pad.object_number);
    assert.ok(clearance.object.statement_number > clearance.pad.statement_number);
    assert.ok(Object.values(clearance.object.bounds_mm).every(Number.isFinite));
    assert.deepEqual(report.pad_differences, []);
  }
  writeFileSync(file, original.replace('%TO.P,D1,1*%',
    '%LPC*%X24000000Y13000000D03*%LPD*%%TO.P,D1,1*%'));
  const repainted = run([baseline, delivery, policy, file], 0);
  assert.equal(repainted.pad_checked, 5);
  assert.match(repainted.pad_warnings[0].message, /清除对象/);
});

test('clearance follows the arc sweep and records the affected pin and object in HTML', t => {
  const work = mkdtempSync(join(tmpdir(), 'moonplacement-clear-html-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const html = join(work, 'report.html');
  const file = join(gerberExamples, 'arc-clearance.gbr');
  const report = run([baseline, delivery, policy, file, '--html', html], 2);
  assert.equal(report.pad_status, 'incomplete');
  assert.equal(report.pad_checked, 4);
  const unverified = report.pad_evidence.filter(({ evidence }) => evidence.status === 'unverified');
  assert.deepEqual(unverified.map(({ ref, side, evidence }) => [ref, side, evidence.reason]),
    [['C1', 'top', 'possible_clearance']]);
  assert.equal(unverified[0].evidence.clearance.object.kind, 'arc');
  assert.match(readFileSync(html, 'utf8'), /C1（顶面）.*引脚 1 中心 \(30, 10\) mm.*清除圆弧 #\d+/);
  const u3 = report.pad_evidence.find(({ ref }) => ref === 'U3').evidence;
  assert.equal(u3.status, 'by_reference');
  assert.equal(u3.within_tolerance, true);
  assert.deepEqual(report.pad_differences, []);
});

test('clears the copper in an arc region while preserving a pad inside its cut-in', () => {
  const report = run([baseline, delivery, policy, join(gerberExamples, 'region-cut-in.gbr')], 2);
  assert.equal(report.pad_checked, 4);
  assert.deepEqual(report.pad_evidence.filter(({ evidence }) => evidence.status === 'unverified')
    .map(({ ref, side, evidence }) => [ref, side, evidence.reason, evidence.clearance.object.kind]),
    [['C1', 'top', 'possible_clearance', 'region']]);
  assert.equal(report.pad_evidence.find(({ ref }) => ref === 'D1').evidence.within_tolerance, true);
});

test('two-hole aperture reports the transformed centroid of the remaining copper', () => {
  const report = run([baseline, delivery, policy, join(gerberExamples, 'macro-two-holes.gbr')], 0);
  const evidence = report.pad_evidence.find(({ ref }) => ref === 'D1').evidence;
  const expected = 2 * Math.PI * (0.6 ** 2 * 0.8 - 0.4 ** 2) /
    (15 - Math.PI * (0.4 ** 2 + 0.6 ** 2));
  assert.equal(evidence.pad_count, 1);
  assert.ok(Math.abs(evidence.distance_mm - expected) < 0.0001);
  assert.deepEqual(report.pad_differences, []);
});

test('normalizes inches, origin shift and bottom X', () => {
  const report = run([baseline, delivery, policy], 0);
  assert.equal(report.schema_version, 3);
  assert.equal(report.status, 'pass');
  assert.equal(report.frame.delivery_bottom_x, 'negated');
  assert.ok(Math.abs(report.frame.delivery_to_baseline_mm.x - 5) < 0.00002);
  assert.ok(Math.abs(report.frame.delivery_to_baseline_mm.y - 7) < 0.00002);
  assert.deepEqual(report.anchor_issues, []);
  assert.deepEqual(report.frame.anchor_residuals.map(({ ref }) => ref), report.anchors);
  assert.ok(report.frame.anchor_residuals.every(anchor => anchor.within_anchor_tolerance));
  assert.deepEqual(report.differences, []);
});

test('HTML markers and position arrows use the same millimetre frame as the audit', t => {
  const work = mkdtempSync(join(tmpdir(), 'moonplacement-board-frame-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const settings = JSON.parse(readFileSync(policy, 'utf8'));
  const board = [
    ['R1', 0, 0, 'top'], ['R2', 20, 0, 'top'], ['R3', 10, 20, 'bottom'], ['U3', 10, 10, 'top'],
  ];
  function tables(unitScale, negate, shifted) {
    return ['Ref,PosX,PosY,Rot,Side', ...board.map(([ref, x, y, side]) => {
      const moved = ref === 'U3' && shifted;
      const dx = moved ? 0.6 : 0;
      const dy = moved ? -0.8 : 0;
      const sign = negate && side === 'bottom' ? -1 : 1;
      return [ref, ((x + dx) * sign / unitScale).toFixed(15), ((y + dy) / unitScale).toFixed(15), 0, side].join(',');
    })].join('\n');
  }
  const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} vs ${expected}`);
  for (const [unit, scale, bottom_x] of [
    ['mm', 1, 'direct'], ['in', 25.4, 'direct'], ['mil', 0.0254, 'direct'],
    ['mm', 1, 'negated'], ['in', 25.4, 'negated'],
  ]) {
    const input = join(work, 'policy.json');
    const base = join(work, 'baseline.csv');
    const delivered = join(work, 'delivery.csv');
    const html = join(work, `${unit}-${bottom_x}.html`);
    const convention = { ...settings.baseline, unit, bottom_x };
    writeFileSync(input, JSON.stringify({ ...settings, baseline: convention, delivery: convention,
      anchors: ['R1', 'R2', 'R3'] }));
    writeFileSync(base, tables(scale, bottom_x === 'negated', false));
    writeFileSync(delivered, tables(scale, bottom_x === 'negated', true));
    const report = run([base, delivered, input, '--html', html], 1);
    assert.deepEqual(report.baseline_coordinates,
      unit === 'mm' && bottom_x === 'direct' ? undefined : { unit, bottom_x });
    const [finding] = report.differences;
    assert.equal(report.differences.length, 1);
    assert.equal(finding.ref, 'U3');
    assert.equal(finding.kind, 'position');
    close(finding.delta_x_mm, 0.6);
    close(finding.delta_y_mm, -0.8);
    close(finding.distance_mm, 1);

    const svg = readFileSync(html, 'utf8').match(/<svg\b[\s\S]*?<\/svg>/)[0];
    const markers = new Map([...svg.matchAll(/<circle cx="([^"]+)" cy="([^"]+)"[^>]*\/><text[^>]*>([^<]+)<\/text>/g)]
      .map(([, x, y, ref]) => [ref, [Number(x), Number(y)]]));
    assert.equal(markers.size, 4);
    for (const [ref, x, y] of [['R1', 50, 430], ['R2', 430, 430], ['R3', 240, 50], ['U3', 240, 240]]) {
      close(markers.get(ref)[0], x);
      close(markers.get(ref)[1], y);
    }
    const arrows = [...svg.matchAll(/<line x1="([^"]+)" y1="([^"]+)" x2="([^"]+)" y2="([^"]+)"[^>]*marker-end="url\(#arrow\)"/g)];
    assert.equal(arrows.length, 1);
    const [x1, y1, x2, y2] = arrows[0].slice(1).map(Number);
    close(x1, 240);
    close(y1, 240);
    close(x2 - x1, 11.4);
    close(y2 - y1, 15.2);
    close(Math.hypot(x2 - x1, y2 - y1), 19);
  }
});

test('reports missing, wrong side, position, angle and extra designators', () => {
  const report = run([baseline, 'examples/delivery-errors.csv', policy], 1);
  assert.equal(report.status, 'different');
  assert.deepEqual(
    report.differences.map(({ ref, kind }) => [ref, kind]),
    [['C7', 'missing'], ['D1', 'side'], ['J1', 'position'], ['U3', 'angle'], ['R99', 'extra']],
  );
  assert.ok(Math.abs(report.differences[2].distance_mm - 1) < 0.00003);
  assert.equal(report.differences[3].delta_deg, -180);
});

test('reports an ambiguous frame with evidence for both conventions', () => {
  const report = run([baseline, delivery, 'examples/policy-ambiguous.json'], 2);
  assert.equal(report.status, 'indeterminate');
  assert.equal(report.reason, 'ambiguous_frame');
  assert.equal(report.frame, null);
  assert.deepEqual(report.candidate_frames.map(frame => frame.delivery_bottom_x), ['direct', 'negated']);
  assert.ok(report.candidate_frames.every(frame => frame.anchor_residuals.length === 3));
});

test('registers a continuous rotation and scale from the anchors', () => {
  const report = run(
    [baseline, 'examples/delivery-similarity.csv', 'examples/policy-similarity.json'],
    0,
  );
  assert.equal(report.schema_version, 3);
  assert.equal(report.status, 'pass');
  assert.equal(report.frame.delivery_bottom_x, 'negated');
  assert.ok(Math.abs(report.frame.rotation_deg - 2.5) < 1e-4);
  assert.ok(Math.abs(report.frame.scale - 1.0003) < 1e-6);
  assert.ok(Math.abs(report.frame.delivery_to_baseline_mm.x - 1.2) < 1e-5);
  assert.ok(report.frame.anchor_residuals.every(anchor => anchor.inlier));
  assert.deepEqual(report.differences, []);
});

test('cross-checks delivery coordinates against a Gerber copper layer', () => {
  const report = run([baseline, delivery, policy, 'examples/top-copper.gbr'], 0);
  assert.equal(report.status, 'pass');
  assert.equal(report.pad_checked, 5);
  assert.equal(report.pad_status, 'complete');
  assert.deepEqual(report.pad_sides, ['top']);
  assert.ok(report.pad_evidence.every(({evidence}) => evidence.within_tolerance));
  assert.deepEqual(report.pad_differences, []);
});

test('incomplete pad ownership never becomes a pass or hides a known offset', t => {
  const directory = mkdtempSync(join(tmpdir(), 'moonplacement-copper-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const copper = join(directory, 'partial.gbr');
  const good = readFileSync('examples/top-copper.gbr', 'utf8');
  const shifted = good.replace('X24000000Y13000000D03', 'X26000000Y13000000D03');
  const find = (report, ref) => report.pad_evidence.find(item => item.ref === ref).evidence;
  for (const [text, status] of [[good, 'copper_only'], [shifted, 'unverified']]) {
    writeFileSync(copper, text.replace('%TO.C,D1*%', '%TD*%'));
    const report = run([baseline, delivery, policy, copper], 2);
    assert.equal(report.reason, 'insufficient_pad_evidence');
    assert.equal(report.pad_status, 'incomplete');
    assert.equal(report.pad_checked, 4);
    assert.equal(find(report, 'D1').status, status);
    assert.deepEqual(report.pad_differences, []);
  }
  const pins = shifted.replace(/%TO\.C,([^*]+)\*%/g, '%TO.P,$1,1*%');
  writeFileSync(copper, pins.replace('X26000000Y13000000D03', 'X24300000Y13000000D03')
    .replace('%TO.P,U3,1*%', '%TD*%'));
  const report = run([baseline, delivery, policy, copper], 1);
  assert.equal(report.pad_status, 'incomplete');
  assert.equal(find(report, 'U3').status, 'copper_only');
  assert.equal(find(report, 'D1').within_tolerance, false);
  assert.deepEqual(report.pad_differences.map(item => item.ref), ['D1']);
});

test('reports a pad offset when copper disagrees with the placement', () => {
  const report = run(
    [baseline, delivery, policy, 'examples/top-copper-shifted.gbr'],
    1,
  );
  assert.equal(report.status, 'different');
  assert.deepEqual(
    report.pad_differences.map(({ ref, kind }) => [ref, kind]),
    [['D1', 'pad_offset']],
  );
});

test('normalizes supported Gerber coordinates and rejects malformed coordinates', t => {
  const directory = mkdtempSync(join(tmpdir(), 'moonplacement-gerber-format-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const copper = join(directory, 'copper.gbr');
  const original = readFileSync('examples/top-copper.gbr', 'utf8');
  const trailing = original.replace('FSLAX46Y46', 'FSTAX46Y46')
    .replace(/([XY])([0-9]{8})/g, (_, axis, digits) =>
      axis + digits.padStart(10, '0').replace(/0+$/, ''))
    .replace('X0024Y0013D03*', 'X0024Y0013D02*\nD03*');
  assert.notEqual(trailing, original);
  assert.match(trailing, /D02\*\nD03\*/);
  writeFileSync(copper, trailing);
  const good = run([baseline, delivery, policy, copper], 0);
  assert.equal(good.pad_checked, 5);
  assert.deepEqual(good.pad_differences, []);
  for (const [text, message] of [
    [original.replace('X24000000Y13000000D03', 'XYD03'), /坐标缺少数值/],
    [original.replace('X24000000Y13000000D03', 'X24000000000Y13000000D03'), /FS 位宽/],
    [original.replace('FSLAX46Y46', 'FSLIX46Y46'), /增量坐标/],
    [original.replace('FSLAX46Y46', 'FSLAX46Y45'), /X\/Y 位宽/],
  ]) {
    writeFileSync(copper, text);
    const report = run([baseline, delivery, policy, copper], 64);
    assert.equal(report.status, 'input_error');
    assert.equal(report.field, copper);
    assert.match(report.message, message);
  }
});

test('writes an HTML report with a board map', t => {
  const directory = mkdtempSync(join(tmpdir(), 'moonplacement-html-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const target = join(directory, 'report.html');
  const report = run(
    [baseline, delivery, policy, 'examples/top-copper.gbr', '--html', target],
    0,
  );
  assert.equal(report.status, 'pass');
  const html = readFileSync(target, 'utf8');
  assert.match(html, /<svg/);
  assert.match(html, /MoonPlacement/);
  const refused = run([baseline, delivery, policy, '--html', target], 64);
  assert.equal(refused.field, target);
  assert.match(refused.message, /目标已存在/);
  assert.equal(readFileSync(target, 'utf8'), html);
  assert.deepEqual(readdirSync(directory), ['report.html']);
});

test('rejects declared bottom, inner and non-copper layers in the top input', t => {
  const directory = mkdtempSync(join(tmpdir(), 'moonplacement-layer-role-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const source = readFileSync('examples/top-copper.gbr', 'utf8');
  const copper = join(directory, '顶层.gbr');
  const html = join(directory, 'output.html');
  for (const header of [
    '%TF.FileFunction,Copper,L2,Bot*%',
    '%TF.FileFunction,Copper,L2,Inr,Plane*%',
    '%TF.FileFunction,Soldermask,Top*%',
    'G04 #@! TF.FileFunction,Copper,L2,Bot*',
  ]) {
    writeFileSync(copper, header + '\n' + source);
    const report = run([baseline, delivery, policy, copper, '--html', html], 64);
    assert.equal(report.status, 'input_error');
    assert.equal(report.field, copper);
    assert.match(report.message, /\.FileFunction 与顶层铜输入不符/);
    assert.deepEqual(readdirSync(directory), ['顶层.gbr']);
  }

  writeFileSync(copper, '%TF.FileFunction,Copper,L1,Top*%\n' + source);
  const wrongBottom = run([baseline, delivery, policy, copper, copper], 2);
  assert.equal(wrongBottom.pad_layers[0].status, 'complete');
  assert.equal(wrongBottom.pad_layers[1].status, 'failed');
  assert.match(wrongBottom.pad_layers[1].message, /\.FileFunction 与底层铜输入不符/);
  const valid = run([baseline, delivery, policy, copper], 0);
  assert.deepEqual(valid.pad_warnings, []);

  const legacy = run([baseline, delivery, policy, 'examples/top-copper.gbr'], 0);
  assert.equal(legacy.pad_status, 'complete');
  assert.deepEqual(legacy.pad_warnings.map(item => item.side), ['top']);
  assert.match(legacy.pad_warnings[0].message, /缺少 \.FileFunction/);
});

test('bottom-only input supports receipts, deviations and direct panel selection', t => {
  const work = mkdtempSync(join(tmpdir(), 'moonplacement-bottom-only-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const original = join(gerberExamples, 'bottom-copper-matching.gbr');
  const inputs = [baseline, delivery, policy];
  const receipt = join(work, 'receipt.json');
  const report = run([...inputs, original, '--bottom-only', '--receipt', receipt], 0);
  assert.deepEqual(report.pad_sides, ['bottom']);
  assert.equal(report.pad_status, 'complete');
  assert.equal(report.pad_checked, 3);
  const saved = JSON.parse(readFileSync(receipt, 'utf8'));
  assert.deepEqual(saved.report, report);
  assert.deepEqual(saved.inputs.map(({ role }) => role), ['policy', 'baseline', 'delivery', 'bottom_gerber']);
  assert.equal(saved.inputs.at(-1).sha256, createHash('sha256').update(readFileSync(original)).digest('hex'));

  const modified = join(work, 'shifted.gbr');
  const copper = readFileSync(original, 'utf8');
  writeFileSync(modified, copper.replace('X25000000', 'X25300000'));
  const shifted = run([...inputs, '--bottom-only', modified], 1);
  assert.deepEqual(shifted.pad_differences.map(item => item.ref), ['C7']);
  assert.ok(Math.abs(shifted.pad_differences[0].distance_mm - 0.30) < 0.0001);

  const panel = join(work, 'panel.gbr');
  writeFileSync(panel, copper.replace('D10*', '%SRX2Y2I50J50*%D10*').replace('M02*', '%SR*%M02*'));
  const selected = run([...inputs, panel, '--bottom-only', '--panel-cell', '2,2'], 0);
  assert.equal(selected.pad_checked, 3);
  assert.deepEqual(selected.panel_cells.map(({ side, row, column }) => [side, row, column]), [['bottom', 2, 2]]);
});

test('bottom-only requires exactly one layer and enforces its FileFunction', t => {
  const work = mkdtempSync(join(tmpdir(), 'moonplacement-bottom-role-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const inputs = [baseline, delivery, policy];
  const bottom = join(gerberExamples, 'bottom-copper-matching.gbr');
  for (const extra of [[], [bottom, bottom], [bottom, '--bottom-only']]) {
    assert.equal(run([...inputs, '--bottom-only', ...extra], 64).field, 'bottom_only');
  }
  const top = join(work, 'declared-top.gbr');
  writeFileSync(top, readFileSync(bottom, 'utf8').replace('Copper,L2,Bot', 'Copper,L1,Top'));
  const report = run([...inputs, top, '--bottom-only'], 64);
  assert.equal(report.field, top);
  assert.match(report.message, /\.FileFunction 与底层铜输入不符/);
});

test('a failed top layer retains bottom evidence, HTML and both input fingerprints', t => {
  const work = mkdtempSync(join(tmpdir(), 'moonplacement-partial-copper-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const broken = join(work, 'broken.gbr');
  const original = join(gerberExamples, 'bottom-copper-matching.gbr');
  const shifted = join(work, 'shifted.gbr');
  writeFileSync(broken, '%FSLAX46Y46*%%MOINVALID*%M02*');
  writeFileSync(shifted, readFileSync(original, 'utf8').replace('X25000000', 'X25300000'));
  const html = join(work, 'result.html');
  const receipt = join(work, 'receipt.json');
  const partial = run([baseline, delivery, policy, broken, original, '--html', html, '--receipt', receipt], 2);
  assert.equal(partial.reason, 'incomplete_gerber_layers');
  assert.equal(partial.pad_status, 'incomplete');
  assert.equal(partial.pad_skipped, false);
  assert.deepEqual(partial.pad_differences, []);
  assert.deepEqual(partial.pad_layers[1], { side: 'bottom', status: 'complete', checked: 3, targets: 3 });
  assert.match(partial.pad_layers[0].message, /MO 单位/);
  assert.match(readFileSync(html, 'utf8'), /顶铜核验失败/);
  assert.match(readFileSync(html, 'utf8'), /底铜已核验全部位号/);
  const saved = JSON.parse(readFileSync(receipt, 'utf8'));
  assert.deepEqual(saved.report, partial);
  assert.deepEqual(saved.inputs.slice(-2).map(({ role }) => role), ['top_gerber', 'bottom_gerber']);
  assert.equal(saved.inputs.at(-2).sha256, createHash('sha256').update(readFileSync(broken)).digest('hex'));

  const different = run([baseline, delivery, policy, broken, shifted], 1);
  assert.deepEqual(different.pad_differences.map(item => item.ref), ['C7']);
  assert.ok(Math.abs(different.pad_differences[0].distance_mm - 0.30) < 0.0001);
  const both = run([baseline, delivery, policy, broken, broken], 2);
  assert.equal(both.pad_skipped, true);
  assert.deepEqual(both.pad_layers.map(item => item.status), ['failed', 'failed']);
});

test('keeps input and aliases intact when they are selected as the report target', t => {
  const directory = mkdtempSync(join(tmpdir(), 'moonplacement-protect-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const input = join(directory, '设计.csv');
  const hardLink = join(directory, '现有报告.html');
  copyFileSync(baseline, input);
  linkSync(input, hardLink);
  const targets = [input, hardLink];
  if (process.platform !== 'win32') {
    const symbolicLink = join(directory, '悬空报告.html');
    symlinkSync(join(directory, '不存在.html'), symbolicLink);
    targets.push(symbolicLink);
  }
  const entries = readdirSync(directory).sort();
  const original = readFileSync(input);
  for (const target of targets) {
    const report = run([input, delivery, policy, '--html', target], 64);
    assert.equal(report.field, target);
    assert.equal(report.status, 'input_error');
    assert.match(report.message, /目标已存在/);
    assert.deepEqual(readFileSync(input), original);
    assert.deepEqual(readFileSync(hardLink), original);
    assert.deepEqual(readdirSync(directory).sort(), entries);
  }
});

test('two writers to the same path produce exactly one complete report', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'moonplacement-race-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const target = join(directory, '核对报告.html');
  const args = [bin, baseline, delivery, policy, '--html', target];
  const start = () => new Promise((resolve, reject) => {
    execFile(process.execPath, args, (error, stdout, stderr) => {
      if (error && error.code !== 64) {
        reject(new Error(stderr || error.message));
        return;
      }
      try {
        resolve({ exit: error ? 64 : 0, report: JSON.parse(stdout) });
      } catch (parseError) {
        reject(parseError);
      }
    });
  });
  const results = await Promise.all([start(), start()]);
  assert.deepEqual(results.map(item => item.exit).sort((a, b) => a - b), [0, 64]);
  const winner = results.find(item => item.exit === 0);
  const loser = results.find(item => item.exit === 64);
  assert.equal(winner.report.status, 'pass');
  assert.equal(loser.report.field, target);
  assert.match(loser.report.message, /目标已存在/);
  assert.match(readFileSync(target, 'utf8'), /<\/html>\s*$/);
  assert.deepEqual(readdirSync(directory), ['核对报告.html']);
});

test('cleans staged reports after a partial write or an unsupported file system', t => {
  const directory = mkdtempSync(join(tmpdir(), 'moonplacement-stage-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const target = join(directory, 'report.html');
  const preload = join(directory, 'failure.cjs');
  const args = [baseline, delivery, policy, '--html', target];
  const faultCases = [
    ['ENOSPC', `fs.writeFileSync = path => {
      originalWrite(path, 'partial report');
      throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
    };`],
    ['ENOTSUP', `fs.linkSync = () => {
      throw Object.assign(new Error('links unsupported'), { code: 'ENOTSUP' });
    };`],
  ];
  for (const [code, failure] of faultCases) {
    writeFileSync(preload, `const fs = require('node:fs');
      const originalWrite = fs.writeFileSync; ${failure}`);
    const report = run(args, 64, ['--require', preload]);
    assert.equal(report.status, 'input_error');
    assert.equal(report.field, target);
    assert.ok(report.message.includes(code), report.message);
    assert.deepEqual(readdirSync(directory), ['failure.cjs']);
  }
  const missingParent = join(directory, 'missing', 'report.html');
  const missing = run([baseline, delivery, policy, '--html', missingParent], 64);
  assert.equal(missing.field, missingParent);
  assert.match(missing.message, /ENOENT/);
  assert.deepEqual(readdirSync(directory), ['failure.cjs']);
  assert.equal(run(args, 0).status, 'pass');
  assert.match(readFileSync(target, 'utf8'), /<\/html>\s*$/);
});

test('invalid arguments and files return a structured input error', t => {
  const invalid = run([], 64);
  assert.equal(invalid.field, 'arguments');
  assert.equal(invalid.schema_version, 3);
  assert.equal(run([baseline, 'examples/missing.csv', policy], 64).field, 'examples/missing.csv');
  assert.equal(run([baseline, 'examples', policy], 64).field, 'examples');
  const inputs = [baseline, delivery, policy];
  for (const flags of [['--html'], ['--html', ''], ['--html', '--panel-cell', '1,1'],
    ['--html', 'first.html', '--html', 'second.html']]) {
    assert.equal(run([...inputs, ...flags], 64).field, 'html');
  }

  const directory = mkdtempSync(join(tmpdir(), 'moonplacement-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const invalidUtf8 = join(directory, '贴片坐标.csv');
  writeFileSync(invalidUtf8, Buffer.from([0xff, 0xfe]));
  assert.equal(run([baseline, invalidUtf8, policy], 64).field, invalidUtf8);
  const largePolicy = join(directory, 'large.json');
  writeFileSync(largePolicy, Buffer.alloc(65_537));
  assert.match(run([baseline, delivery, largePolicy], 64).message, /65536/);
});

test('receipts fingerprint original bytes and bind all completed audit statuses', t => {
  const directory = mkdtempSync(join(tmpdir(), 'moonplacement-receipt-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const originalBytes = Buffer.from('\uFEFF' + readFileSync(baseline, 'utf8').replace(/\r?\n/g, '\r\n'));
  const source = join(directory, '原始坐标.csv');
  writeFileSync(source, originalBytes);
  const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
  const manifest = readFileSync('moon.mod', 'utf8');
  const version = manifest.match(/^version\s*=\s*"([^"]+)"/m)[1];
  const buildSha256 = sha256(readFileSync(bin));
  const bottom = join(directory, 'bottom.gbr');
  const panel = join(gerberExamples, 'panel-cell-2x2.gbr');
  writeFileSync(bottom, readFileSync(panel, 'utf8').replace('Copper,L1,Top', 'Copper,L2,Bot'));
  for (const { status, exit, layers, selection } of [
    { status: 'pass', exit: 0, layers: [], selection: [] },
    { status: 'different', exit: 1, layers: [panel, bottom], selection: ['--panel-cell', '2,2'] },
    { status: 'indeterminate', exit: 2, layers: [join(gerberExamples, 'panel-sr.gbr')], selection: [] },
  ]) {
    const path = join(directory, status + '.json');
    const report = run([source, delivery, policy, ...layers, ...selection, '--receipt', path], exit);
    assert.equal(report.status, status);
    const receipt = JSON.parse(readFileSync(path, 'utf8'));
    assert.equal(receipt.schema, 'moonplacement.receipt.v1');
    assert.deepEqual(receipt.producer, { name: 'MoonPlacement', package_version: version,
      host: 'cli', build_sha256: buildSha256 });
    assert.deepEqual(receipt.report, report);
    assert.equal(JSON.stringify(receipt).includes('原始坐标.csv'), false);
    const roles = ['policy', 'baseline', 'delivery', 'top_gerber', 'bottom_gerber'];
    assert.deepEqual(receipt.inputs, [policy, source, delivery, ...layers].map((file, index) => {
      const bytes = readFileSync(file);
      return { role: roles[index], bytes: bytes.length, sha256: sha256(bytes) };
    }));
    if (status === 'different') {
      assert.deepEqual(receipt.report.panel_cells.map(({ side, row, column }) => [side, row, column]),
        [['top', 2, 2], ['bottom', 2, 2]]);
    }
  }
});

test('receipt output refuses existing paths and fails closed for an unstable input read', t => {
  const directory = mkdtempSync(join(tmpdir(), 'moonplacement-receipt-errors-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const target = join(directory, 'receipt.json');
  const args = [baseline, delivery, policy, '--receipt', target];
  for (const flags of [['--receipt'], ['--receipt', '--panel-cell'], ['--receipt', target, '--receipt', target]]) {
    assert.equal(run([baseline, delivery, policy, ...flags], 64).field, 'receipt');
  }
  assert.match(run([...args, '--html', target], 64).message, /不同的输出路径/);
  assert.equal(run([baseline, 'examples/missing.csv', policy, '--receipt', target], 64).status, 'input_error');
  assert.deepEqual(readdirSync(directory), []);

  const preload = join(directory, 'unstable.cjs');
  writeFileSync(preload, `const fs = require('node:fs');
    const original = fs.fstatSync;
    let reads = 0;
    fs.fstatSync = (fd, options) => {
      const stat = original(fd, options);
      if (options?.bigint && ++reads === 2) stat.mtimeNs += 1n;
      return stat;
    };`);
  const unstable = run(args, 64, ['--require', preload]);
  assert.equal(unstable.field, policy);
  assert.match(unstable.message, /文件在读取期间发生变化/);
  assert.deepEqual(readdirSync(directory), ['unstable.cjs']);

  assert.equal(run(args, 0).status, 'pass');
  const saved = readFileSync(target, 'utf8');
  const refused = run(args, 64);
  assert.equal(refused.field, target);
  assert.match(refused.message, /目标已存在/);
  assert.equal(readFileSync(target, 'utf8'), saved);
  assert.deepEqual(readdirSync(directory), ['receipt.json', 'unstable.cjs']);
});
