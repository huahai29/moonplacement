///|
test "preview reports supported columns and excludes wrong-side references from anchor examples" {
  let baseline = "Ref,PosX,PosY,Rot,Side\nR1,0,0,0,top\nR2,1,2,0,bottom\n"
  let delivery = "Designator,Mid X,Mid Y,Ref X,Ref Y,Rotation,Layer\nr1,0,0,0,0,0,T\nR2,1,2,1,2,0,T\nR3,3,4,3,4,0,B\n"
  let preview = inspect_placement_pair(
    baseline,
    delivery,
    baseline_source="baseline",
    delivery_source="delivery",
  )
  let design = json_get(preview, "baseline").unwrap()
  let factory = json_get(preview, "delivery").unwrap()
  assert_eq(
    json_array(design, "columns").map(choice => json_string(choice, "id")),
    ["auto"],
  )
  assert_eq(
    json_array(factory, "columns").map(choice => json_string(choice, "id")),
    ["mid", "ref"],
  )
  assert_eq(json_int(factory, "top"), 2)
  assert_eq(json_int(factory, "bottom"), 1)
  assert_eq(json_int(preview, "shared"), 2)
  assert_eq(json_int(preview, "same_side"), 1)
  assert_eq(json_array(preview, "examples"), [Json("R1")])
}

///|
test "preview preserves source diagnostics for invalid headers and row shapes" {
  let valid = "Ref,PosX,PosY,Rot,Side\nR1,0,0,0,top\n"
  for
    (input, field, reason) in [
      ("Ref,PosX,PosY,Rot,Side", "delivery", "至少一个器件"),
      ("Ref,PosX,Wrong,Rot,Side\nR2,1,0,0,top", "delivery", "表头"),
      (valid + "R2,1,0,0", "delivery 第 3 行", "列数"),
      (valid + "r1,1,0,0,top", "delivery 第 3 行", "重复"),
    ] {
    let result = Ok(
      inspect_placement_pair(
        valid,
        input,
        baseline_source="baseline",
        delivery_source="delivery",
      ),
    ) catch {
      error => Err(error)
    }
    guard! result is Err(InvalidInput(actual_field, message))
    assert_eq(actual_field, field)
    assert_true(message.contains(reason))
  }
}

///|
test "generated configuration validates units and requires anchors on matching sides" {
  let policy =
    #|{"baseline":{"unit":"mm","bottom_x":"direct","angle_sign":1,"top_angle_offset_deg":0,"bottom_angle_offset_deg":0},"delivery":{"unit":"mm","bottom_x":"direct","angle_sign":1,"top_angle_offset_deg":0,"bottom_angle_offset_deg":0},"anchors":["R1","R2","R3"],"rotation":"0","position_tolerance_mm":0.05,"angle_tolerance_deg":1,"anchor_tolerance_mm":0.02}
  let baseline = "Ref,PosX,PosY,Rot,Side\nR1,0,0,0,top\nR2,1,0,0,top\nR3,0,1,0,top\n"
  validate_placement_setup(
    baseline,
    baseline,
    policy,
    baseline_source="design",
    delivery_source="factory",
  )
  let invalid = baseline.replace(old="R1,0,0,0,top", new="R1,0,0,0,bottom")
  let result = Ok(
    validate_placement_setup(
      baseline,
      invalid,
      policy,
      baseline_source="design",
      delivery_source="factory",
    ),
  ) catch {
    error => Err(error)
  }
  guard! result is Err(InvalidInput("anchors", message))
  assert_true(message.contains("R1"))
  assert_false(read_policy(policy).allow_repeated_outline_closure)
  let opt_in = policy.replace(
    old="{\"baseline\"",
    new="{\"allow_repeated_outline_closure\":true,\"baseline\"",
  )
  assert_true(read_policy(opt_in).allow_repeated_outline_closure)
  let malformed = opt_in.replace(old=":true", new=":\"true\"")
  let result = Ok(read_policy(malformed)) catch { error => Err(error) }
  guard! result is Err(InvalidInput("allow_repeated_outline_closure", _))
}

///|
test "configuration preview rejects the same collinear design anchors as the audit" {
  let policy =
    #|{"baseline":{"unit":"mm","bottom_x":"direct","angle_sign":1,"top_angle_offset_deg":0,"bottom_angle_offset_deg":0},"delivery":{"unit":"mm","bottom_x":"direct","angle_sign":1,"top_angle_offset_deg":0,"bottom_angle_offset_deg":0},"anchors":["R1","R2","R3"],"rotation":"0","position_tolerance_mm":0.05,"angle_tolerance_deg":1,"anchor_tolerance_mm":0.02}
  let table = "Ref,PosX,PosY,Rot,Side\nR1,0,0,0,top\nR2,10,0,0,top\nR3,20,0,0,top\nD1,0,10,0,top\n"
  let (baseline, delivery) = read_placement_pair(
    table,
    table,
    read_policy(policy),
    baseline_source="design",
    delivery_source="factory",
  )
  let result = audit(baseline, delivery, read_policy(policy))
  assert_eq(json_string(result.report, "reason"), "degenerate_baseline_anchors")
  let setup = Ok(
    validate_placement_setup(
      table,
      table,
      policy,
      baseline_source="design",
      delivery_source="factory",
    ),
  ) catch {
    error => Err(error)
  }
  guard! setup is Err(InvalidInput("anchors", message))
  assert_true(message.contains("共线"))
  validate_placement_setup(
    table,
    table,
    policy.replace(old="\"R3\"", new="\"D1\""),
    baseline_source="design",
    delivery_source="factory",
  )
}
