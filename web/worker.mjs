import { audit_files, audit_findings, export_audit, find_audit_reference, inspect_tables, receiptBuildSha256, validate_placement_policy } from './engine.mjs';

const PREVIEW_BYTES = 256 * 1024;

function audit({ baseline, delivery, policy, top, bottom, row, column }) {
  const files = Object.entries({ policy, baseline, delivery, top_gerber: top, bottom_gerber: bottom })
    .filter(([, file]) => file.name);
  const fingerprints = files.every(([, file]) => file.sha256)
    ? JSON.stringify(files.map(([role, { bytes, sha256 }]) => ({ role, bytes, sha256 })))
    : '';
  return JSON.parse(audit_files(
    baseline.text, baseline.name, delivery.text, delivery.name, policy.text,
    top.text, top.name, bottom.text, bottom.name, row, column,
    fingerprints, receiptBuildSha256,
  ));
}

function sendPreview(result) {
  if (result.html && new Blob([result.html]).size > PREVIEW_BYTES) {
    delete result.html;
    result.preview_notice = '预览超过大小上限。下载报告可查看完整明细。';
  }
  self.postMessage(result);
}

self.onmessage = ({ data }) => {
  try {
    if (data.action === 'audit') {
      sendPreview(audit(data.input));
    } else if (data.action === 'lookup') {
      sendPreview(JSON.parse(find_audit_reference(data.reference)));
    } else if (data.action === 'findings') {
      self.postMessage(JSON.parse(audit_findings(data.group, data.page)));
    } else if (data.action === 'inspect') {
      const { baseline, delivery } = data;
      self.postMessage(JSON.parse(inspect_tables(baseline.text, baseline.name, delivery.text, delivery.name)));
    } else if (data.action === 'validatePolicy') {
      const { baseline, delivery, policy } = data;
      self.postMessage(JSON.parse(validate_placement_policy(baseline.text, baseline.name, delivery.text, delivery.name, policy)));
    } else {
      const content = export_audit(data.format);
      if (!content) throw new Error('Missing audit export');
      const type = data.format === 'html' ? 'text/html;charset=utf-8' : 'application/json';
      self.postMessage({ file: new Blob([content], { type }) });
    }
  } catch {
    self.postMessage({ error: data.action === 'audit'
      ? '核对程序未能完成。请检查文件，或使用命令行工具复查。'
      : data.action === 'lookup' ? '位号查询失败，请重新核对。'
      : data.action === 'findings' ? '读取问题清单失败，请重新核对。'
      : data.action === 'inspect' ? '读取坐标表预览失败。'
      : data.action === 'validatePolicy' ? '生成的配置无法核对。'
      : '生成报告失败。请重新核对，或使用命令行工具导出。' });
  }
};
