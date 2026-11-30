const byId = id => document.getElementById(id);
const form = byId('audit-form');
const run = byId('run');
const demo = byId('demo');
const state = byId('result-state');
const detail = byId('result-detail');
const scope = byId('result-scope');
const metrics = byId('metrics');
const downloads = byId('downloads');
const frame = byId('report-frame');
const exportNotice = byId('export-notice');
const previewNotice = byId('preview-notice');
const referenceForm = byId('reference-form');
const referenceInput = byId('reference-input');
const referenceResult = byId('reference-result');
const findingList = byId('finding-list');
const findingGroup = byId('finding-group');
const findingItems = byId('finding-items');
const findingCount = byId('finding-count');
const policyBuilder = byId('policy-builder');
const inspectionMessage = byId('inspection-message');
const cell = byId('use-cell');
const row = byId('row');
const column = byId('column');
const empty = { name: '', text: '' };
const textDecoder = new TextDecoder('utf-8', { fatal: true });
const exportNames = {
  json: 'moonplacement-report.json',
  html: 'moonplacement-report.html',
  receipt: 'moonplacement-receipt.json',
};
let auditWorker;
let findingPage;
let generatedPolicy;
const resultLabels = {
  pass: '核对通过',
  different: '发现差异',
  indeterminate: '无法确认',
  input_error: '输入有误',
};
const reasons = {
  invalid_anchors: '请检查基准位号是否在两张表中，且位于同一板面。',
  degenerate_baseline_anchors: '请在设计表中选用分布更开的基准器件。',
  no_matching_frame: '没有候选配准满足基准容差。',
  ambiguous_frame: '多个配准候选满足容差。请检查基准件和方向约定。',
  insufficient_pad_evidence: '有器件的铜层证据需复查，详情见报告。',
  no_independent_components: '表中的器件都参加了配准，缺少独立核对点。',
};

cell.addEventListener('change', () => {
  byId('cell-fields').hidden = !cell.checked;
  row.disabled = column.disabled = !cell.checked;
});

async function decodeFile(name, buffer) {
  let text;
  try { text = textDecoder.decode(buffer); }
  catch { throw new Error(`${name} 不是有效的 UTF-8 文件。`); }
  let sha256;
  try {
    const hash = await globalThis.crypto.subtle.digest('SHA-256', buffer);
    sha256 = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
  } catch {
    // Older/insecure contexts can still run a report without a receipt.
  }
  return { name, text, bytes: buffer.byteLength, sha256 };
}

async function localFile(id, maxBytes) {
  const file = byId(id).files[0] ?? (id === 'policy' ? generatedPolicy : undefined);
  if (!file) return empty;
  if (file.size > maxBytes) throw new Error(`${file.name} 超过 ${maxBytes.toLocaleString('zh-CN')} 字节。`);
  return decodeFile(file.name, await file.arrayBuffer());
}

async function getAsset(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error('工作台资源加载失败，请刷新后重试。');
  return response;
}

async function sample(name) {
  return decodeFile(name, await (await getAsset('./samples/' + name)).arrayBuffer());
}

async function files(useDemo) {
  if (useDemo) {
    const [baseline, delivery, policy, top] = await Promise.all([
      sample('baseline.csv'), sample('delivery-ok.csv'), sample('policy.json'), sample('panel-cell-2x2.gbr'),
    ]);
    return { baseline, delivery, policy, top, bottom: empty, row: 2, column: 2 };
  }
  const schema = await (await getAsset('./contract.json')).json();
  const limits = schema['x-moonplacement-input-bytes'];
  const [baseline, delivery, policy, top, bottom] = await Promise.all([
    localFile('baseline', limits.placement), localFile('delivery', limits.placement),
    localFile('policy', limits.policy), localFile('top', limits.gerber), localFile('bottom', limits.gerber),
  ]);
  if (!policy.name) throw new Error('请上传配置 JSON，或预览两张坐标表后生成配置。');
  return { baseline, delivery, policy, top, bottom,
    row: cell.checked ? row.valueAsNumber : 0, column: cell.checked ? column.valueAsNumber : 0 };
}

function askWorker(message, timeoutMessage, worker = auditWorker) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(timeoutMessage));
    }, 30_000);
    worker.onmessage = ({ data }) => {
      cleanup();
      if (data.error) reject(new Error(data.error));
      else resolve(data);
    };
    worker.onerror = worker.onmessageerror = () => {
      cleanup();
      reject(new Error('后台核对程序无法运行，请刷新后重试。'));
    };
    try { worker.postMessage(message); }
    catch (error) {
      cleanup();
      reject(error);
    }
  });
}

