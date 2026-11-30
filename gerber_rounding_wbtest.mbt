///|
test "rounded outlines give the same centroid and area in either traversal direction" {
  let ccw = parse_gerber(rounded_macro_fixture(), source="ccw outline")
  let clockwise = parse_gerber(
    rounded_macro_fixture(outline="4,1,4,1,1,1,2,3,2,3,1,1,1,0"),
    source="cw outline",
  )
  guard! gerber_pads(ccw) is [left] && gerber_pads(clockwise) is [right]
  assert_true((left.area - right.area).abs() < 1.0e-12)
  assert_true(magnitude(difference(left.center, right.center)) < 1.0e-12)
  for point in [Point::new(5.65, 3.65), Point::new(5.55, 3.55)] {
    assert_eq(copper_at(ccw, point, 0.0), copper_at(clockwise, point, 0.0))
  }
}

///|
test "rounded outline recognition rejects inconsistent widths and missing edges" {
  let input = rounded_macro_fixture()
  for
    modified in [
      input.replace(old="20,1,$10,1,1,3,1,0*", new="20,1,1.1,1,1,3,1,0*"),
      input.replace(old="20,1,$10,1,1,3,1,0*", new="20,1,$10,1,1,3,2,0*"),
      input.replace(old="20,1,$10,1,1,3,1,0*", new=""),
    ] {
    let result = Ok(parse_gerber(modified, source="rounded strips")) catch {
      error => Err(error)
    }
    guard! result is Err(InvalidGerber("rounded strips", detail))
    assert_true(detail.contains("多图元光圈宏"))
  }
}
