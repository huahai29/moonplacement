///|
test "indexed matching agrees with an exhaustive search through repeated claims" {
  for vertical in [false, true] {
    let candidates : Array[RenamePoint] = []
    for rank in 0..<161 {
      let x = (rank * 13 % 39 - 19).to_double() * 0.125
      let y = (rank * 31 % 19 - 9).to_double() * 0.125
      let point = if vertical { Point::new(y, x) } else { Point::new(x, y) }
      candidates.push({ point, rank, taken: false, })
    }
    let index = build_rename_index(candidates[:].to_owned())
    let taken = Array::make(candidates.length(), false)
    for query in 0..<274 {
      let source = candidates[query * 29 % candidates.length()].point
      let point = Point::new(
        source.x + (query % 3).to_double() * 0.0625,
        source.y,
      )
      let limit = if query % 7 == 0 { 0.0625 } else { 0.25 }
      let mut best_rank = -1
      let mut best_distance = limit
      for candidate in candidates {
        let distance = magnitude(difference(candidate.point, point))
        if !taken[candidate.rank] && distance < best_distance {
          best_rank = candidate.rank
          best_distance = distance
        }
      }
      match nearest_rename(index, point, limit, None) {
        Some((candidate, distance)) => {
          assert_eq(candidate.rank, best_rank)
          assert_eq(distance, best_distance)
          taken[candidate.rank] = true
          take_rename(index, candidate)
        }
        None => assert_eq(best_rank, -1)
      }
    }
  }
}

///|
test "the rename radius is exclusive and coincident candidates are consumed in order" {
  let origin = Point::new(0.0, 0.0)
  let boundary = build_rename_index([
    { point: Point::new(0.25, 0.0), rank: 0, taken: false, },
  ])
  assert_true(nearest_rename(boundary, origin, 0.25, None) is None)
  let coincident = build_rename_index(
    Array::makei(100, rank => { point: origin, rank, taken: false, }),
  )
  for rank in 0..<100 {
    guard! nearest_rename(coincident, origin, 0.25, None)
      is Some((match_, distance))
    assert_eq(match_.rank, rank)
    assert_eq(distance, 0.0)
    take_rename(coincident, match_)
  }
  assert_true(nearest_rename(coincident, origin, 0.25, None) is None)
}

///|
test "a coincident new reference on the opposite side does not hide missing and extra findings" {
  let anchors = "R1,0,0,0,top\nR2,10,0,0,top\nR3,0,10,0,top\n"
  let baseline = fixture_table(anchors + "C1,4,4,0,top\nC2,6,6,0,bottom")
  let delivery = fixture_table(anchors + "X1,4,4,0,bottom\nX2,6,6,0,bottom")
  let report = audit(baseline, delivery, matching_policy()).report
  assert_eq(json_array(report, "differences"), [
    { "ref": Json("C1"), "kind": Json("missing") },
    { "ref": Json("C2"), "kind": Json("swapped"), "with": Json("X2") },
    { "ref": Json("X1"), "kind": Json("extra") },
  ])
}