function setState(kind, message, notes = '') {
  state.dataset.kind = kind;
  state.textContent = message;
  detail.textContent = notes;
  detail.hidden = !notes;
}

function closeAudit() {
  auditWorker?.terminate();
  auditWorker = undefined;
}

function setBusy(busy) {
  run.disabled = demo.disabled = byId('reference-submit').disabled = busy;
  byId('inspect-inputs').disabled = byId('save-policy').disabled = busy;
  policyBuilder.disabled = busy;
  byId('baseline').disabled = byId('delivery').disabled = busy;
  findingGroup.disabled = busy;
  byId('finding-prev').disabled = busy || !findingPage?.page;
  byId('finding-next').disabled = busy || !findingPage?.more;
  for (const button of findingItems.querySelectorAll('button')) button.disabled = busy;
  for (const button of downloads.querySelectorAll('button')) button.disabled = busy;
}

function resetResult() {
  closeAudit();
  findingList.hidden = true;
  findingPage = undefined;
  scope.hidden = true;
  frame.hidden = metrics.hidden = downloads.hidden = previewNotice.hidden = exportNotice.hidden = true;
  referenceForm.hidden = referenceResult.hidden = true;
  referenceForm.reset();
  referenceResult.replaceChildren();
  frame.removeAttribute('srcdoc');
}

function showPreview(html, notice) {
  frame.hidden = !html;
  if (html) frame.srcdoc = html;
  else frame.removeAttribute('srcdoc');
  previewNotice.textContent = notice ?? '';
  previewNotice.hidden = !notice;
}

function show({ report, summary, html, preview_notice }) {
  if (report) {
    closeAudit();
    setState(report.status, resultLabels.input_error, `${report.field} · ${report.message}`);
    return;
  }
  const worst = summary.worst_pad;
  const failedLayers = summary.failed_layers.map(side => side === 'top' ? '顶铜核验失败' : '底铜核验失败');
  const finding = worst ? `${worst.ref} 铜层偏差 ${worst.distance_mm.toFixed(2)} mm`
    : (failedLayers.length ? '' : reasons[summary.reason]);
  setState(summary.status, resultLabels[summary.status],
    [finding, ...failedLayers].filter(Boolean).join(' · '));
  const layers = summary.pad_sides.map(side => side === 'top' ? '顶铜' : '底铜');
  const parts = ['坐标表', ...layers];
  const copperStatus = {
    incomplete: '。铜层核验部分完成',
    skipped: '。铜层等待配准或复查',
  }[summary.pad_status] ?? '';
  scope.textContent = `本次核对范围：${parts.join('、')}${copperStatus}。`;
  scope.hidden = false;
  byId('table-count').textContent = String(summary.table_count);
  byId('pad-count').textContent = String(summary.pad_count);
  byId('checked-count').textContent = String(summary.pad_checked);
  metrics.hidden = downloads.hidden = referenceForm.hidden = false;
  showPreview(html, preview_notice);
  byId('download-receipt').hidden = !summary.receipt_available;
  const groups = [
    ['confirmed', '已确认差异', summary.table_count + summary.pad_count],
    ['review', '需人工复查', summary.review_count],
    ['layers', '铜层读取失败', summary.failed_layers.length],
  ];
  findingGroup.replaceChildren(...groups.map(([key, name, count]) => new Option(`${name}（${count}）`, key)));
  const firstGroup = groups.find(([, , count]) => count > 0);
  if (firstGroup) {
    findingGroup.value = firstGroup[0];
    findingList.hidden = false;
  }
}

const sides = { top: '顶面', bottom: '底面' };
const findings = {
  missing: '送厂表漏件', missing_baseline: '基准表缺件', missing_both: '两表均缺件',
  extra: '送厂表多件', value: '器件值差异', package: '封装差异', side: '板面差异', swapped: '位号调换',
  position: '位置偏差', angle: '角度偏差', pad_offset: '铜层偏差',
};
const copperReasons = {
  possible_clearance: '存在可能影响焊盘的清除图形',
  repeated_reference: '多个拼板或块实例使用相同位号',
  pad_origin_review: '封装原点需复查',
};
const formatMeasure = value => value.toLocaleString('zh-CN', { maximumFractionDigits: 6 });

function findingDescription(item) {
  if (item.kind === 'position') return `位置偏差 ${formatMeasure(item.distance_mm)} mm`;
  if (item.kind === 'angle') return `角度偏差 ${formatMeasure(item.delta_deg)}°`;
  if (item.kind === 'swapped') return `位号调换 · ${item.with}`;
  const title = findings[item.kind] ?? item.kind;
  if (item.kind === 'side') return `${title} · ${sides[item.baseline]} → ${sides[item.delivery]}`;
  if (item.kind === 'value' || item.kind === 'package') return `${title} · ${item.baseline} → ${item.delivery}`;
  return title;
}

