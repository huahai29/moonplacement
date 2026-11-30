///|
fn inspect_placement_table(
  input : String,
  source : String,
) -> (Json, Map[String, Side]) raise InputError {
  let rows = parse_csv(input, source)
  guard rows.get(0) is Some(header) && rows.length() > 1 else {
    raise InvalidInput(source, "需要表头和至少一个器件")
  }
  let choices = []
  let mut columns = None
  for
    (name, mode) in [
      ("auto", DefaultCoordinates),
      ("mid", Midpoint),
      ("ref", ReferenceOrigin),
    ] {
    let parsed = Some(placement_columns(header, source, mode)) catch {
      InvalidInput(_, _) => None
    }
    if parsed is Some(indices) {
      let x = header.fields[indices[X]].trim().to_owned()
      let y = header.fields[indices[Y]].trim().to_owned()
      // With no PosX/PosY pair, the auto and explicit Mid choices can be identical.
      if name != "auto" ||
        column(x, Midpoint) is None ||
        column(y, Midpoint) is None {
        let choice : Json = { "id": Json(name), "x": Json(x), "y": Json(y) }
        choices.push(choice)
      }
      columns = Some(indices)
    }
  }
  guard columns is Some(columns) else {
    raise InvalidInput(
      source, "表头需要唯一的位号、X、Y、角度和板面列",
    )
  }
  let references : Map[String, Side] = Map([])
  let mut top = 0
  for i in 1..<rows.length() {
    let row = rows[i]
    let location = "\{source} 第 \{row.line} 行"
    guard row.fields.length() == header.fields.length() else {
      raise InvalidInput(location, "列数与表头不一致")
    }
    let reference = designator(row.fields[columns[Ref]])
    if reference.is_empty() || references.contains(reference) {
      raise InvalidInput(location, "位号为空或重复")
    }
    let side = read_side(row.fields[columns[Layer]], location)
    if side == Top {
      top += 1
    }
    references[reference] = side
  }
  (
    {
      "columns": Json(choices),
      "top": Json(top),
      "bottom": Json(references.length() - top),
      "headings": Json(
        header.fields[:header.fields.length().min(32)].map(name => {
          Json(bounded_reference_text(name))
        }),
      ),
      "heading_count": Json(header.fields.length()),
    },
    references,
  )
}

///|
/// Inspect supported coordinate columns and shared references before choosing a policy.
pub fn inspect_placement_pair(
  baseline : String,
  delivery : String,
  baseline_source~ : String,
  delivery_source~ : String,
) -> Json raise InputError {
  let (design, baseline_refs) = inspect_placement_table(
    baseline, baseline_source,
  )
  let (factory, delivery_refs) = inspect_placement_table(
    delivery, delivery_source,
  )
  let mut shared = 0
  let mut same_side = 0
  let examples = []
  for reference, side in baseline_refs {
    if delivery_refs.get(reference) is Some(other) {
      shared += 1
      if other == side {
        same_side += 1
        if examples.length() < 15 && reference.length() <= 160 {
          examples.push(Json(reference))
        }
      }
    }
  }
  {
    "baseline": design,
    "delivery": factory,
    "shared": Json(shared),
    "same_side": Json(same_side),
    "examples": Json(examples),
  }
}

///|
/// Validate that the selected source files and policy yield a unique alignment.
pub fn validate_placement_setup(
  baseline : String,
  delivery : String,
  policy_json : String,
  baseline_source~ : String,
  delivery_source~ : String,
) -> Unit raise InputError {
  let policy = read_policy(policy_json)
  let (baseline, delivery) = read_placement_pair(
    baseline,
    delivery,
    policy,
    baseline_source~,
    delivery_source~,
  )
  let pairs : Array[AnchorPair] = []
  for reference in policy.anchors {
    guard baseline.rows.get(reference) is Some(design) &&
      delivery.rows.get(reference) is Some(factory) &&
      design.side == factory.side else {
      raise InvalidInput(
        "anchors",
        "基准位号 \{reference} 必须出现在两张表并且板面一致",
      )
    }
    pairs.push({ baseline: design, delivery: factory, })
  }
  let scope = match policy.placement_import {
    Some(profile) => profile.scope
    None => All
  }
  let has_bottom = [baseline.rows, delivery.rows].any(rows => {
    rows
    .values()
    .any(part => part.side == Bottom && scope.includes(part.refdes))
  })
  let search = candidate_frames(pairs, policy, has_bottom)
  if !search.baseline_has_area {
    raise InvalidInput(
      "anchors", "设计表中的基准位号共线或过于集中。请选择分布在不同区域的基准器件。",
    )
  }
  if search.accepted.length() > 1 {
    raise InvalidInput(
      "alignment", "多个配准候选满足容差。请确认送厂表的底面 X 方向，或更换能区分候选的基准器件。",
    )
  }
  if search.accepted.is_empty() {
    if search.rejected.all(item => {
        json_string(item, "reason") == "degenerate_delivery_anchors"
      }) {
      raise InvalidInput(
        "anchors", "送厂表中的基准位号共线或过于集中。请检查坐标列或更换基准器件。",
      )
    }
    raise InvalidInput(
      "alignment", "基准残差超出容差。请检查两表的单位、坐标列、底面 X 方向和基准位号。",
    )
  }
}
