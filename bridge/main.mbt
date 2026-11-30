///|
fn read_layer(
  text : String,
  source : String,
  row : Int32,
  column : Int32,
  allow_repeated_outline_closure : Bool,
) -> @mp.GerberDocument? raise @mp.InputError {
  if source.is_empty() {
    return None
  }
  let document = try {
    if row == 0 {
      @mp.parse_gerber(text, source~, allow_repeated_outline_closure~)
    } else {
      @mp.parse_gerber_cell(
        text,
        source~,
        row~,
        column~,
        allow_repeated_outline_closure~,
      )
    }
  } catch {
    @mp.InvalidGerber(field, message) => raise @mp.InvalidInput(field, message)
  }
  Some(document)
}

///|
fn decode_fingerprints(text : String) -> Array[@mp.ReceiptInput] {
  let decoded = @json.parse(text) catch { _ => Json(null) }
  guard decoded is Array(entries) else { return [] }
  let inputs : Array[@mp.ReceiptInput] = []
  for entry in entries {
    guard entry
      is {
        "role": String(role),
        "bytes": Number(size, ..),
        "sha256": String(sha256),
        ..
      } else {
      return []
    }
    inputs.push({ role, byte_count: size.to_int(), sha256, })
  }
  inputs
}

///|
priv struct BrowserAudit {
  result : @mp.AuditResult
  baseline : @mp.PlacementTable
  delivery : @mp.PlacementTable
  policy : @mp.Policy
  review : Array[Json]
  receipt_inputs : Array[@mp.ReceiptInput]?
  build_sha256 : String
}

///|
let current_audit : Ref[BrowserAudit?] = Ref(None)

///|
#export_name("inspect_tables")
pub fn inspect_tables(
  baseline : String,
  baseline_source : String,
  delivery : String,
  delivery_source : String,
) -> String {
  let response : Json = {
    "inspection": @mp.inspect_placement_pair(
      baseline,
      delivery,
      baseline_source~,
      delivery_source~,
    ),
  } catch {
    @mp.InvalidInput(field, message) =>
      { "report": @mp.input_error_report(field, message) }
  }
  response.stringify()
}

///|
#export_name("validate_placement_policy")
pub fn validate_placement_policy(
  baseline : String,
  baseline_source : String,
  delivery : String,
  delivery_source : String,
  policy : String,
) -> String {
  let response : Json = try {
    @mp.validate_placement_setup(
      baseline,
      delivery,
      policy,
      baseline_source~,
      delivery_source~,
    )
    { "valid": Json(true) }
  } catch {
    @mp.InvalidInput(field, message) =>
      { "report": @mp.input_error_report(field, message) }
  }
  response.stringify()
}

///|
fn preview_items(report : Json, key : String) -> Array[Json] {
  if report is Object(fields) && fields.get(key) is Some(Array(items)) {
    items
  } else {
    []
  }
}

///|
fn preview_label(value : String) -> String {
  if value.length() > 160 {
    value.clamped_view(end=160).to_owned() + "…"
  } else {
    value
  }
}

///|
fn finding_row(item : Json, use_ref : Bool) -> Json {
  guard item is Object(fields) else { return Json(null) }
  let result : Map[String, Json] = Map([])
  for name in ["kind", "side", "message"] {
    if fields.get(name) is Some(String(value)) {
      result[name] = Json(preview_label(value))
    }
  }
  if fields.get("evidence") is Some(Object(evidence)) {
    result["evidence"] = evidence.get("reason").unwrap_or(evidence["status"])
  }
  if use_ref && fields.get("ref") is Some(String(refdes)) {
    result["ref"] = Json(preview_label(refdes))
    result["locatable"] = Json(refdes.length() <= 160)
  }
  Json::object(result)
}

///|
#export_name("audit_findings")
pub fn audit_findings(group : String, page : Int32) -> String {
  guard current_audit.val is Some(audit) else { return "" }
  let report = audit.result.report
  let (first, second) = match group {
    "confirmed" =>
      (
        preview_items(report, "differences"),
        preview_items(report, "pad_differences"),
      )
    "review" => (audit.review, [])
    "layers" =>
      (
        preview_items(report, "pad_layers").filter(layer => {
          layer is { "status": String("failed"), .. }
        }),
        [],
      )
    _ => ([], [])
  }
  let size = 12
  let count = first.length() + second.length()
  let last = (count - 1).max(0) / size
  let page = page.max(0).min(last)
  let offset = page * size
  let rows = []
  for i in offset..<(offset + size).min(count) {
    let item = if i < first.length() {
      first[i]
    } else {
      second[i - first.length()]
    }
    rows.push(finding_row(item, group != "layers"))
  }
  let response : Json = {
    "total": Json(count),
    "page": Json(page),
    "first": Json(offset),
    "more": Json(page < last),
    "items": Json(rows),
  }
  response.stringify()
}

