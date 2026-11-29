///|
fn json_get(value : Json, key : String) -> Json? {
  match value {
    Object(fields) => fields.get(key)
    _ => None
  }
}

///|
fn json_string(value : Json, key : String) -> String {
  match json_get(value, key) {
    Some(String(text)) => text
    _ => ""
  }
}

///|
fn json_double(value : Json, key : String) -> Double {
  match json_get(value, key) {
    Some(Number(number, ..)) => number
    _ => 0.0
  }
}

///|
fn json_int(value : Json, key : String) -> Int32 {
  json_double(value, key).to_int()
}

///|
fn json_array(value : Json, key : String) -> Array[Json] {
  match json_get(value, key) {
    Some(Array(items)) => items
    _ => []
  }
}

///|
fn escape_html(text : String, preview~ : Bool = false) -> String {
  let text = if preview && text.length() > 80 {
    text.clamped_view(end=80).to_owned() + "…"
  } else {
    text
  }
  let builder = StringBuilder()
  for _, ch in text.iter2() {
    match ch {
      '<' => builder.write_string("&lt;")
      '>' => builder.write_string("&gt;")
      '&' => builder.write_string("&amp;")
      '"' => builder.write_string("&quot;")
      '\'' => builder.write_string("&#39;")
      _ => builder.write_char(ch)
    }
  }
  builder.to_string()
}

///|
fn clearance_description(evidence : Json, preview~ : Bool = false) -> String {
  let description = "焊盘可能受后绘制的清除对象影响"
  guard json_get(evidence, "clearance") is Some(clearance) &&
    json_get(clearance, "pad") is Some(pad) &&
    json_get(clearance, "object") is Some(object) else {
    return description
  }
  let kind = match json_string(object, "kind") {
    "flash" => "闪光"
    "line" => "线段"
    "arc" => "圆弧"
    "region" => "区域"
    _ => "图形"
  }
  let pin = json_string(pad, "pin")
  let label = if pin.is_empty() {
    "焊盘"
  } else {
    "引脚 " + escape_html(pin, preview~)
  }
  let location = "(\{json_double(pad, "x_mm")}, \{json_double(pad, "y_mm")}) mm"
  "\{description}。\{label} 中心 \{location}；清除\{kind} #\{json_int(object, "object_number")}（Gerber 命令 #\{json_int(object, "statement_number")}）。"
}

///|
fn pad_origin_description(
  evidence : Json,
  origin : Json,
  preview : Bool,
) -> String {
  let raw = @math.round(json_double(origin, "raw_distance_mm") * 1.0e6) / 1.0e6
  let source = escape_html(json_string(origin, "source"), preview~)
  match json_string(origin, "status") {
    "corrected" => {
      let corrected = @math.round(json_double(evidence, "distance_mm") * 1.0e6) /
        1.0e6
      "原点偏移已校正。原始距离 \{raw} mm，校正后 \{corrected} mm。依据：\{source}"
    }
    "pose_mismatch" =>
      "需复查：板面或基准角度与校正规则不符，原始距离 \{raw} mm。依据：\{source}"
    _ => "需复查：原始距离 \{raw} mm。原因：\{source}"
  }
}

///|
fn marker_color(
  reference : String,
  problems : Map[String, Bool],
  pads : Map[String, Bool],
) -> String {
  if pads.contains(reference) {
    "#e8890c"
  } else if problems.contains(reference) {
    "#d22b2b"
  } else {
    "#2f9e44"
  }
}

///|
fn difference_detail(item : Json, preview : Bool) -> String {
  match json_string(item, "kind") {
    "position" | "pad_offset" =>
      "<span>距离 \{json_double(item, "distance_mm")} mm</span>"
    "angle" => "<span>角度差 \{json_double(item, "delta_deg")}°</span>"
    "side" | "value" | "package" =>
      "<span>基准 \{escape_html(json_string(item, "baseline"), preview~)} / 送厂 \{escape_html(json_string(item, "delivery"), preview~)}</span>"
    _ => "—"
  }
}

///|
fn difference_row(item : Json, preview : Bool) -> String {
  let reference = escape_html(json_string(item, "ref"), preview~)
  let kind = escape_html(json_string(item, "kind"), preview~)
  "<tr><td>\{reference}</td><td>\{kind}</td><td>\{difference_detail(item, preview)}</td></tr>"
}

