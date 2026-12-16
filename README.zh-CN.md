# Stream Tape

**[在线回放](https://technology1521.github.io/stream-tape/?lang=zh)** · [English](README.md) · [下载单文件](https://github.com/technology1521/stream-tape/releases/latest/download/stream-tape.html) · [下载 ZIP](https://github.com/technology1521/stream-tape/archive/refs/heads/main.zip) · [示例记录](examples/pause.sse) · [MIT 许可](LICENSE)

**逐个回放 AI 回复事件。** 拖入 SSE 或 JSONL 记录，对比事件间隔和文字停顿，给 GitHub Issue 附上一张脱敏时间轴。

**[下载文字停顿实验包 · 502 KiB](https://technology1521.github.io/data/stream-tape-pauses/stream-tape-pauses-60140296ec.zip)** · [SHA-256](https://technology1521.github.io/data/stream-tape-pauses/SHA256SUMS.txt)

解压后打开 `START.html`。两份虚构记录每隔 250 毫秒就有事件，为什么其中一份整整一秒没出现新字？用包内的离线工具或命令行对比，再核对参考报告。

![Stream Tape 回放月球失物招领处的故事，右侧列出原始事件和间隔](docs/preview-zh.png)

[看 12 秒回放，跟着四条记录算一遍](https://technology1521.github.io/zh/notes/sse-timing/)，了解哪些等待时间能从记录中测出来。

[4 条 SSE 消息怎么变成了 5 条？](https://technology1521.github.io/zh/notes/sse-byte-split/) 拖动切点，试试第 52 字节。一个换行可能变成两个。页面模拟读块，Stream Tape 检查保存下来的文件。

### 先试一下

1. 下载仓库 ZIP，解压并双击 **index.html**。保留同目录的脚本和样式文件。无需安装、服务器、API 密钥或网络连接。
2. 点击播放，再点 **最长事件间隔**，定位到 820 毫秒间隔后的第 20 个事件。点击 **最长文字停顿** 旁边的 **#19** 或 **#21** 查看停顿两端。中文示例的第 20 个事件只有空白字符，文字停顿共 1013 毫秒。切换到 **原始事件** 查看对应数据。
3. 点击示例标题，选 **信号中断**。最后一个 JSON 被截断时，前面已经收到的文字仍可还原。另一个示例 **观测队列已满** 展示服务端报错。
4. 将文件直接拖入页面，或点击 **导入记录** 粘贴文本。**保存 .txt** 会导出当前段的全部已还原文字，即使回放停在中途。结束标记后又出现文字时，可以从 **文本段** 菜单逐段查看和保存。回放时选中的段会随进度切换。

按 **←** 和 **→** 逐个查看事件，也可以拖动时间轴定位。页面背景获得焦点时按空格播放或暂停。支持 0.25× 到 8× 倍速。

### 两条回复会被当成一个正确答案吗？

[打开两条回复的回放](https://technology1521.github.io/stream-tape/#sample=split&event=2&lang=zh)，还原文本是 `AB`。点**对照 #1**和**查看 #2**，第一条回复发了 `A`，第二条发了 `B`。两条回复都没说过 `AB`。这段流有正常结束标记，但直接拿拼接后的文字做精确匹配，可能会误判为通过。

在仓库根目录运行以下两条命令，可在评分前检查[同一份记录](examples/two-replies.sse)。

```sh
node cli.cjs --single-answer --json examples/two-replies.sse
node cli.cjs --single-answer --text examples/two-replies.sse
```

两条命令都返回 1。JSON 报告保留解析状态 `complete`，并增加 `singleAnswer.review` 和 `singleAnswer.finding`。本例的 `replyId` 指向第 2 个事件、第 3 行，`evidence` 里的 `priorEvent` 指向第 1 个事件。报告只给出位置和固定标签，不含原始 ID 或正文。需要复核时，文本模式的标准输出为空，提示写入标准错误。请先检查退出码再把文本交给其他程序。

检查范围包括录制异常、空白回答、候选或消息变化、工具调用、停止后仍有文字，以及末尾全文与已收到的内容不一致。网页会在回放旁提示第一处疑点。网页的导出按钮和普通 `--text` 命令仍可用于恢复文字。纯文本流可以配合 `--plain-sse` 使用。单条回答检查不能和 `--join`、`--segment` 或 `--markdown` 一起使用。

检查只能依据已录下的字段。回复 ID 缺失或重复时，拼接有可能无法识别。末段重复前文也可能是正常追加。如果发送方明确约定 `response` 逐段追加，代码中可用 `StreamTape.inspectAnswer(tape, { finalResponse: "delta" })` 跳过这项推断，明确给出的终点全文仍会核对。用代码接入评分时，还需确认解析完整、无异常、只有一段非空白文字，并且检查结果为 `null`。

### 保留纯文本 SSE 里的引用编号

打开**导入记录**，粘贴以下四个事件。最后一个标记后保留空行。

```text
data: See

data: [1]

data: .

data: [DONE]

```

自动解析会把 `[1]` 当作 JSON 数组，还原出 `See.`，并提示第 2 个事件、第 3 行存在 `ambiguousArray` 异常。点**定位**核对原始事件。确认各个数据字段都在传递纯文本后，点**按纯文本重读**即可得到并保存 `See[1].`。点**恢复自动解析**可切回原来的结果。

发送方究竟有没有发脚注？[对照三段录制](https://technology1521.github.io/zh/notes/missing-citation/)，看看原始事件。再用 [Prompt Race](https://technology1521.github.io/prompt-race/#checks-zh) 试试为什么只匹配一部分文字会给错误答案打满分。

处理新记录时，可先勾选**按纯文本读取 SSE**，再打开文件、粘贴或拖入导入框。直接拖到主页面会自动解析。切换语言、查看内置示例后返回时，会保留这份记录的解析选择。每次新导入默认自动解析。

下载源码后，在根目录运行 `node cli.cjs --plain-sse --text examples/citation.sse`，即可复现[引用样例](examples/citation.sse)。省略 `--plain-sse` 时，这份样例的退出码为 1，文本模式会向标准错误输出提示。这个选项也可配合报告或分段导出。请用自动解析读取 JSONL。

纯文本模式会保留**整段 JSON**，可能包含元数据，分享前请核对。像 `{"delta":"[1]"}` 这样的结构化增量请用自动解析。同一 SSE 块内，每个 `data:` 后最多去掉一个空格，多行用换行符连接，块之间直接拼接。

数据恰好等于 `[DONE]` 时会结束当前段，前后另有空格或换行时会保留为正文。名为 `done`、`message_stop`、`response.completed` 的事件也会结束当前段。带有错误或未完成事件名的数据会排除在正文之外。纯文本模式只从 SSE 注释读取时间戳。

### 在 GitHub Issue 里说明停顿

打开 [820 毫秒停顿示例](https://technology1521.github.io/stream-tape/#sample=orbit&event=20&lang=zh)，点击**脱敏报告**，先核对图片和 Markdown。点击**复制 Markdown**，把表格粘贴到 Issue，再将**保存时间轴 PNG** 下载的图片作为附件。也可以点**保存 .md** 下载同一份 Markdown。报告始终覆盖整份记录。若剪贴板无法写入，页面会选中报告文字，方便手动复制。

![虚构示例的首段文本出现在 310 毫秒，第 19 到 20 个事件之间停顿了 820 毫秒](docs/issue-zh.png)

绿点标出首个包含文本的事件，橙色区间标出相邻事件间最长的一次等待，蓝色区间标出同一段内相邻两次出现非空白文字之间的最长停顿。中途收到元数据、空字符串或纯空白字符时，文字仍在停顿。导出的原文保留空白。至少需要两次非空白文字更新才能计算，时长并列时取最早的一对事件。

比如第 1 和第 5 个事件分别在 0 和 1000 毫秒时发来文字，中途在第 250、500 和 750 毫秒收到元数据。最长事件间隔为 **250 毫秒**，文字却停顿了 **1000 毫秒**。首个记录事件是计时起点，此前等待时间未知。时间戳缺失、不全或倒序时只展示事件顺序，实测时间留空。相同的时间戳可能得到 **0 毫秒** 的实测间隔。

报告包含相对时间、事件位置、计数和固定标签。Markdown 按异常代码汇总次数，并标出首次出现的事件。两种格式都不包含请求内容、回复原文、模型名、文件路径、报错详情和绝对时间戳。PNG 上的事件标记等高，长度与原文无关。分享前请确认时序信息可以公开。

要复现四事件案例，可以导入 [pause.sse](examples/pause.sse)，和[中文 Markdown 样例](examples/issue-zh.md)对照。也可以解压源码 ZIP，直接在本地生成。

```sh
node cli.cjs --markdown --lang zh examples/pause.sse
node cli.cjs --markdown examples/pause.sse > issue.md
```

### 在终端检查已保存的记录

解压源码 ZIP，在根目录运行以下命令，需要 Node.js 20 或更新版本。[命令行入口](cli.cjs) 复用浏览器版的 [解析器](tape.js)，无需安装依赖。单文件 HTML 供浏览器使用。

```sh
node cli.cjs examples/pause.sse
node cli.cjs --json examples/incomplete.jsonl
node cli.cjs --text examples/pause.sse > recovered.txt
```

第一条命令会报告 **4 个事件**，首段文本出现在 **240 毫秒**，第 3 个事件之前停顿了 **820 毫秒**。第二条命令使用 [未完成的 JSONL 示例](examples/incomplete.jsonl)，会定位到第 3 行、第 3 个事件，并按预期返回退出码 1。第三条命令向标准输出写入 `Hello world`，末尾不额外换行。重定向请使用新文件名，避免覆盖已有内容。

若记录包含多段文字，单独使用 `--text` 将返回退出码 1，标准输出留空，标准错误提示可选操作。用 `node cli.cjs --text --segment 2 capture.sse` 提取第 2 段，或用 `--text --join` 将所有段无分隔符拼接。两种操作都会保留 `afterEnd` 异常对应的退出码 1。段号无效时返回 2。

读取管道时，可以传入 `-` 或省略路径。PowerShell 示例为 `Get-Content -Raw -Encoding utf8 examples/pause.sse | node cli.cjs --json -`。在 POSIX 终端可使用 `cat examples/pause.sse | node cli.cjs --json -`。直接传入文件路径可以避免终端转换编码或换行符。文件名以短横线开头时，在文件名前加 `--`。

| 退出码 | 含义 | 输出 |
| --- | --- | --- |
| `0` | 正常结束或查看帮助 | 摘要、Markdown、JSON、恢复文本或帮助写入标准输出 |
| `1` | 解析有异常，或 `--single-answer` 提示复核 | 普通文本模式在导出范围明确时恢复文字。单条回答检查未通过时，`--text` 留空，提示写入标准错误 |
| `2` | 参数错误、无法读取、UTF-8 无效、没有可用输入、超过限制或输出失败 | 输入和参数错误时，标准输出为空。`--json` 模式将一个错误对象写入标准错误 |

默认摘要和 `--json` 都不含文件路径、模型名、原文、绝对时间戳或服务端错误详情。摘要最多展示 10 条异常。JSON 结构版本为 1，包含所有异常的 `{code, event, line}`，事件号和行号均从 1 开始。有完整时间戳时，`durationMs` 和 `firstTextMs` 从首个事件起算，`longestGapEvent` 指向最长间隔后的首个事件。时间戳缺失、不全或倒序时，`timing.mode` 为 `simulated`，实测相关字段均为 `null`。

`segmentCount` 表示恢复出文字的段数，`textBytes` 是全部段的文字总字节数。`timing` 中的 `longestTextGapMs`、`longestTextGapStartEvent`、`longestTextGapEndEvent` 分别给出最长文字停顿的毫秒数和起止事件号。事件号从 1 开始，无法计算时这三项均为 `null`。

只有 `--text` 会输出恢复的原文。请留意自动化日志中可能出现的私人内容。命令行每次读取一个本地文件，或将标准输入读至结束后处理，最多 2 MiB、12,000 个事件。全程无需网络。运行 `node cli.cjs --help` 查看用法。

### 分享能复现的案例

直接打开 [820 毫秒停顿](https://technology1521.github.io/stream-tape/#sample=orbit&event=20&lang=zh)、[末尾截断](https://technology1521.github.io/stream-tape/#sample=cut&event=10&lang=zh) 或 [服务端错误](https://technology1521.github.io/stream-tape/#sample=error&event=8&lang=zh)。定位到想展示的事件后点击 **复制示例链接**，对方打开就会停在相同位置。离线版也会复制公开演示页的链接。

本地文件可在 `index.html` 地址末尾加上 `#sample=orbit&event=20&lang=zh`。示例名支持 `orbit`、`cut`、`error`、`split`。事件序号从 1 开始，0 表示回到首个事件之前。语言参数可省略。中英文示例的事件数量可能不同，建议用 `zh` 或 `en` 固定语言和事件编号。无效链接会显示提示并保留当前视图，首次打开则展示默认示例。

无论查看示例还是本地记录，都可以 **复制诊断摘要** 提交工单。摘要包含时序来源、事件数、异常数、可测量的最长文字停顿和起止事件，以及每条异常的事件号、起始行号和代码。例如 `#2 · L3 · error` 表示第 2 个事件从第 3 行开始，记录中发生了流错误。摘要不含文件名、模型名、原文或服务端错误详情。导入自己的记录后，页面隐藏分享链接，捕获内容不会写入网址或发往网络。如果浏览器无法访问剪贴板，可在弹窗里手动复制。

### 怎样保留真实时序

普通 SSE 文本通常只有事件顺序。缺少接收时间戳时，界面会明确显示 **模拟时序**，首段文本、最长事件间隔和最长文字停顿均显示为横线。

如果记录里提供过时间戳，却无法计算实测时间，点**查看时间戳**可直接打开首个受影响的原始事件。比如四行 JSONL 的时间依次是 `100`、`170`、`140`、`300`，页面会提示“时间戳倒序 · #3 · L3”。命令行摘要、诊断摘要和脱敏报告也会显示位置，省去绝对时间。

`--json` 新增可选的 `timing.firstProblem`，其中 `code` 分为 `missing`（缺失）、`invalid`（无效）和 `backward`（倒序）。`event` 和 `line` 从 1 开始编号。时间来自 SSE 注释时，行号指向该注释，其余情况指向事件起始行。格式错误的 `: t_ms=` 注释也会优先于 JSON 内的时间。相同时间戳有效。计时提示本身不影响退出码。整份记录都没提供时间戳时，不显示定位提示。

如果能控制记录方式，请在每个 JSON 对象中添加整数 `t_ms`，或像下面这样，在 **每个 SSE 块内** 添加 `: t_ms=…` 注释。最后的结束标记也要带时间戳。两者同时存在时采用注释。数值表示收到各事件时的毫秒数，须非负且不能倒退。每块以一个空行结束。

```text
: t_ms=100
data: {"choices":[{"delta":{"role":"assistant"}}]}

: t_ms=340
data: {"choices":[{"delta":{"content":"Hello"}}]}

: t_ms=1160
data: {"choices":[{"delta":{"content":" world"}}]}

: t_ms=1190
data: [DONE]

```

载入这份 [示例文件](examples/pause.sse) 后，文本应为 **Hello world**，首段文本出现在 **240 毫秒**，最长间隔 **820 毫秒**，总时长 **1.090 秒**。时钟从首个已记录事件开始，无法推断发出请求到收到首个事件之间的耗时。内置示例使用虚构时间戳。

图中每个竖条代表文字量，按 Unicode 码点计数，用平方根缩放高度。事件过密时同一位置只显示最高的竖条，右侧仍可逐条查看。时间戳不完整或倒序时，整段记录都会切换到模拟时序。程序会忽略 `created` 等创建时间字段。

### 支持的记录

| 输入 | 还原规则 |
| --- | --- |
| 聊天流式片段 | 读取第 0 个候选项的 `delta.content` 或 `text`，支持文本数组 |
| Responses | 读取 `response.output_text.delta`，忽略结尾重复的全文 |
| 内容块 | 读取内容块初始文本和 `content_block_delta` 中的文本 |
| 其他形式 | SSE 纯文本、简单 JSON 增量、带 `done` 标志的 JSONL 消息 |

界面会区分仅有生成停止信号、缺少结束标记、生成提前结束、JSON 损坏和服务端错误。最后一块 SSE 缺少空行时，程序会尝试恢复并给出提示。工具调用参数等字段请在原始事件中查看。原始视图会统一换行符。

`[DONE]`、`response.completed`、`message_stop` 和 `done: true` 等明确的结束标记用于分段。结束事件自带的最后一段增量会保留在当前段。结束后的事件仍在列表中标记为 `afterEnd`，即使最后一段没有结束标记也能导出。重复的空结束标记不会产生新文本段。单独的生成停止原因不会触发分段。

普通 JSONL 里的 `response` 字段按增量追加，最后一行标了 `done: true` 也一样。如果录制程序在最后一行又发了一遍全文，导出时也可能重复。删去重复内容前，请先核对最后一个原始事件和录制程序的格式。

每次处理一份 UTF-8 记录，上限为 **2 MiB、12,000 个事件**。截图、HAR、JSON 数组和整段终端输出需要先转换成 SSE 或每行一个对象的 JSONL。应用直接读取现有记录，数据只留在当前页面内存中。页面不调用模型，也不使用统计脚本、远程字体或本地存储。

### 开发与测试

[用虚构记录反馈回放问题](CONTRIBUTING.zh-CN.md)。指南包含引用编号丢失和时间戳倒退两种复现方法。

仓库根目录可以直接用于 GitHub Pages 静态托管。浏览器与 Node 使用同一份解析器。运行单元测试需要 Node.js 20 或更新版本。

```sh
node --test tests/parser.test.cjs tests/cli.test.cjs tests/report.test.cjs tests/answer.test.cjs
```

可选的离线浏览器测试需要本机安装 Chrome 和 Node 可用的 `playwright` 包。它覆盖中英文、回放控制、文件选择、拖放、UTF-8 下载和 320 至 1440 像素的布局。

```sh
npm install --no-save --package-lock=false playwright
node tests/browser.cjs
```

如果遇到无法正确解析的记录，欢迎提供精简的虚构样例和预期文本。分享前请去除私人内容。

[反馈回放问题](https://github.com/technology1521/stream-tape/issues/new)时，写明示例名称、事件编号和预期时间。请用虚构事件复现，省去真实回复和密钥。

[technology1521](https://github.com/technology1521) · [更多离线工具](https://technology1521.github.io/zh/)

如果手里还有最终用量记录，可以接着[看看表格为什么多算了 9,000 个 token](https://technology1521.github.io/zh/notes/token-math/)。练习用的是合成 JSON 和虚构费率。
