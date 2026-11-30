///|
test "outline macros reject incompatible counts and backtracking edges" {
  for
    primitive in [
      "4,1,2,0,0,1,0,0,0,0", "4,1,3.5,0,0,2,0,0,2,0,0,0", "4,1,4,0,0,2,0,0,2,0,0,0",
      "4,1,5,0,0,2,0,1,0,2,2,0,2,0,0,0",
    ] {
    let result = Ok(
      parse_gerber(
        macro_flash(primitive),
        source="outline geometry",
        allow_repeated_outline_closure=true,
      ),
    ) catch {
      error => Err(error)
    }
    guard! result is Err(InvalidGerber("outline geometry", detail))
    assert_true(detail.contains("轮廓"))
  }
}

///|
test "a macro accepts 64 disjoint holes but rejects the next hole and tangency" {
  let definition = StringBuilder()
  definition.write_string("21,1,144,8,0,0,0")
  for i in 0..<64 {
    definition.write_string("*1,0,1,\{2 * i - 64},0")
  }
  let valid = definition.to_string()
  guard! gerber_pads(parse_gerber(macro_flash(valid), source="holes")) is [pad]
  assert_true((pad.area - (1152.0 - 16.0 * @math.PI)).abs() < 1.0e-10)
  for
    (body, message) in [
      (valid + "*1,0,1,64,0", "多图元光圈宏"),
      ("21,1,12,8,0,0,0*1,0,2,-1,0*1,0,2,1,0", "相交或相切"),
    ] {
    let result = Ok(parse_gerber(macro_flash(body), source="holes")) catch {
      error => Err(error)
    }
    guard! result is Err(InvalidGerber("holes", detail))
    assert_true(detail.contains(message))
  }
}
