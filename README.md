# DSH Prompt Tab（下一句提示）

[![GitHub stars](https://img.shields.io/github/stars/jhlbzl/dsh-prompt-tab?style=social)](https://github.com/jhlbzl/dsh-prompt-tab) · [English](./README_EN.md) | 简体中文

轻量级 **DeepSeek Harness (DSH)** 上下文下一句提示词预测插件：在 Agent 每轮回复结束时，根据最近几轮精简上下文推断你最可能发送的下一句提示词，以灰色幽灵字（Ghost Text）浮现在空输入框内，按 **`Tab`** 一键填入输入框（绝不自动发送，可继续修改或 `Ctrl+Z` 撤回）。

## 核心特点

- **极致轻量，拒绝臃肿**：客户端打包体积仅约 `32 KB`（npm 压缩包 `24 KB`），仅 7 项核心设置，不写入 DSH 会话日志，不修改 DSH 核心文件，不读取任何账号凭据。
- **双风格随时切换（`Alt+S`）**：
  - **完整工程版（默认）**：自动补齐目标、涉及文件/范围与验收标准，1～3 句紧凑表达（空框内自然多行完整展示，`Tab` 填入零跳动），少走弯路；
  - **精简 1 句话**：短平快，直击下一步动作。
- **低成本极速推理**：
  - 支持在设置页单独指定一个快速低价模型（如 Flash 类模型），Host 侧自动将推理深度降为最低/关闭并严格截断输入上下文（自动剔除大段代码块、思考过程与 Base64 二进制内容）；
  - 仅在活跃会话每轮回复结束时自动触发一次（浏览历史会话 0 消耗），带同轮内存 LRU 缓存，也可切换为「仅手动 `Alt+P`」；连续按 `Alt+P` 会主动换一个新角度生成。
- **零冲突交互守卫**：仅在输入框聚焦、草稿为空、非中文输入法拼字态且无 `/` `@` 候选菜单打开时响应 `Tab`；兼容 Windows / macOS 热键；按 `Esc` 可安静隐藏当前幽灵字。
- **原生中英双语**：设置页与提示角标自动跟随 DeepSeek Harness 界面语言切换。

## 快捷键一览（仅在空输入框聚焦时生效）

| 快捷键 | 动作 |
| --- | --- |
| `Tab` | 将当前幽灵字一键填入输入框（单步 `Ctrl+Z` 可撤回，绝不自动发送） |
| `Alt + P` | 手动触发预测 / 换一个角度重新生成 |
| `Alt + S` | 在「完整工程版」与「精简 1 句」间切换并即时生成 |
| `Esc` | 隐藏当前预测幽灵字 |

## 安装方式

### 方式 1：通过 DSH 插件管理器安装（推荐）

打开 DeepSeek Harness → **插件** → **添加插件**，输入包名：

```text
@jamesdasd/dsh-prompt-tab
```

### 方式 2：通过 DSH CLI 安装

```bash
dsh plugin --profile desktop add @jamesdasd/dsh-prompt-tab
```

重启 DeepSeek Harness 后，打开 **「插件 → Prompt Tab · 下一句提示」**，即可选择预测专用轻量模型（推荐 Flash 类快速低价模型）与默认风格。

## 本地开发与构建

```bash
git clone https://github.com/jhlbzl/dsh-prompt-tab.git
cd dsh-prompt-tab
npm install
npm run verify   # TypeScript 类型检查 + 单元测试 + 构建 lib/index.js 与 lib/client.js
```

使用本地源码目录挂载调试：

```bash
dsh plugin --profile desktop add "link:$(pwd)"
```

## 隐私与安全说明

- 插件仅在预测触发时于本地 DSH Host 读取当前会话最近几轮可见文本，并调用你在 DSH 内已配置的模型接口。
- 预测结果仅驻留内存（64 条 LRU 缓存，卸载即清），**绝不写入会话日志**，也不向任何第三方服务器上传数据。
- 不读取账号凭据、API Key 或其他插件数据。

## 收录声明

本项目授权 [DSH Plugin](https://dsh-plugin.org/) 收录本仓库，并在该站展示插件信息。

## 支持作者

本插件由个人在课余时间维护，完全免费开源。如果它确实让你的 DSH 体验更顺手，欢迎给仓库点一个免费的 ⭐ **Star**；也欢迎自愿请作者喝杯咖啡支持后续维护：

<details>
<summary>☕ 展开微信赞赏码（请作者喝杯咖啡）</summary>
<p align="center">
  <img src="https://raw.githubusercontent.com/jhlbzl/dsh-prompt-tab/main/assets/sponsor.png" alt="微信赞赏码" width="220" />
</p>
</details>

## License

[MIT](./LICENSE)
