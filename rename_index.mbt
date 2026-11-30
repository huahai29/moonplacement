///|
priv struct RenamePoint {
  point : Point
  rank : Int32
  mut taken : Bool
}

///|
priv enum RenameContents {
  RenameLeaf(Array[RenamePoint])
  RenameSplit(Bool, RenamePoint, RenameBranch, RenameBranch)
}

///|
priv struct RenameBranch {
  bounds : GerberBounds
  first_rank : Int32
  mut remaining : Int32
  contents : RenameContents
}

///|
fn rename_axis(point : Point, by_x : Bool) -> Double {
  if by_x {
    point.x
  } else {
    point.y
  }
}

///|
fn compare_rename_points(
  a : RenamePoint,
  b : RenamePoint,
  by_x : Bool,
) -> Int32 {
  let left = rename_axis(a.point, by_x)
  let right = rename_axis(b.point, by_x)
  if left < right {
    -1
  } else if left > right {
    1
  } else {
    a.rank.compare(b.rank)
  }
}

///|
fn build_rename_index(points : Array[RenamePoint]) -> RenameBranch {
  let mut bounds = bounds_at(points[0].point, 0.0)
  let mut first_rank = points[0].rank
  for point in points {
    bounds = bounds.union(bounds_at(point.point, 0.0))
    first_rank = first_rank.min(point.rank)
  }
  let contents = if points.length() <= 16 {
    RenameLeaf(points)
  } else {
    let by_x = bounds.upper.x - bounds.lower.x >=
      bounds.upper.y - bounds.lower.y
    points.sort_by((a, b) => compare_rename_points(a, b, by_x))
    let mid = points.length() / 2
    RenameSplit(
      by_x,
      points[mid],
      build_rename_index(points[:mid].to_owned()),
      build_rename_index(points[mid:].to_owned()),
    )
  }
  { bounds, first_rank, remaining: points.length(), contents, }
}

///|
fn rename_gap(point : Point, bounds : GerberBounds) -> Double {
  let dx = (bounds.lower.x - point.x).max(point.x - bounds.upper.x).max(0.0)
  let dy = (bounds.lower.y - point.y).max(point.y - bounds.upper.y).max(0.0)
  let axis_gap = dx.max(dy)
  if dx == 0.0 || dy == 0.0 || axis_gap.is_inf() {
    return axis_gap
  }
  // Leave a rounding margin for diagonal gaps. Candidate distances still
  // use the original strict threshold with no margin.
  axis_gap.max(@math.hypot(dx, dy) * (1.0 - 4.0e-15))
}

///|
fn nearest_rename(
  branch : RenameBranch,
  point : Point,
  limit : Double,
  best : (RenamePoint, Double)?,
) -> (RenamePoint, Double)? {
  if branch.remaining == 0 {
    return best
  }
  let (distance, rank) = match best {
    Some((candidate, distance)) => (distance, candidate.rank)
    None => (limit, -1)
  }
  let gap = rename_gap(point, branch.bounds)
  if gap > distance || (gap == distance && branch.first_rank >= rank) {
    return best
  }
  match branch.contents {
    RenameLeaf(items) => {
      let mut result = best
      let mut distance = distance
      let mut rank = rank
      for item in items {
        if item.taken {
          continue
        }
        let candidate_distance = magnitude(difference(item.point, point))
        if candidate_distance < distance ||
          (candidate_distance == distance && item.rank < rank) {
          result = Some((item, candidate_distance))
          distance = candidate_distance
          rank = item.rank
        }
      }
      result
    }
    RenameSplit(by_x, pivot, left, right) => {
      let (near, far) = if rename_axis(point, by_x) <=
        rename_axis(pivot.point, by_x) {
        (left, right)
      } else {
        (right, left)
      }
      let result = nearest_rename(near, point, limit, best)
      nearest_rename(far, point, limit, result)
    }
  }
}

///|
fn take_rename(branch : RenameBranch, point : RenamePoint) -> Unit {
  branch.remaining -= 1
  match branch.contents {
    RenameLeaf(_) => point.taken = true
    RenameSplit(by_x, pivot, left, right) =>
      take_rename(
        if compare_rename_points(point, pivot, by_x) < 0 {
          left
        } else {
          right
        },
        point,
      )
  }
}

///|
fn match_placement_renames(
  baseline : Map[String, Placement],
  delivery : Map[String, Placement],
  missing : Array[String],
  extra : Array[String],
  policy : Policy,
  frame : Frame,
) -> (Map[String, String], Map[String, Bool]) {
  let renamed : Map[String, String] = Map([])
  let used : Map[String, Bool] = Map([])
  if missing.is_empty() || extra.is_empty() {
    return (renamed, used)
  }
  let top : Array[RenamePoint] = []
  let bottom : Array[RenamePoint] = []
  for rank, reference in extra {
    let part = delivery[reference]
    let canonical = position(part, policy.delivery.units, frame.negate_bottom_x)
    let point = frame.transform.apply(canonical)
    if bounds_at(point, 0.0).finite() {
      let layer = if part.side == Top { top } else { bottom }
      layer.push({ point, rank, taken: false, })
    }
  }
  let top_index = if top.is_empty() {
    None
  } else {
    Some(build_rename_index(top))
  }
  let bottom_index = if bottom.is_empty() {
    None
  } else {
    Some(build_rename_index(bottom))
  }
  let limit = (policy.position_mm * 2.0).max(0.2)
  for reference in missing {
    let part = baseline[reference]
    let index = if part.side == Top { top_index } else { bottom_index }
    guard index is Some(index) else { continue }
    let point = position(
      part,
      policy.baseline.units,
      policy.baseline.bottom_x is Negated,
    )
    if nearest_rename(index, point, limit, None) is Some((candidate, _)) {
      take_rename(index, candidate)
      let partner = extra[candidate.rank]
      renamed[reference] = partner
      used[partner] = true
    }
  }
  (renamed, used)
}
