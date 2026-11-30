///|
test "macro expressions enforce variable and nesting limits before evaluation" {
  let variables : Map[Int32, Double] = Map([])
  macro_assign("$2147483647=+3", variables, "limits")
  assert_eq(macro_value("$2147483647", variables, "limits"), 3.0)
  assert_eq(
    macro_value("(".repeat(32) + "1" + ")".repeat(32), variables, "limits"),
    1.0,
  )
  let large = "9".repeat(200)
  for
    (input, message) in [
      ("$2147483648", "变量编号过大"),
      ("$0", "变量编号必须为正整数"),
      ("(".repeat(33) + "1" + ")".repeat(33), "括号嵌套超过 32 层"),
      (large + "x" + large, "数值超出可计算范围"),
      ("1x2junk", "存在多余字符"),
    ] {
    let result = Ok(macro_value(input, variables, "limits")) catch {
      error => Err(error)
    }
    guard! result is Err(InvalidGerber("limits", detail))
    assert_true(detail.contains(message))
  }
}

///|
test "a rejected macro assignment leaves existing variables intact" {
  let variables : Map[Int32, Double] = Map([(1, 5.0)])
  for
    (input, message) in [
      ("$2+1", "缺少等号"),
      ("$2=$1/0", "除数不能为零"),
    ] {
    let result = Ok(macro_assign(input, variables, "assign")) catch {
      error => Err(error)
    }
    guard! result is Err(InvalidGerber("assign", detail))
    assert_true(detail.contains(message))
    assert_eq(variables.get(1), Some(5.0))
    assert_eq(variables.get(2), None)
  }
}
