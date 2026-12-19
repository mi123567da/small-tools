# 音频重连事件回放

用脱敏事件核对两件事。音频低速后，重连是否恢复了数据提交？应用请求退出后，是否有独立记录证明进程已经结束？

脚本只读取显式指定的输入，不联网，不访问设备、进程或系统日志。报告反映记录中的证据，无法判断扬声器是否真的出声。

需要 Python 3.11 或更高版本，只用标准库。单独复制 `replay.py` 即可使用。

## 先试一次

在脚本所在目录打开 PowerShell，粘贴这段命令。时间、编号和样本数均为虚构值。

```powershell
@(
  '{"ts":"2040-01-01T00:00:00Z","src":"demo","n":1,"pid":1,"tag":"begin","ok":true,"gen":7}'
  '{"ts":"2040-01-01T00:00:02.500Z","src":"demo","n":2,"pid":1,"tag":"finish","ok":true,"gen":7,"samples":15000}'
) | python -I -S -B replay.py - --jsonl
```

`C16.qualified_pairs` 应为 `1`。这次提交持续 2.5 秒，平均每秒 6000 个样本。缺少低速、恢复和握手记录，因此 `C16.verified_cycles` 仍为 `0`。

## 使用文件

```powershell
python -I -S -B replay.py "合成 事件.json"
python -I -S -B replay.py "合成 事件.json" --detail
python -I -S -B replay.py "诊断 事件.jsonl" --jsonl
python -I -S -B replay.py "合成 事件.json" --verify "对照 摘要.json"
```

- 文件使用 UTF-8，可带 BOM。将路径换成 `-` 可从标准输入读取。
- 默认向标准输出写 JSON 摘要。`--detail` 输出逐段明细，摘要移至 `C16.summary` 和 `C17.summary`。
- `--verify` 读取指定的同模式报告，比对时忽略排版和对象键顺序。比对完整报告时同时传 `--detail`。脚本不会查找历史文件或自动保存结果。
- 退出码 `0` 表示分析完成且指定的比对通过，`1` 表示报告不一致，`2` 表示参数、文件或事件有误。分析成功时，证据不足的项目仍可能为零。

## 输入格式

标准 JSON 的最小结构为 `{"diag":[],"windows":[]}`，还可提供 `observations` 和 `archive`。`--jsonl` 仅接收每行一个 `diag` 对象，忽略空行。需要系统边界、退出证据或历史资料时请用标准 JSON。

每条 `diag` 记录都要有带时区的 ISO 8601 时间 `ts`、非空来源代号 `src`、来源行号 `n`、进程编号 `pid` 和事件名 `tag`。`n` 和 `pid` 为正整数。时间不可倒退，同一来源行号严格递增，切换来源后不可再回到旧来源。

| 事件 `tag` | 相关字段 |
| --- | --- |
| `start`、`auth`、`helper_stop` | `start` 可带 `version`。`auth.helper` 指向辅助进程，`helper_stop.pid` 标记停止的进程。 |
| `in_use`、`restore` | `attempt` 用于归并重试，可用整数或非空字符串。`restore` 需要布尔值 `ok`。 |
| `slow`、`recover_start`、`recover` | `slow` 需要时长 `ms` 和样本数 `samples`，可带 `rate`。后续事件若带这些值应相符。`recover` 需要 `ok`。 |
| `connect_request`、`0A`、`0B`、`connect`、`interrupt` | 按序请求、发包、收包和连接。`connect` 需要 `ok`。两包之间的中断会使该次握手失效。 |
| `begin`、`finish` | 都需要 `ok`。成功时用相同的非负整数 `gen` 配对。`finish.samples` 缺失时无法确认提交。 |
| `exit_request`、`cleanup`、`shutdown`、`exit` | 用户正常退出时请求可标明 `normal_user_exit: true`。其余三项需要 `ok`。 |

`C16.verified_cycles` 要求同一进程段中有低速、恢复、成功握手和达标提交，且没有端点占用、恢复失败或未选中等冲突。低速判据是持续至少 2500 毫秒且平均速率大于零、低于每秒 6000 个样本。达标提交要求相同的最短时长和每秒至少 6000 个样本。判定使用两个时间戳之间的整数微秒数，提交记录中的 `ms` 和 `approx_rate` 仅为舍入后的显示值。进程切换、重新启动和系统启停边界会分段。

### 退出和历史证据

- `windows` 每项需要 `ts`、`kind`、`id` 和 `rec`。`kind` 可用 `system`、`helper` 或 `lock`。系统事件 12 和 13 用于分段。辅助任务按 129、100、200、201、102 核对，独立任务还需前置事件 119。用 `run` 归并同一次运行，129 提供 `pid`，201 可带返回码 `rc`。辅助任务和独立任务共用记录号空间。
- `observations` 每项需要 `ts`、`role`、`pid`、`start` 和布尔值 `complete`。主进程证据要求 `role` 为 `main`，`start` 与启动时间文本一致。可提供事件 4689 及其 `rec`，或 `kind` 为 `snapshot` 的快照，带 `before`、`seen_before` 和 `same_instance_alive`。`C17.verified` 还要求正常退出请求、清理成功、辅助任务停止及独立任务继续运行。主进程、辅助进程及独立任务的 PID 必须互不相同。应用回执本身不足以确认退出。
- `archive` 用于旧格式，应含四组按 `n` 递增的数组。`slow` 含 `n, pid, tag, ms, samples, rate`，其中 `recover` 需带 `ok`。`connect` 含 `n, pid, ts, ok`。`pairs` 含 `n, begin, pid, ts, ms, samples`。`handshake` 含 `n, tag`，仅接受 `0A` 和 `0B`。旧握手缺少进程证据，单独统计。

## 排错与隐私

JSON 语法错误会标明行列，字段错误会给出类似 `diag[2].pid` 的位置，数组下标从 0 开始。JSONL 还会标出从 1 开始计算的实际行号。遇到坏记录会中止并向标准错误输出原因，不跳过记录拼接前后事件，也不输出部分报告。

输入会整体读入内存。请先将来源、版本、任务和进程标识替换为一致的代号。摘要也可能包含时间、来源和编号，分享前请复核。

运行 `python -I -S -B test_replay.py` 可用合成事件做回归测试。临时输入只在测试脚本旁创建，测试后自动清理。
