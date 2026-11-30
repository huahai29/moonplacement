///|
test "a large clockwise region arc reports the sagitta after hitting the segment cap" {
  let radius = 1_000_000.0
  let start = Point::new(radius, 0.0)
  let end = Point::new(0.0, -radius)
  let arc = make_gerber_arc(
    start,
    end,
    Point::new(-radius, 0.0),
    true,
    0.0,
    "region arc",
  )
  let points = [start]
  let error = append_region_arc(points, arc, end)
  assert_eq(points.length(), 1025)
  assert_true(same_point(points[1024], end))
  let mid = radius / 2.0.sqrt()
  assert_true((points[512].x - mid).abs() < 1.0e-8)
  assert_true((points[512].y + mid).abs() < 1.0e-8)
  let sagitta = radius * (1.0 - @math.cos(@math.PI / 4096.0))
  assert_true(error > 0.001)
  assert_true((error - (sagitta + 2.0 * arc.deviation)).abs() < 1.0e-8)
}

///|
test "a closed collinear region is rejected and corner margins use Euclidean distance" {
  let head = "%FSLAX46Y46*%%MOMM*%G36*X0Y0D02*"
  let degenerate = "X1000000Y0D01*X2000000Y0D01*X0Y0D01*G37*M02*"
  let result = Ok(parse_gerber(head + degenerate, source="collinear")) catch {
    error => Err(error)
  }
  guard! result is Err(InvalidGerber("collinear", detail))
  assert_true(detail.contains("有效面积"))
  let outline = "X2000000Y0D01*X2000000Y2000000D01*X0Y2000000D01*X0Y0D01*G37*M02*"
  let doc = parse_gerber(head + outline, source="square")
  guard! doc.features is [{ kind: Region(region), .. }]
  assert_true(region.covers(Point::new(1.0, 1.0)))
  assert_false(region.may_cover(Point::new(2.05, 2.05), 0.06))
  assert_true(region.may_cover(Point::new(2.05, 2.05), 0.08))
  assert_eq(
    segment_distance(
      Point::new(3.0, 4.0),
      Point::new(0.0, 0.0),
      Point::new(0.0, 0.0),
    ),
    5.0,
  )
}