function copperDescription(copper) {
  switch (copper.status) {
    case 'by_reference':
      return `铜层偏差 ${formatMeasure(copper.distance_mm)} mm${copper.within_tolerance ? '，在容差内' : '，超过容差'}`;
    case 'copper_only': return '附近有铜，位号归属未知';
    case 'unverified': {
      const reason = copper.origin_status === 'pose_mismatch' ? '板面或基准角度与原点校正规则不符'
        : (copperReasons[copper.reason] ?? '缺少可用的焊盘证据');
      return copper.source ? `${reason} · ${copper.source}` : reason;
    }
    default: return '此位号没有铜层核验记录';
  }
}

function showReference(reference) {
  referenceResult.replaceChildren();
  if (!reference.found) {
    referenceResult.textContent = `${reference.ref} 不在此次核对范围内。`;
    return;
  }
  const heading = document.createElement('h3');
  heading.textContent = reference.ref;
  const location = document.createElement('p');
  const cells = reference.panels.map(cell => `${sides[cell.side]}第 ${cell.row} 行第 ${cell.column} 列`);
  location.textContent = [`基准 ${sides[reference.baseline_side] ?? '缺件'}`,
    `送厂 ${sides[reference.delivery_side] ?? '缺件'}`, ...cells].join(' · ');
  const list = document.createElement('ul');
  const entries = reference.differences.length ? reference.differences.map(findingDescription) : ['坐标表无差异记录'];
  entries.push(copperDescription(reference.copper));
  for (const entry of entries) {
    const item = document.createElement('li');
    item.textContent = entry;
    list.append(item);
  }
  referenceResult.append(heading, location, list);
  const evidence = reference.copper.clearance;
  if (evidence) {
    const clue = document.createElement('p');
    const { pad, object } = evidence;
    const shape = { arc: '圆弧', draw: '描线', region: '区域', flash: '闪光' }[object.kind] ?? object.kind;
    const point = `(${formatMeasure(pad.x_mm)}, ${formatMeasure(pad.y_mm)}) mm`;
    clue.textContent = `引脚 ${pad.pin ?? '未标注'} · 焊盘中心 ${point} · Gerber 语句 #${pad.statement_number}。清除${shape}对象 #${object.object_number} · Gerber 语句 #${object.statement_number}。`;
    const locate = document.createElement('button');
    locate.type = 'button';
    locate.textContent = '在板图上查看证据';
    locate.addEventListener('click', () => {
      frame.scrollIntoView({ block: 'center' });
      frame.focus({ preventScroll: true });
    });
    referenceResult.append(clue, locate);
  }
}

async function findReference(reference) {
  if (!auditWorker || run.disabled || !reference) return;
  setBusy(true);
  referenceResult.hidden = false;
  referenceResult.textContent = '正在查找…';
  try {
    const result = await askWorker({ action: 'lookup', reference }, '位号查询超时，请重新核对。');
    showReference(result.reference);
    showPreview(result.html, result.preview_notice);
    if (frame.hidden) referenceResult.querySelector('button')?.remove();
  } catch (error) {
    closeAudit();
    referenceForm.hidden = downloads.hidden = true;
    findingList.hidden = true;
    referenceResult.textContent = error.message;
  } finally {
    setBusy(false);
  }
}

async function showFindings(page) {
  const group = findingGroup.value;
  findingPage = await askWorker({ action: 'findings', group, page }, '问题清单读取超时，请重新核对。');
  findingItems.replaceChildren();
  const { first, total, items } = findingPage;
  findingCount.textContent = total ? `第 ${first + 1}–${first + items.length} 条，共 ${total} 条` : '共 0 条';
  for (const entry of items) {
    const item = document.createElement('li');
    const reason = entry.evidence === 'copper_only' ? '附近有铜，位号归属未知'
      : (copperReasons[entry.evidence] ?? '缺少可用的焊盘证据');
    const detail = group === 'layers' ? `${sides[entry.side]} · ${entry.message}`
      : [entry.ref, sides[entry.side], group === 'review' ? reason : (findings[entry.kind] ?? entry.kind)]
        .filter(Boolean).join(' · ');
    if (entry.locatable) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = detail;
      button.addEventListener('click', () => {
        referenceInput.value = entry.ref;
        void findReference(entry.ref);
      });
      item.append(button);
    } else item.textContent = detail;
    findingItems.append(item);
  }
}