///|
const PREVIEW_DETAIL_LIMIT : Int32 = 32

///|
const PREVIEW_MARKER_LIMIT : Int32 = 160

///|
fn detail_limit(count : Int32, preview : Bool) -> Int32 {
  if preview {
    count.min(PREVIEW_DETAIL_LIMIT)
  } else {
    count
  }
}

///|
fn preview_count(shown : Int32, total : Int32) -> String {
  if shown == total {
    ""
  } else {
    "<p>仅显示前 \{shown} 项（共 \{total} 项）。</p>"
  }
}

///|
fn differences_table(items : Array[Json], preview : Bool) -> String {
  if items.length() == 0 {
    return "<p>无</p>"
  }
  let builder = StringBuilder()
  builder.write_string(
    "<table><tr><th>位号</th><th>类型</th><th>详情</th></tr>",
  )
  let shown = detail_limit(items.length(), preview)
  for index in 0..<shown {
    builder.write_string(difference_row(items[index], preview))
  }
  builder.write_string("</table>")
  builder.write_string(preview_count(shown, items.length()))
  builder.to_string()
}

///|
fn import_html(report : Json, preview : Bool) -> String {
  guard json_get(report, "placement_import") is Some(settings) else {
    return ""
  }
  let scope = match json_string(settings, "scope") {
    "expected" => "应贴位号"
    "excluded" => "排除清单"
    _ => "全部位号"
  }
  let html = StringBuilder()
  html.write_string("<h2>导入口径</h2><p>贴装范围：\{scope}</p><ul>")
  for (key, label) in [("baseline", "基准表"), ("delivery", "送厂表")] {
    guard json_get(settings, key) is Some(table) else { continue }
    let x = escape_html(json_string(table, "x_column"), preview~)
    let y = escape_html(json_string(table, "y_column"), preview~)
    let prefix = escape_html(json_string(table, "footprint_prefix"), preview~)
    let excluded = json_array(table, "excluded_refs")
    let shown = detail_limit(excluded.length(), preview)
    let omitted = excluded[:shown]
      .iter()
      .filter_map(item => {
        match item {
          String(reference) => Some(escape_html(reference, preview~))
          _ => None
        }
      })
      .collect()
    let prefix_label = if prefix.is_empty() { "无" } else { prefix }
    let omitted_label = if omitted.is_empty() {
      "无"
    } else {
      omitted.join("、")
    }
    let count = if shown < excluded.length() {
      "（共 \{excluded.length()} 个）"
    } else {
      ""
    }
    html.write_string(
      "<li>\{label}：坐标列 \{x} / \{y} · 库前缀规则 \{prefix_label} · 未核对位号 \{omitted_label}\{count}</li>",
    )
  }
  html.write_string("</ul>")
  html.to_string()
}

