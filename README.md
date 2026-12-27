# DSH Next Prompt（下一句提示）

轻量级 **DeepSeek Harness (DSH)** 上下文下一句提示词预测插件：在 Agent 每轮回复结束时，根据最近几轮精简上下文推断你最可能发送的下一句提示词，以灰色幽灵字（Ghost Text）浮现在空输入框内，按 **`Tab`** 一键填入输入框（绝不自动发送，可继续修改或 `Ctrl+Z` 撤回）。

## 核心特点

- **极致轻量，拒绝臃肿**：客户端打包体积约 `23 KB`，仅 7 项核心设置，不写入 DSH 会话日志，不修改 DSH 核心文件，不读取任何账号凭据。
- **双风格随时切换（`Alt+S`）**：
  - **完整工程版（默认）**：自动补齐目标、涉及文件/范围与验收标准，1～3 句紧凑表达，少走弯路；
  - **精简 1 句话**：像 Codex 原生一样短平快，直击下一步动作。
- **低成本极速推理**：
  - 支持在设置页单独指定一个快速低价模型（如 `workbuddy/deepseek-v4.1-flash`），Host 侧自动将推理深度降为最低/关闭并严格截断输入上下文；
  - 仅在活跃会话每轮回复结束时自动触发一次（浏览历史会话 0 消耗），带同轮内存 LRU 缓存，也可切换为「仅手动 `Alt+P`」。
- **零冲突交互守卫**：仅在输入框聚焦、草稿为空、非中文输入法拼字态且无 `/` `@` 候选菜单打开时响应 `Tab`；按 `Esc` 可安静隐藏当前幽灵字。

## 快捷键一览（仅在空输入框聚焦时生效）

| 快捷键 | 动作 |
| --- | --- |
| `Tab` | 将当前幽灵字一键填入输入框（单步 `Ctrl+Z` 可撤回，绝不自动发送） |
| `Alt + P` | 手动触发预测 / 刷新换一句 |
| `Alt + S` | 在「完整工程版」与「精简 1 句」间切换并即时生成 |
| `Esc` | 隐藏当前预测幽灵字 |

## 本地构建与安装

```bash
npm install
npm run verify   # typecheck + 单元测试 + 构建 lib/index.js 与 lib/client.js
```

使用 DSH CLI 链接到本地桌面端 Profile：

```powershell
& "<DSH_INSTALL_DIR>\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add "link:E:\dsh-plugins\dsh-next-prompt"
```

重启 DeepSeek Harness Desktop 后，打开 **「插件 → 下一句提示」** 即可选择预测专用轻量模型（推荐 Flash 类模型）和默认风格。

## License

[MIT](./LICENSE)