async function changeFindings(page) {
  if (!auditWorker || run.disabled) return;
  setBusy(true);
  try { await showFindings(page); }
  catch (error) {
    closeAudit();
    referenceForm.hidden = downloads.hidden = true;
    findingItems.replaceChildren();
    findingCount.textContent = error.message;
  } finally { setBusy(false); }
}

async function exportReport(format) {
  if (!auditWorker || run.disabled) return;
  setBusy(true);
  exportNotice.textContent = '正在生成下载文件…';
  exportNotice.hidden = false;
  try {
    const { file } = await askWorker({ action: 'export', format }, '生成报告超过 30 秒。请重新核对，或使用命令行工具导出。');
    downloadFile(file, exportNames[format]);
    exportNotice.hidden = true;
  } catch (error) {
    closeAudit();
    referenceForm.hidden = downloads.hidden = true;
    findingList.hidden = true;
    exportNotice.textContent = error.message;
  } finally {
    setBusy(false);
  }
}

async function check(useDemo) {
  if (run.disabled) return;
  setBusy(true);
  resetResult();
  setState('idle', '正在核对…');
  try {
    if (typeof Worker !== 'function') {
      throw new Error('此浏览器无法在后台运行核对。请使用当前版本的浏览器或命令行。');
    }
    const input = await files(useDemo);
    auditWorker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
    show(await askWorker({ action: 'audit', input }, '核对超过 30 秒。可尝试只核对一个拼板单元，或使用命令行。'));
    if (!findingList.hidden) await showFindings(0);
  } catch (error) {
    resetResult();
    setState('input_error', '无法完成核对', error.message);
  } finally {
    setBusy(false);
  }
}

function showInspectionMessage(message) {
  inspectionMessage.textContent = message;
  inspectionMessage.hidden = !message;
}

function conventionField(container, label, id, options) {
  const field = document.createElement('label');
  field.className = 'file-field';
  field.textContent = label;
  const input = document.createElement('select');
  input.id = id;
  input.replaceChildren(...options.map(([value, text]) => new Option(text, value)));
  field.append(input);
  container.append(field);
  return input;
}

function showInspection(inspection) {
  const root = byId('table-conventions');
  root.replaceChildren();
  for (const [role, title] of [['baseline', '设计表'], ['delivery', '送厂表']]) {
    const table = inspection[role];
    const section = document.createElement('div');
    const heading = document.createElement('h3');
    heading.textContent = `${title} · 顶面 ${table.top}，底面 ${table.bottom}`;
    const columns = document.createElement('p');
    columns.textContent = `${table.heading_count} 列 · ${table.headings.join('、')}${table.headings.length < table.heading_count ? '…' : ''}`;
    section.append(heading, columns);
    const choices = table.columns.map(({ id, x, y }) =>
      [id, `${x} / ${y}${id === 'mid' ? '（中心）' : id === 'ref' ? '（原点）' : ''}`]);
    if (choices.length > 1) choices.unshift(['', '请选择坐标口径']);
    conventionField(section, '坐标列', `${role}-coordinates`, choices);
    conventionField(section, '长度单位', `${role}-unit`, [['', '请选择单位'], ['mm', '毫米'], ['in', '英寸'], ['mil', '密耳']]);
    const directions = [['direct', '保持底面 X'], ['negated', '底面 X 取反']];
    if (role === 'delivery') directions.unshift(['auto', '用基准位号判断']);
    conventionField(section, '底面 X 方向', `${role}-bottom-x`, directions);
    const prefix = document.createElement('label');
    prefix.className = 'file-field';
    prefix.textContent = '去掉封装库前缀（选填）';
    const input = document.createElement('input');
    input.id = `${role}-footprint-prefix`;
    input.placeholder = '例如 antmicro-footprints:';
    prefix.append(input);
    section.append(prefix);
    root.append(section);
  }
  const samples = inspection.examples.length ? `。同面位号举例 ${inspection.examples.join('、')}` : '';
  byId('inspection-summary').textContent =
    `共有 ${inspection.shared} 个共同位号，其中 ${inspection.same_side} 个板面一致${samples}。`;
  byId('policy-anchors').value = '';
  byId('policy-outline-compat').checked = false;
  policyBuilder.hidden = false;
}

