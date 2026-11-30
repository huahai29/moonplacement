# MoonPlacement

[![MoonPlacement 检查](https://github.com/huahai29/moonplacement/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/huahai29/moonplacement/actions/workflows/check.yml)

PCB 送厂前，用 MoonPlacement 对照设计坐标表和送厂坐标表，找出漏件、多件、贴错面、偏位和角度差。手边有 Gerber 铜层的话，还能检查两张表是否把同一颗器件都标错了位置。

## 验收入口

- **在线运行 D1 示例。** 打开工作台，点击「运行 D1 示例」。[在线工作台](https://huahai29.github.io/moonplacement/) · [离线 HTML 报告](docs/demo/panel-d1.html) · [命令行复现](#复现报告)
- **复验 97 个实板位号。** 用 `main` 源码核对 KiCad 与嘉立创的原始导出。启用重复闭合点兼容，并按 KiCad 设计数据校正封装原点后，53 个顶面、44 个底面位号通过。两张表同时移动 C17 后，铜层仍检出 **0.30 mm** 偏差。[双面实板复验](docs/cross-eda.md#用原始顶铜核对-q1-与-u2)

<!-- demo-summary:start -->

两张坐标表都把 D1 标在同一位置。只核对两表会得到 `pass`。加上 Gerber，
第 2 行第 2 列的铜层报告变为 `different`，指出 D1 偏移 **0.30 mm**。

<!-- demo-summary:end -->

![MoonPlacement 离线报告显示第 2 行第 2 列的 D1 铜层偏差](docs/demo/panel-d1.png)

## 安装并运行

以下命令从 GitHub `main` 构建 CLI。在线工作台也随 `main` 部署。MoonBit 项目可用 `moon add huahai29/moonplacement@0.3.0` 安装已发布的库，复现三个库示例和 44 个底面位号的实板案例。[GitHub Release](https://github.com/huahai29/moonplacement/releases/tag/v0.3.0) · [Mooncakes 0.3.0](https://mooncakes.io/docs/huahai29/moonplacement@0.3.0) · [API 版本说明](docs/api.md)

MoonPlacement 0.3.0 起最低支持 `moonc 1.0.0-rc1`。源码与 CI 使用 `moonc 1.0.0-rc1+3c0520448` 验证，可运行 `moon version --all` 查看本机版本。命令行还需要 Node.js 22.3 或更新版本。[安装 MoonBit](https://www.moonbitlang.com/download/) · [工具链选择](docs/releasing.md#工具链)

```sh
git clone https://github.com/huahai29/moonplacement.git
cd moonplacement
moon build --target js
node _build/js/debug/build/cmd/main/main.js examples/baseline.csv examples/delivery-ok.csv examples/policy.json
```

正常会输出 `"status": "pass"`。把送厂表换成 `examples/delivery-errors.csv`，可以看到 C7 漏件和 D1 错面。

### 复现报告

给同一对坐标表加上示例铜层，选择第 2 行第 2 列：

```sh
node _build/js/debug/build/cmd/main/main.js examples/baseline.csv examples/delivery-ok.csv examples/policy.json examples/gerber/panel-cell-2x2.gbr --panel-cell 2,2 --html _build/report.html --receipt _build/receipt.json
```

退出码 1 表示发现差异。打开 `_build/report.html` 查看 D1，或用 `_build/receipt.json` 核对报告对应的原始文件。两个选项均可省略。输出需要使用新文件名，目标目录须已存在，并支持硬链接。

## 核对自己的板子

工作台在浏览器内核对文件。上传两张表后，可用「预览两张坐标表」核对列、板面和共同位号，再生成配置。顶铜和底铜可单独上传，也可一起上传。结果会显示本次核对范围，并可按差异、人工复查和失败铜层筛选。输入位号可查看两表差异和铜层证据，清除图形的复查项会在板图标出焊盘和清除范围。结果可下载为 JSON、离线 HTML 或核验凭据。[核验凭据](docs/receipt.md)

1. 导出同一版 PCB 的设计表和送厂表，保存为 UTF-8 CSV。支持 KiCad 位置表和嘉立创 CPL 风格的列名。
2. 复制[示例配置](examples/policy.json)，填写单位、底面 X 和角度约定，选至少三颗位置分散且确认正确的器件作为对齐基准。自动判断底面 X 时，选一颗远离 X=0 的底面基准。
3. 运行上面的命令。核对双面铜层时先传顶层、再传底层。只有底层时，传入一份底层 Gerber 并加 `--bottom-only`。Gerber 与设计坐标表须使用同一原点和坐标方向。[底铜命令示例](docs/audit.md#单独核对底铜)

KiCad 与嘉立创 EDA 混用时，可在同一份配置里选择封装原点或中心、封装库前缀和本批次应贴位号。CLI 和工作台都能直接读取原始 CSV。[配置示例与实测](docs/cross-eda.md)

报告先看 `status`，再看 `differences`（两表差异）和 `pad_evidence`（铜层证据）。无法对齐时，查看 `frame.anchor_residuals` 或 `rejected_frames` 排查基准。焊盘归属来自 Gerber X2 位号。贴装原点与铜形中心不重合时，可用设计数据配置校正，或标记为需复查。[原点校正规则](docs/audit.md#封装原点校正)

| 退出码 | 状态 | 含义 |
| --- | --- | --- |
| 0 | `pass` | 已完成所要求的核对，未发现差异 |
| 1 | `different` | 已确认差异 |
| 2 | `indeterminate` | 对齐或铜层证据不足，需复查 |
| 64 | `input_error` | 输入有误，或无法生成请求的报告 |

同时提供双面铜层时，每层单独核验。一层解析失败时，报告保留另一层可确认的差异，并列出失败原因。[双层报告说明](docs/audit.md#铜层核对)

## 可复现案例

- [KiCad 双面实导出](examples/README.md#铜层实导出验证)可复现两张表都标错 C7 时，铜层如何查出偏移。
- [KiCad 与嘉立创 EDA 坐标口径](docs/cross-eda.md#两份原始坐标表)说明封装中心与封装原点的区别，并给出原始坐标表和导入配置。
- [拼板单元核对](examples/README.md#核对拼板单元)用 `--panel-cell 2,2` 定位到指定单元的 D1。[验收结果摘要](docs/acceptance-results.md)集中记录这些案例的测量值。
- [开源实板拼板验收](docs/real-panel.md)：用 KiCad 原生导出核对 2×2 实板拼板。0.2.0 也可直接核对基于同一双面铜层构造的 [10×10 SR 拼板](docs/panel-benchmark.md#直接解析指定单元)。
- [块光圈与 PyGerber 对照](docs/gerber-acceptance.md#块光圈与独立对照)：核验展开前后的拼板几何，并对比 KiCad 实际导出铜层的采样点。
- [配置和报告字段](docs/audit.md) · [Gerber 2024.05 命令覆盖表](docs/gerber-acceptance.md#规范命令矩阵) · [CI 记录](https://github.com/huahai29/moonplacement/actions/workflows/check.yml)

CI 在 Windows 和 Linux 上用 Node.js 22 和 24 验证 CLI。两平台在 Node.js 22 下还会逐项比对报告，含中文路径下生成 HTML 的案例。[一致性检查](docs/platform-validation.md)

解析、配准和判定由 MoonBit 实现。当前支持范围以命令矩阵中已验证的 Gerber 2024.05 语义为准。KiCad 和 PyGerber 只用于验证样例。[Gerber 命令矩阵](docs/gerber-acceptance.md#规范命令矩阵) · [语言构成](docs/languages.md) · [设计范围](docs/architecture.md#设计范围)

| 读源码 | 入口 |
| --- | --- |
| 坐标与基准配准 | [placement.mbt](placement.mbt)、[alignment.mbt](alignment.mbt) |
| Gerber 与拼板 | [gerber.mbt](gerber.mbt)、[gerber_panel.mbt](gerber_panel.mbt) |
| 核验与报告 | [audit.mbt](audit.mbt)、[padcheck.mbt](padcheck.mbt)、[report.mbt](report.mbt) |

[架构说明](docs/architecture.md) · [报告契约 JSON](docs/接口契约.json)

[参与开发](CONTRIBUTING.md) · [Gerber 路线图](docs/ROADMAP.md) · [发布流程](docs/releasing.md) · [第三方来源](THIRD_PARTY_NOTICES.md) · [MIT 许可证](LICENSE)
