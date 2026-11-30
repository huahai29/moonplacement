///|
test "a vertical obround accepts holes along its straight axis" {
  // The limiting clearance is 1 mm on either side of the straight section.
  let obround = Obround(2.0, 6.0)
  let (shape, center) = subtract_round_hole(
    obround,
    Point::new(0.0, 1.0),
    0.99,
    "vertical aperture",
    "O",
  )
  assert_true(center.y < 0.0)
  assert_false(shape.contains(center, Point::new(0.0, 1.0)))
  assert_true(shape.contains(center, Point::new(0.0, -2.0)))
  assert_eq(hole_clearance(obround, Point::new(0.0, 1.0)), 1.0)
  assert_eq(hole_clearance(obround, Point::new(0.0, 2.5)), 0.5)
}

///|
test "invalid standard aperture fields retain the file and error category" {
  for
    (parameters, diagnosis) in [
      ("C,1e2", "光圈数值"),
      ("C,1.2.3", "光圈数值"),
      ("C,-1", "光圈模板或参数"),
      ("P,4X4.5", "光圈模板或参数"),
      ("R,2X3X1X1", "光圈模板或参数"),
    ] {
    let result = Ok(
      parse_gerber(
        "%MOMM*%%ADD10" + parameters + "*%M02*",
        source="aperture.gbr",
      ),
    ) catch {
      error => Err(error)
    }
    guard! result is Err(InvalidGerber("aperture.gbr", detail))
    assert_true(detail.contains(diagnosis))
  }
}
