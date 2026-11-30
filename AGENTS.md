# 维护约定

- 开发、测试和报告契约更新见 [CONTRIBUTING.md](CONTRIBUTING.md)。
- 提交前运行 `moon fmt --check`、`moon check --target all --deny-warn` 和相关测试。
- 公共接口变更用 `moon info -p huahai29/moonplacement` 更新根目录接口快照。
- 发版见 [docs/releasing.md](docs/releasing.md)，工具链精确版本以 `.moonbit-version` 为准。