async function inspectInputs() {
  if (run.disabled) return;
  if (!byId('baseline').files.length || !byId('delivery').files.length) {
    showInspectionMessage('请先选择设计表和送厂表。');
    return;
  }
  setBusy(true);
  policyBuilder.hidden = true;
  showInspectionMessage('正在读取坐标表…');
  let worker;
  try {
    const contract = await (await getAsset('./contract.json')).json();
    const limit = contract['x-moonplacement-input-bytes'].placement;
    const [baseline, delivery] = await Promise.all([localFile('baseline', limit), localFile('delivery', limit)]);
    worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
    const result = await askWorker({ action: 'inspect', baseline, delivery }, '读取两张坐标表超时。', worker);
    if (result.report) throw new Error(`${result.report.field} · ${result.report.message}`);
    showInspection(result.inspection);
    showInspectionMessage('');
  } catch (error) { showInspectionMessage(error.message); }
  finally {
    worker?.terminate();
    setBusy(false);
  }
}

async function savePolicy() {
  if (run.disabled || policyBuilder.hidden) return;
  const policy = { placement_import: {} };
  for (const role of ['baseline', 'delivery']) {
    const unit = byId(`${role}-unit`).value;
    const coordinates = byId(`${role}-coordinates`).value;
    const roleName = role === 'baseline' ? '设计表' : '送厂表';
    if (!unit || !coordinates) {
      showInspectionMessage(`请确认${roleName}的单位和坐标口径。`);
      return;
    }
    policy[role] = { unit, bottom_x: byId(`${role}-bottom-x`).value, angle_sign: 1,
      top_angle_offset_deg: 0, bottom_angle_offset_deg: 0 };
    const prefix = byId(`${role}-footprint-prefix`).value.trim();
    if (prefix && (prefix.length < 2 || !prefix.endsWith(':'))) {
      showInspectionMessage(`请填写以冒号结尾的${roleName}封装库前缀。`);
      return;
    }
    policy.placement_import[role] = { coordinates, ...(prefix && { footprint_prefix: prefix }) };
  }
  const anchors = byId('policy-anchors').value.toUpperCase().split(/[\s,，]+/).filter(Boolean);
  if (anchors.length < 3 || anchors.length > 64 || new Set(anchors).size !== anchors.length) {
    showInspectionMessage('请填写 3–64 个互不重复的基准位号。');
    return;
  }
  Object.assign(policy, { anchors, rotation: 'auto', position_tolerance_mm: 0.05,
    angle_tolerance_deg: 1, anchor_tolerance_mm: 0.02, pad_tolerance_mm: 0.1 });
  if (byId('policy-outline-compat').checked) policy.allow_repeated_outline_closure = true;
  const file = new File([JSON.stringify(policy, null, 2) + '\n'], 'moonplacement-policy.json', { type: 'application/json' });
  setBusy(true);
  let worker;
  try {
    const contract = await (await getAsset('./contract.json')).json();
    const limits = contract['x-moonplacement-input-bytes'];
    if (file.size > limits.policy) throw new Error('生成的配置超过大小上限。');
    const [baseline, delivery] = await Promise.all([localFile('baseline', limits.placement), localFile('delivery', limits.placement)]);
    worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
    const result = await askWorker({ action: 'validatePolicy', baseline, delivery, policy: await file.text() }, '核对生成的配置超时。', worker);
    if (result.report) throw new Error(`${result.report.field} · ${result.report.message}`);
    generatedPolicy = file;
    byId('policy').value = '';
    downloadFile(file, file.name);
    showInspectionMessage('已应用并下载配置。可以开始核对。');
  } catch (error) { showInspectionMessage(error.message); }
  finally {
    worker?.terminate();
    setBusy(false);
  }
}

function downloadFile(file, filename) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

form.addEventListener('submit', event => {
  event.preventDefault();
  void check(false);
});
demo.addEventListener('click', () => void check(true));
byId('inspect-inputs').addEventListener('click', () => void inspectInputs());
byId('save-policy').addEventListener('click', () => void savePolicy());
policyBuilder.addEventListener('input', () => {
  if (!generatedPolicy) return;
  generatedPolicy = undefined;
  showInspectionMessage('配置有改动，请重新应用。');
});
for (const id of ['baseline', 'delivery']) {
  byId(id).addEventListener('change', () => {
    generatedPolicy = undefined;
    policyBuilder.hidden = true;
    showInspectionMessage('');
  });
}
byId('policy').addEventListener('change', () => {
  generatedPolicy = undefined;
  showInspectionMessage('');
});
referenceForm.addEventListener('submit', event => {
  event.preventDefault();
  void findReference(referenceInput.value.trim());
});
findingGroup.addEventListener('change', () => void changeFindings(0));
byId('finding-prev').addEventListener('click', () => void changeFindings(findingPage.page - 1));
byId('finding-next').addEventListener('click', () => void changeFindings(findingPage.page + 1));
for (const format of Object.keys(exportNames)) {
  byId(`download-${format}`).addEventListener('click', () => void exportReport(format));
}