///|
fn report_board(
  report : Json,
  baseline : PlacementTable,
  differences : Array[Json],
  pad_differences : Array[Json],
  preview : Bool,
  focus : String?,
  clearance : Json?,
) -> String {
  let count = json_int(report, "baseline_count")
  let large_preview = preview && count > PREVIEW_MARKER_LIMIT
  if large_preview && clearance is None {
    return "<p>板图含 \{count} 个器件。下载 HTML 查看完整板图。</p>"
  }
  let excluded : Map[String, Bool] = Map([])
  if json_get(report, "placement_import") is Some(settings) &&
    json_get(settings, "baseline") is Some(table) {
    for item in json_array(table, "excluded_refs") {
      if item is String(reference) {
        excluded[reference] = true
      }
    }
  }
  let rows = if large_preview {
    let selected : Map[String, Placement] = Map([])
    if focus is Some(refdes) && baseline.rows.get(refdes) is Some(part) {
      selected[refdes] = part
    }
    selected
  } else if excluded.is_empty() {
    baseline.rows
  } else {
    scoped_rows(baseline.rows, Excluded(excluded)).0
  }
  let problems : Map[String, Bool] = Map([])
  for item in differences {
    let reference = json_string(item, "ref")
    if !preview || rows.contains(reference) {
      problems[reference] = true
    }
  }
  let pads : Map[String, Bool] = Map([])
  for item in pad_differences {
    let reference = json_string(item, "ref")
    if !preview || rows.contains(reference) {
      pads[reference] = true
    }
  }
  let (units, negate_bottom_x) = match
    json_get(report, "baseline_coordinates") {
    Some(coordinates) =>
      (
        Units::parse(json_string(coordinates, "unit")).unwrap_or(Millimetres),
        json_string(coordinates, "bottom_x") == "negated",
      )
    None => (Millimetres, false)
  }
  let mut min_x = 1.0e9
  let mut max_x = -1.0e9
  let mut min_y = 1.0e9
  let mut max_y = -1.0e9
  for part in rows.values() {
    let point = position(part, units, negate_bottom_x)
    min_x = min_x.min(point.x)
    max_x = max_x.max(point.x)
    min_y = min_y.min(point.y)
    max_y = max_y.max(point.y)
  }
  let witness = match clearance {
    Some({ "pad": pad, "object": { "bounds_mm": bounds, .. }, .. }) => {
      let pad_x = json_double(pad, "x_mm")
      let pad_y = json_double(pad, "y_mm")
      let x1 = json_double(bounds, "min_x")
      let y1 = json_double(bounds, "min_y")
      let x2 = json_double(bounds, "max_x")
      let y2 = json_double(bounds, "max_y")
      min_x = min_x.min(x1).min(pad_x)
      max_x = max_x.max(x2).max(pad_x)
      min_y = min_y.min(y1).min(pad_y)
      max_y = max_y.max(y2).max(pad_y)
      Some((pad_x, pad_y, x1, y1, x2, y2))
    }
    _ => None
  }
  if min_x > max_x {
    min_x = 0.0
    max_x = 10.0
    min_y = 0.0
    max_y = 10.0
  }
  let width = 640.0
  let height = 480.0
  let padding = 50.0
  let span_x = (max_x - min_x).max(1.0)
  let span_y = (max_y - min_y).max(1.0)
  let scale = ((width - 2.0 * padding) / span_x).min(
    (height - 2.0 * padding) / span_y,
  )
  let svg = StringBuilder()
  if large_preview {
    svg.write_string(
      "<p>已定位所选证据。下载 HTML 查看完整板图。</p>",
    )
  }
  svg.write_string(
    "<svg viewBox=\"0 0 640 480\" xmlns=\"http://www.w3.org/2000/svg\">",
  )
  svg.write_string(
    "<defs><marker id=\"arrow\" markerWidth=\"6\" markerHeight=\"6\" refX=\"5\" refY=\"3\" orient=\"auto\"><path d=\"M0,0 L6,3 L0,6 Z\" fill=\"#d22b2b\"/></marker></defs>",
  )
  svg.write_string(
    "<rect x=\"0\" y=\"0\" width=\"640\" height=\"480\" fill=\"#fafafa\" stroke=\"#dddddd\"/>",
  )
  if witness is Some((_, _, x1, y1, x2, y2)) {
    svg.write_string(
      "<rect x=\"\{padding + (x1 - min_x) * scale}\" y=\"\{height - padding - (y2 - min_y) * scale}\" width=\"\{(x2 - x1) * scale}\" height=\"\{(y2 - y1) * scale}\" fill=\"#e88a2226\" stroke=\"#9b5200\" stroke-dasharray=\"5 3\" data-clearance-bounds=\"true\"/>",
    )
  }
  for part in rows.values() {
    let point = position(part, units, negate_bottom_x)
    let cx = padding + (point.x - min_x) * scale
    let cy = height - padding - (point.y - min_y) * scale
    let color = marker_color(part.refdes, problems, pads)
    if focus == Some(part.refdes) {
      svg.write_string(
        "<circle cx=\"\{cx}\" cy=\"\{cy}\" r=\"11\" fill=\"none\" stroke=\"#007a76\" stroke-width=\"3\" data-focused=\"true\"/>",
      )
    }
    svg.write_string(
      "<circle cx=\"\{cx}\" cy=\"\{cy}\" r=\"5\" fill=\"\{color}\"/>",
    )
    svg.write_string(
      "<text x=\"\{cx + 8.0}\" y=\"\{cy + 4.0}\" font-size=\"10\" fill=\"#333333\">\{escape_html(part.refdes, preview~)}</text>",
    )
  }
  for index in 0..<detail_limit(differences.length(), preview) {
    let item = differences[index]
    if json_string(item, "kind") == "position" {
      let reference = json_string(item, "ref")
      match rows.get(reference) {
        Some(part) => {
          let dx = json_double(item, "delta_x_mm")
          let dy = json_double(item, "delta_y_mm")
          let point = position(part, units, negate_bottom_x)
          let x1 = padding + (point.x - min_x) * scale
          let y1 = height - padding - (point.y - min_y) * scale
          let x2 = x1 + dx * scale
          let y2 = y1 - dy * scale
          svg.write_string(
            "<line x1=\"\{x1}\" y1=\"\{y1}\" x2=\"\{x2}\" y2=\"\{y2}\" stroke=\"#d22b2b\" stroke-width=\"1.5\" marker-end=\"url(#arrow)\"/>",
          )
        }
        None => ()
      }
    }
  }
  if witness is Some((x, y, _, _, _, _)) {
    svg.write_string(
      "<circle cx=\"\{padding + (x - min_x) * scale}\" cy=\"\{height - padding - (y - min_y) * scale}\" r=\"7\" fill=\"#fff\" stroke=\"#9b5200\" stroke-width=\"3\" data-clearance-pad=\"true\"/>",
    )
  }
  svg.write_string("</svg>")
  if witness is Some(_) {
    svg.write_string(
      "<p>橙色圆圈标出焊盘中心，虚线框标出清除对象的包围范围。</p>",
    )
  }
  svg.write_string(
    "<p style=\"font-size:12px;color:#666\">绿：一致，红：器件差异，橙：铜层差异；红箭头表示位置偏差。</p>",
  )
  svg.to_string()
}

