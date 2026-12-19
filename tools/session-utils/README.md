# 给当前 Codex 会话改名

在目标会话启动的 PowerShell 终端里，进入脚本所在目录。先检查当前会话是否可读，这一步不会改名。

```powershell
python -I -B -X utf8 '.\update_chat_title.py' --check
```

看到 `readable` 后，如需改名，把下方的 `整理音频 样例` 换成新标题再运行。

```powershell
python -I -B -X utf8 '.\update_chat_title.py' '整理音频 样例'
```

标题应为单行可打印文本，首尾不要留空白。命令可能保存在终端历史中，请勿填写敏感信息。

## 运行条件

- Windows、Python 3.10 或更高版本，只使用标准库。
- 已运行的本地 Codex 客户端，且 `PATH` 中有可信的 `codex.exe`，支持 `app-server proxy`。脚本只连接该代理，不启动备用服务。
- 终端须继承当前会话的 `CODEX_THREAD_ID`。请勿手工设置或复制标识。仅有 `CODEX_SESSION_ID`、两个标识冲突或代理返回的数据目录与当前环境不一致时，工具都会停止。
- 仅处理非临时、无父会话的 `cli`、`vscode`、`appServer` 来源。若代理还提供非空的 `threadSource` 字段，该字段必须是 `user`。

## 怎样看结果

| 输出 | 含义 |
| --- | --- |
| `readable` | 检查通过，未改名 |
| `skipped` | 跳过临时会话、子任务、审查任务或来源不明的会话 |
| `unchanged` | 已是该标题，未写入 |
| `updated` | 已改名并回读确认 |

脚本只请求当前会话的元数据，不请求对话轮次，不直接操作数据库。每次运行最多提交一次改名。若提示结果未确认，请先在客户端查看标题。要恢复原名，可用原来的标题再运行一次。

仅用模拟代理验证，未接入真实会话。
