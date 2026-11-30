# 语言构成

MoonPlacement 的坐标解析、配准、Gerber 几何、判定和报告由 MoonBit 实现。CLI 的 MoonBit 入口通过 Node.js 读写文件。网页用 JavaScript 管理表单、Worker 和下载，并调用 MoonBit 编译出的模块。Python 用于复现实板与独立对照。

## 运行源码

| 语言 | 文件数 | 行数 | 占运行源码 |
| --- | ---: | ---: | ---: |
| MoonBit | 33 | 8,107 | 91.12% |
| JavaScript | 2 | 602 | 6.77% |
| HTML | 1 | 106 | 1.19% |
| CSS | 1 | 82 | 0.92% |
| 合计 | 37 | 8,897 | 100.00% |

MoonBit 包含根目录的运行代码、`cmd/main/main.mbt` 和 `bridge/main.mbt`。JavaScript 运行代码为 `web/workbench.mjs` 和 `web/worker.mjs`。网页的 HTML 和 CSS 来自 `web/index.html` 与 `web/style.css`。

## 验证、示例和构建

| 用途 | 文件数 | 行数 | 统计路径 |
| --- | ---: | ---: | --- |
| MoonBit 测试与验证入口 | 27 | 2,901 | 根目录 `*_wbtest.mbt` 与 `tests/**/*.mbt` |
| MoonBit 库示例 | 3 | 124 | `examples/library/*.mbt.example` |
| JavaScript 验证脚本 | 14 | 1,954 | `tests/**/*.mjs`、`web/tests/**/*.mjs` 和 `web/playwright.config.mjs` |
| Python 验证脚本 | 6 | 784 | `tests/**/*.py` |
| JavaScript 构建与预览工具 | 2 | 59 | `web/build.mjs` 和 `web/serve.mjs` |

本页是 2026 年 11 月 30 日的仓库快照。按 `git ls-files` 中对应路径的 UTF-8 文本逐行统计，包含注释和空行。统计范围仅限表中的源码、脚本和示例。运行源码占比以 8,897 行为分母。开发过程使用 AI 辅助，几何和配准结果由测试与独立对照验证。[架构说明](architecture.md) · [参与开发](../CONTRIBUTING.md)
