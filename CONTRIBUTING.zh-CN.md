# 复现一次流式输出问题
[English](CONTRIBUTING.md) · [提交问题](https://github.com/technology1521/stream-tape/issues/new?template=capture.md)

**先用虚构记录复现。** 将真实对话和原始事件保存在本机。把每段内容换成几个字，保留影响结果的空行、字段名和相对时间。

**引用编号消失时**，在网页中导入 [citation.sse](examples/citation.sse)。第 2 个事件的 `[1]` 既可以是 JSON 数组，也可以是脚注。自动解析会提示第 2 个事件、第 3 行需要核对。此例可点「按纯文本重读」恢复 `See[1].`。结构化回答请使用自动解析，纯文本模式会保留整段 JSON。

使用 Node.js 20 或更新版本，在仓库根目录逐条执行。

```sh
node cli.cjs --json examples/citation.sse
node cli.cjs --plain-sse --text examples/citation.sse
```

第一条命令返回退出码 1，报告 `ambiguousArray`。第二条输出包含方括号的 7 个字节，退出码为 0。

**时序变成模拟时**，试试 [pause.sse](examples/pause.sse)。原文件中最长事件间隔是 820 毫秒。复制一份，把第三个时间戳注释中的 `1160` 改为 `300`，这个事件就会早于上一条记录的 340 毫秒。正文仍是 `Hello world`，工具应标出首次时间倒退的位置，即第 3 个事件、第 7 行。

**提交问题时**，请写明工具版本、浏览器或 Node.js 版本、输入格式、解析方式、预期结果和实际结果。只粘贴虚构样例。即使是脱敏时序报告，也可能透露对话的长度和节奏。

**提交修复时**，请附上回归用例并运行下面的测试。改动网页时也请检查中英文显示。

```sh
node --test tests/parser.test.cjs tests/cli.test.cjs tests/report.test.cjs
```
