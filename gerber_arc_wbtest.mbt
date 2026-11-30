///|
test "a translated clockwise arc preserves its cap and rejects the opposite quadrant" {
  let origin = Point::new(100000.0, 200000.0)
  let arc = make_gerber_arc(
    Point::new(origin.x + 2.0, origin.y),
    Point::new(origin.x, origin.y - 2.0),
    Point::new(-2.0, 0.0),
    true,
    0.125,
    "translated arc",
  )
  assert_true((arc.sweep - @math.PI / 2.0).abs() < 1.0e-12)
  let cap = Point::new(origin.x - 0.1, origin.y - 2.0)
  assert_true((arc.distance(cap) - 0.1).abs() < 1.0e-10)
  assert_true(arc.covers(cap, 0.0))
  assert_false(arc.may_cover(Point::new(origin.x, origin.y + 2.0), 0.0))
}

///|
test "rounding uncertainty belongs to possible coverage only" {
  let arc = make_gerber_arc(
    Point::new(2.0, 0.0),
    Point::new(0.0, 2.001),
    Point::new(-2.0, 0.0),
    false,
    0.125,
    "uncertain arc",
  )
  let borderline = Point::new(0.0, 2.125)
  assert_false(arc.covers(borderline, 0.0))
  assert_true(arc.may_cover(borderline, 0.0))
  assert_true(arc.covers(Point::new(0.0, 2.123), 0.0))
  assert_false(arc.may_cover(Point::new(0.0, 2.127), 0.0))
}