///|
fn preview_summary(
  report : Json,
  review_count : Int32,
  receipt_available : Bool,
) -> Json {
  guard report is Object(fields) else {
    abort("audit report must be an object")
  }
  let differences = fields["differences"]
  let pads = fields["pad_differences"]
  guard differences is Array(table_items) && pads is Array(pad_items) else {
    abort("audit findings must be arrays")
  }
  let mut worst : Json = Json(null)
  let mut largest = -1.0
  for item in pad_items {
    if item
      is {
        "kind": String("pad_offset"),
        "ref": String(refdes),
        "distance_mm": Number(distance, ..),
        ..
      } &&
      distance > largest {
      largest = distance
      let label = if refdes.length() > 80 {
        refdes.clamped_view(end=80).to_owned() + "…"
      } else {
        refdes
      }
      worst = { "ref": Json(label), "distance_mm": Json(distance) }
    }
  }
  let failed : Array[Json] = []
  if fields.get("pad_layers") is Some(Array(layers)) {
    for layer in layers {
      if layer is { "status": String("failed"), "side": String(side), .. } {
        failed.push(Json(side))
      }
    }
  }
  {
    "status": fields["status"],
    "reason": fields["reason"],
    "table_count": Json(table_items.length()),
    "pad_count": Json(pad_items.length()),
    "pad_checked": fields["pad_checked"],
    "pad_status": fields["pad_status"],
    "pad_sides": fields["pad_sides"],
    "worst_pad": worst,
    "failed_layers": Json(failed),
    "review_count": Json(review_count),
    "receipt_available": Json(receipt_available),
  }
}

///|
/// Browser adapter for the same public library routines used by the CLI.
#export_name("audit_files")
pub fn audit_files(
  baseline_csv : String,
  baseline_file : String,
  delivery_csv : String,
  delivery_file : String,
  policy_json : String,
  top_gerber : String,
  top_file : String,
  bottom_gerber : String,
  bottom_file : String,
  row : Int32,
  column : Int32,
  fingerprint_json : String,
  build_sha256 : String,
) -> String {
  current_audit.val = None
  let response : Json = try {
    let has_top = !top_file.is_empty()
    let has_bottom = !bottom_file.is_empty()
    if !has_top && !has_bottom && row != 0 {
      raise @mp.InvalidInput(
        "panel_cell", "按拼板单元核对时，请选择至少一份 Gerber 铜层",
      )
    }
    let policy = @mp.read_policy(policy_json)
    let (baseline, delivery) = @mp.read_placement_pair(
      baseline_csv,
      delivery_csv,
      policy,
      baseline_source=baseline_file,
      delivery_source=delivery_file,
    )
    let result = if has_top && has_bottom {
      let cell = if row == 0 { None } else { Some((row, column)) }
      @mp.audit_gerber_pair(
        baseline,
        delivery,
        policy,
        top_gerber,
        bottom_gerber,
        top_source=top_file,
        bottom_source=bottom_file,
        cell?,
      )
    } else {
      let top = read_layer(
        top_gerber,
        top_file,
        row,
        column,
        policy.allow_repeated_outline_closure,
      )
      let bottom = read_layer(
        bottom_gerber,
        bottom_file,
        row,
        column,
        policy.allow_repeated_outline_closure,
      )
      @mp.audit_checked(
        baseline,
        delivery,
        policy,
        top_gerber=top,
        bottom_gerber=bottom,
      )
    }
    let receipt_inputs = if fingerprint_json.is_empty() {
      None
    } else {
      let inputs = decode_fingerprints(fingerprint_json)
      let expected = 3 +
        (if has_top { 1 } else { 0 }) +
        (if has_bottom { 1 } else { 0 })
      if inputs.length() == expected {
        Some(inputs)
      } else {
        None
      }
    }
    let review = preview_items(result.report, "pad_evidence").filter(item => {
      !(item is { "evidence": { "status": String("by_reference"), .. }, .. })
    })
    current_audit.val = Some({
      result,
      baseline,
      delivery,
      policy,
      review,
      receipt_inputs,
      build_sha256,
    })
    {
      "summary": preview_summary(
        result.report,
        review.length(),
        receipt_inputs is Some(_),
      ),
      "html": Json(@mp.render_html_preview(result.report, baseline)),
    }
  } catch {
    @mp.InvalidInput(field, message) =>
      { "report": @mp.input_error_report(field, message) }
  }
  response.stringify()
}

///|
#export_name("find_audit_reference")
pub fn find_audit_reference(reference : String) -> String {
  guard current_audit.val is Some(audit) else { return "" }
  let found = @mp.lookup_reference(
    audit.result.report,
    audit.baseline,
    audit.delivery,
    audit.policy,
    reference,
  )
  let focus = if found is { "found": True, .. } {
    Some(reference)
  } else {
    None
  }
  let clearance = match found {
    { "copper": { "clearance": evidence, .. }, .. } => Some(evidence)
    _ => None
  }
  let response : Json = {
    "reference": found,
    "html": Json(
      @mp.render_html_preview(
        audit.result.report,
        audit.baseline,
        focus?,
        clearance?,
      ),
    ),
  }
  response.stringify()
}

///|
#export_name("export_audit")
pub fn export_audit(format : String) -> String {
  guard current_audit.val is Some(audit) else { return "" }
  match format {
    "json" => audit.result.report.stringify(indent=2) + "\n"
    "html" => @mp.render_html(audit.result.report, audit.baseline)
    "receipt" =>
      match audit.receipt_inputs {
        Some(inputs) =>
          @mp.audit_receipt(
            audit.result,
            inputs,
            host="web",
            build_sha256=audit.build_sha256,
          ).stringify(indent=2) +
          "\n"
        None => ""
      }
    _ => ""
  }
}