///|
/// Render a self-contained HTML report. Baseline positions are normalized using
/// the report's coordinate convention before plotting position offsets.
pub fn render_html(report : Json, baseline : PlacementTable) -> String {
  render_report(report, baseline, preview=false, focus=None, clearance=None)
}

///|
/// Render a bounded online preview with optional detail and board omissions.
pub fn render_html_preview(
  report : Json,
  baseline : PlacementTable,
  focus? : String,
  clearance? : Json,
) -> String {
  render_report(
    report,
    baseline,
    preview=true,
    focus=focus.map(designator),
    clearance~,
  )
}

///|
fn render_report(
  report : Json,
  baseline : PlacementTable,
  preview~ : Bool,
  focus~ : String?,
  clearance~ : Json?,
) -> String {
  let status = json_string(report, "status")
  let reason = json_string(report, "reason")
  let differences = json_array(report, "differences")
  let pad_differences = json_array(report, "pad_differences")
  let pad_evidence = json_array(report, "pad_evidence")
  let pad_layers = json_array(report, "pad_layers")
  let failed_layer = pad_layers
    .iter()
    .any(layer => json_string(layer, "status") == "failed")
  let pad_state = match json_string(report, "pad_status") {
    "complete" => "已取得全部位号证据"
    "incomplete" if failed_layer => "部分铜层未完成核验"
    "incomplete" => "部分器件的铜层证据需复查"
    "skipped" if reason == "invalid_gerber_layer" =>
      "Gerber 板面或用途不符，未核验"
    "skipped" if reason == "incomplete_gerber_layers" =>
      "铜层输入有误，未核验"
    "skipped" => "未能对齐，未核验"
    _ => "未提供铜层"
  }
  let reason_text = if reason.is_empty() {
    ""
  } else {
    "（" + escape_html(reason) + "）"
  }
  let html = StringBuilder()
  html.write_string(
    "<!DOCTYPE html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\"><title>MoonPlacement 报告</title>",
  )
  html.write_string(
    "<style>body{font-family:system-ui,-apple-system,sans-serif;margin:24px;color:#222}table{border-collapse:collapse;margin:12px 0}td,th{border:1px solid #dddddd;padding:4px 8px;font-size:13px;text-align:left}pre{background:#f5f5f5;padding:12px;overflow:auto;font-size:12px}</style>",
  )
  html.write_string("</head><body>")
  html.write_string("<h1>MoonPlacement 核对报告</h1>")
  html.write_string(
    "<p>状态：<b>\{escape_html(status)}</b>\{reason_text}</p>",
  )
  html.write_string(
    "<p>基准器件 \{json_int(report, "baseline_count")} 个 · 送厂器件 \{json_int(report, "delivery_count")} 个</p>",
  )
  if preview {
    html.write_string(
      "<p>在线预览。下载报告可查看完整明细和原始 JSON。</p>",
    )
  }
  let board = report_board(
    report, baseline, differences, pad_differences, preview, focus, clearance,
  )
  if clearance is Some(_) {
    html.write_string(board)
  }
  html.write_string(import_html(report, preview))
  let compatibility = json_array(report, "pad_warnings").filter(item => {
    json_string(item, "message").has_prefix("光圈宏 ")
  })
  for index in 0..<detail_limit(compatibility.length(), preview) {
    let warning = compatibility[index]
    let side = if json_string(warning, "side") == "top" {
      "顶面"
    } else {
      "底面"
    }
    let message = escape_html(json_string(warning, "message"), preview~)
    html.write_string("<p>\{side} · \{message}</p>")
  }
  if clearance is None {
    html.write_string(board)
  }
  html.write_string("<h2>器件差异</h2>")
  html.write_string(differences_table(differences, preview))
  html.write_string("<h2>铜层核对</h2>")
  if !pad_layers.is_empty() {
    html.write_string("<ul>")
    for layer in pad_layers {
      let side = if json_string(layer, "side") == "top" {
        "顶铜"
      } else {
        "底铜"
      }
      let text = match json_string(layer, "status") {
        "failed" =>
          "核验失败 · " +
          escape_html(json_string(layer, "message"), preview~)
        "skipped" => "无法完成配准，未核验"
        "complete" => "已核验全部位号"
        _ => "部分位号缺少证据"
      }
      let count = if json_string(layer, "status") == "complete" ||
        json_string(layer, "status") == "incomplete" {
        "（\{json_int(layer, "checked")} / \{json_int(layer, "targets")}）"
      } else {
        ""
      }
      html.write_string("<li>\{side}\{text}\{count}</li>")
    }
    html.write_string("</ul>")
  }
  for cell in json_array(report, "panel_cells") {
    let side = if json_string(cell, "side") == "top" {
      "顶面"
    } else {
      "底面"
    }
    html.write_string(
      "<p>\{side}拼板单元：第 \{json_int(cell, "row")} 行，第 \{json_int(cell, "column")} 列。</p>",
    )
  }
  html.write_string(
    "<p>\{pad_state}：按位号核验 \{json_int(report, "pad_checked")} / \{pad_evidence.length()}。</p>",
  )
  html.write_string(differences_table(pad_differences, preview))
  let mut listed_evidence = 0
  let mut review_count = 0
  for item in pad_evidence {
    if json_get(item, "evidence") is Some(evidence) {
      let status = json_string(evidence, "status")
      let origin = json_get(evidence, "origin")
      if origin is None && status != "unverified" && status != "copper_only" {
        continue
      }
      review_count += 1
      if preview && listed_evidence == PREVIEW_DETAIL_LIMIT {
        continue
      }
      let description = match (origin, status) {
        (Some(origin), _) => pad_origin_description(evidence, origin, preview)
        (_, "copper_only") => "附近有铜，位号归属未知"
        (_, "unverified") =>
          match json_string(evidence, "reason") {
            "repeated_reference" =>
              "拼板中位号重复，请按单元拆分后核验"
            "possible_clearance" => clearance_description(evidence, preview~)
            _ => "缺少可用的焊盘证据"
          }
        _ => continue
      }
      if listed_evidence == 0 {
        html.write_string("<ul>")
      }
      listed_evidence += 1
      let reference = escape_html(json_string(item, "ref"), preview~)
      let side = if json_string(item, "side") == "top" {
        "顶面"
      } else {
        "底面"
      }
      html.write_string("<li>\{reference}（\{side}）：\{description}</li>")
    }
  }
  if listed_evidence > 0 {
    html.write_string("</ul>")
    html.write_string(preview_count(listed_evidence, review_count))
  }
  if !preview {
    html.write_string("<h2>原始 JSON</h2>")
    html.write_string("<pre>\{escape_html(report.stringify(indent=2))}</pre>")
  }
  html.write_string("</body></html>")
  html.to_string()
}
