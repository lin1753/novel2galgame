<div align="center">

# All Novel Can Be Galgame

**将轻小说与恋爱向 txt 小说一键转化为可玩视觉小说 (Galgame) 的本地 AI 工作台**

WorldBible v2.0 全书一致性记忆 · 纯 TypeScript 状态机管线 · StageCompiler + IR v1.2 · 2D 日式 Galgame 美术管线 · 双运行时导出

[![GitHub stars](https://img.shields.io/github/stars/lin1753/novel2galgame?style=social)](https://github.com/lin1753/novel2galgame)
[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen)](https://github.com/lin1753/novel2galgame/pulls)

[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-blue)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19-61dafb)](https://react.dev/)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A520-green)](https://nodejs.org/)
[![IR](https://img.shields.io/badge/VN_Script_IR-v1.2-2575FC)](packages/ir/src/schema.ts)
[![HuggingFace](https://img.shields.io/badge/%F0%9F%A4%97-Qwen3--8B_SFT-ffbd45)](https://huggingface.co/mikuhhn1239)

**[功能特性](#-功能特性) · [系统架构](#️-系统架构) · [WorldBible v2.0](#-worldbible-v20-全书一致性记忆) · [快速开始](#-快速开始) · [工作台](#-工作台页面) · [文档](#-文档)**

</div>

---

## 📖 简介

长篇小说与日本轻小说塞不进单次 LLM 上下文窗口，直接生成剧本也极易丢失对白或前后画风/称呼漂移。**All Novel Can Be Galgame** 用 **Pass 0 全书建档（WorldBible v2.0）+ 确定性切分/归因 + 状态机导演 + StageCompiler** 解决这一问题：上传 `.txt` 原稿后，自动完成编码修复、分章、角色与地点统一建模、VN 脚本编译与美术生图，最终导出为可游玩的 **Web 剧院**与 **Ren'Py 商业级工程**。

```text
上传 txt 原稿 ──▶ Pass 0 建档 / 章节转译 ──▶ 导演台与美术工坊微调 ──▶ Web 试玩 / Ren'Py 导出
```

它是**叙事转换器**而非自由改写工具：对话保留率 ≥95%，非原文添加 ≤5%，忠实保留原文情节、人物关系与情感基调。

## ✨ 功能特性

- **中/日轻小说专项适配** —— 自动修复 UTF-8 / GB18030 / GBK 编码；支持日系卷话结构（含句号结尾标题与全角数字分节）、`「」`/`『』`/`“”`/`‘’` 引号规范化与动作描写分离
- **命令行一键安装与平滑升级 (`n2g`)** —— 支持 Windows / macOS / Linux 一行脚本安装、单端口生产启动（`n2g start`）与保留本地 `data/` 的快速更新（`n2g update`）
- **WorldBible v2.0 全书一致性记忆** —— 已全面替代重型 Docker / ChromaDB RAG 方案；通过 0-token 预扫描 + Pass 0 云端归并建立项目隔离的角色与地点母表，支持人工锁定与同人异名合并
- **纯 TS 确定性管线 + 断点续跑** —— [chapter-runner.ts](packages/pipeline/src/runner/chapter-runner.ts) 编排单章管线，配合阶段级 SHA256 缓存与磁盘产物重放，崩溃后一键对账恢复
- **StageCompiler + IR v1.2** —— [stage-compiler.ts](packages/pipeline/src/compiler/stage-compiler.ts) 将导演台本编译为 11 种 Step 的 Zod 权威结构，支持 5 级景别、昼夜滤镜、镜头动效与 CC0 BGM 调度
- **2D 日式 Galgame 美术管线** —— 支持横屏背景生成、双轨同脸多表情立绘生成（参考图锁脸 / 2×2 设定图切分），以及纯白背景线稿保护泛洪 + ONNX（`@imgly/background-removal-node`）两级透明抠图
- **三槽位解耦模型路由** —— `textDirector`（主脑导演）、`textFast`（高频解析，可切本地 Qwen3-8B SFT+LoRA）、`imageCloud`（云端生图）独立绑定，启动前支持一键全链路预检
- **轻小说原稿风 ACG 制片工作台** —— 覆盖项目书架、总览与制片台（企划封面与卡司 + 5 步分镜带 + 双栏制片/交付）、Pass 0 圣经、三栏剧本导演台、立绘与背景工坊及亮色柔雾白框剧院试玩

## 🏗️ 系统架构

```mermaid
flowchart LR
    subgraph input["📥 原稿输入"]
        TXT["txt 小说<br/>UTF-8 / GB18030 / GBK"]
    end

    subgraph bible["🧬 Pass 0 记忆底座"]
        WB[("WorldBible v2.0<br/>角色分级 · 外貌锚点 · 标准地点")]
    end

    subgraph pipeline["⚙️ Pure-TS 管线 (@novel2gal/pipeline)"]
        direction LR
        S1["结构分章 L0<br/>卷/话识别"] --> S2["叙事分类 L2<br/>+ 确定性对白切分"]
        S2 --> S3["说话人归因 L2<br/>身份消歧"]
        S3 --> S4["场景切分 L2<br/>地点/时段收敛"]
        S4 --> S5["状态机导演 + StageCompiler<br/>& 视觉提示词生成"]
        S5 --> S6["保真审计 L2<br/>对话保留率/添加率"]
    end

    IR[("VN Script IR v1.2<br/>JSON DSL · Zod Schema<br/>11 种 Step 类型")]

    subgraph runtimes["▶️ 双运行时同源"]
        WEB["Web 剧院试玩<br/>@novel2gal/runtime"]
        RENPY["Ren'Py 工程导出<br/>@novel2gal/export (sakura 主题)"]
    end

    subgraph assets["🎨 美术与音频资产管线"]
        MANIFEST["Asset Manifest"]
        PRODUCER["2D Galgame 生图 & 双轨抠图<br/>@novel2gal/asset"]
        CACHE["SHA256 资产缓存"]
    end

    TXT --> S1
    S1 -->|"Pass 0 预统计/归并"| WB
    WB <-->|"稳定前缀注入 / PendingProposal"| S3
    WB <-->|"标准地点约束"| S4
    S6 --> IR
    IR --> WEB
    IR --> MANIFEST
    IR --> RENPY
    MANIFEST --> PRODUCER --> CACHE --> RENPY
```

**核心设计原则：**

| 原则 | 说明 |
|---|---|
| IR 是唯一中间表示 | 上游 Agent 与导演器只产出 VN Script IR v1.2，运行时与导出器完全解耦 |
| IR v1.2 权威契约 | [schema.ts](packages/ir/src/schema.ts) 定义 11 种 Step Zod Schema |
| WorldBible 项目隔离 | `world_bible.json` 与待审核提案严格按 `projectId` 隔离，杜绝跨书串角 |
| 零重型外部服务依赖 | 仅需 Node.js + pnpm（内置 SQLite 与文件系统），无 Docker / ChromaDB 运维负担 |

## 🧬 WorldBible v2.0 全书一致性记忆

面向百万字长篇与日本轻小说的轻量一致性方案：

1. **Pass 0 全书选角建档**：通过 [prescanner.ts](packages/agents/src/book-casting/prescanner.ts) 进行 0-token 频次与上下文预统计，结合少量云端归并建立统一角色 ID（`protagonist` / `main` / `supporting` / `cameo`）、固定英文外貌锚点及标准地点母表。
2. **稳定前缀注入**：章节级 `narrative_parsing`、`attribution`、`scene_segmentation`、`visual_prompt` 共享稳定 `[WorldBible v2.0]` 设定前缀，保证前章与后章立绘服装、发色瞳色和地点 ID 一致。
3. **人工审核与锁档**：在「角色与世界观」页支持编辑称呼别名、视觉描述、同人异名合并及锁定设定（`lockedByUser`），新出场未收录角色通过 `PendingProposal` 队列受控合入。

## 🧩 VN Script IR v1.2

[packages/ir/src/schema.ts](packages/ir/src/schema.ts) 定义的 11 种 Step 类型：

```typescript
type VNStep =
  | { type: "bg";                backgroundId: string; backgroundLabel?: string; timeOfDay?: "day" | "sunset" | "night"; atmosphere?: "normal" | "flashback" | "rain" | "sunset_glow" }
  | { type: "show";              characterId: string; expression?: string; position?: "left_far" | "left" | "center" | "right" | "right_far"; shotType?: "full_body" | "thigh" | "waist" | "bust" | "closeup"; enterEffect?: "none" | "fade_in" | "slide_in_left" | "slide_in_right" | "bounce"; emphasis?: "normal" | "focus" | "dim" }
  | { type: "hide";              characterId: string }
  | { type: "narration";         text: string }
  | { type: "say";               characterId?: string; displayName?: string; text: string }
  | { type: "thought";           characterId?: string; displayName?: string; text: string }
  | { type: "action";            characterId?: string; characterName?: string; text: string }
  | { type: "scene_description"; participantIds?: string[]; text: string }
  | { type: "pause";             durationMs?: number }
  | { type: "transition";        name?: string | null; cameraEffect?: "none" | "shake_light" | "shake_heavy" | "zoom_in_slow" | "zoom_punch" | "flash_white" | "reset" | null }
  | { type: "bgm";               trackId: "daily" | "warm" | "romantic" | "tense" | "sad" | "mysterious" | "stop"; fadeMs?: number }
```

## 📦 Monorepo 结构

共 12 个工作区包（`apps/` 2 个 + `packages/` 10 个）：

```text
apps/
  api/          Node.js REST API + 队列/配置/导出编排 (Express + SQLite, 端口 3002)
  workbench/    React 19 SPA 制片工作台 (Vite 6 + Tailwind CSS 4 + TanStack Query, 端口 5173)
packages/
  core/         领域模型、状态机类型、接口契约
  ir/           VN Script IR v1.2 Zod Schema（唯一权威定义）
  agents/       L0 结构/预扫描 + 叙事/归因/切分/剧本导演/视觉提示/忠实度审查/一致化实现
  pipeline/     Pure-TS 管线执行器、StageCompiler、SHA256 阶段缓存、证据保留与重放
  providers/    多模型统一适配器 (OpenAI 兼容文本 / 生图 / 视频 / 本地 Ollama & SFT)
  storage/      SQLite 索引库（含 precheck 备份门禁）+ 文件系统产物存储
  asset/        2D Galgame 美术生图、同脸表情集生成、线稿保护泛洪/ONNX 透明抠图
  export/       Ren'Py 商业工程生成器 (ATL 演出 + 樱花浅色主题 GUI)
  runtime/      浏览器 Web 视觉小说播放引擎
  evaluation/   Agent 准确率与回归评测框架
docs/           核心设计原则、v2 架构蓝图与微调模型文档 (见 docs/README.md)
data/           外部 Prompt、评测基准与本地运行数据目录 (运行产物已忽略)
```

## 🚀 快速开始

**前置要求：** Git、Node.js ≥ 20（推荐通过 `n2g` 命令行安装与升级，完整保留本地 `data/` 数据与模型配置）

### 方式一：命令行一键安装与更新（推荐）

**Windows (PowerShell)：**

```powershell
irm https://raw.githubusercontent.com/lin1753/novel2galgame/main/scripts/install.ps1 | iex
```

**macOS / Linux：**

```bash
curl -fsSL https://raw.githubusercontent.com/lin1753/novel2galgame/main/scripts/install.sh | bash
```

安装完成后即可在任意目录使用全局命令 `n2g`：

| 命令 | 说明 |
|---|---|
| `n2g start` | 单端口启动生产模式（API + 工作台）并自动打开 `http://localhost:3002`（支持 `--port` / `--no-open` / `--dev`） |
| `n2g update` | 检查远程更新、安全 `git pull --ff-only` 并重新构建（支持 `--check` 仅检查，保留 `data/` 数据） |
| `n2g doctor` | 一键体检 Node/pnpm、`better-sqlite3` 原生绑定、`app.db` 完整性、模型槽位配置与端口占用 |
| `n2g version` | 查看当前安装版本与 Git 提交哈希 |

### 方式二：源码开发模式

```bash
# 1. 克隆仓库并安装依赖
git clone https://github.com/lin1753/novel2galgame.git
cd novel2galgame
pnpm install

# 2. 启动前后端（方式一：Turborepo 并行启动）
pnpm dev

# 2. 启动（方式二：分端启动便于查看各自日志）
pnpm --filter @novel2gal/api dev         # 后端 API → http://localhost:3002
pnpm --filter @novel2gal/workbench dev   # 前端工作台 → http://localhost:5173
```

打开 `http://localhost:3002`（生产模式）或 `http://localhost:5173`（开发模式）：点击「新建项目」导入 `.txt` 小说 → 前往顶部「模型配置」填入 API Key 并点击「一键全链路预检」→ 进入项目「总览与制片台」点击 **一键制片**。

### 构建与验证命令

```bash
pnpm verify      # 全量 TypeScript 编译 + 19 个 Vitest 测试任务
pnpm smoke:dry   # 无 API 费用管线 3 轮确定性冒烟测试（含缓存命中验证）
```

<details>
<summary><b>🤖 可选：部署本地 SFT + LoRA（Qwen3-8B，零云端文本费率跑前序解析）</b></summary>

```bash
pip install huggingface_hub
python scripts/download-models.py    # 下载基座 + 3 个 LoRA
python scripts/serve-sft.py          # OpenAI 兼容服务 → http://localhost:8000/v1
```

在工作台 `/config` 页将 `textFast` 槽位切换至本地 Ollama / SFT 连接，即可实现「本地高频解析 + 云端主脑导演」混合省流架构。

</details>

## 🖥️ 工作台页面

前端采用「日式轻小说原稿纸 × 动漫分镜制片室」风格，核心 5 步创作闭环路由如下（同时保留兼容旧路径跳转）：

| 路由 | 页面 | 核心能力 |
|---|---|---|
| `/` | 创作项目书架 | 轻小说书脊卡片、进度条、企划创建与清理 |
| `/projects/new` | 导入新作 | `.txt` 拖拽导入、GB18030/UTF-8 自动转码 |
| `/config` | 模型路由配置中心 | 供应商连接池、三槽位自由绑定、纯云端/混搭预设与实时预检 |
| `/projects/:id/overview` | `01` 总览与制片台 | 企划封面与卡司条、5 步分镜带、一键全自动制片、单项补图/导出、章节台账 |
| `/projects/:id/bible` | `02` 角色与世界观 | Pass 0 全书建档、外貌锚点锁定、同人异名合并、标准地点母表 |
| `/projects/:id/director` | `03` 剧本导演台 | 三栏可视化分镜时间线、原文对照、算法诊断、单步属性编辑 |
| `/projects/:id/art` | `04` 立绘与背景工坊 | 背景与角色差分管理、同脸全套表情一键生成、本地图片拖拽替换 |
| `/projects/:id/preview` | `05` 剧院试玩 | 柔雾白框 / 暮色暗框切换、打字机、对白历史、BGM、快捷键试玩 |
| `/projects/:id/tasks` | 任务与耗时日志 | 阶段执行明细、耗时统计与错误信息排查 |

<details>
<summary><b>🔌 API 示例</b></summary>

```bash
# 创建项目并导入小说
curl -X POST http://localhost:3002/projects -H "Content-Type: application/json" -d '{"title":"秒速五厘米"}'
curl -X POST http://localhost:3002/projects/{id}/import -F "file=@novel.txt"

# Pass 0 全书选角与地点建档
curl -X POST http://localhost:3002/projects/{id}/world-bible/run

# 运行单章管线 / 一键全章转译并导出 Ren'Py
curl -X POST http://localhost:3002/projects/{id}/chapters/{chapterId}/run -H "Content-Type: application/json" -d '{}'
curl -X POST http://localhost:3002/projects/{id}/auto-export -H "Content-Type: application/json" -d '{"generateAssets":true}'

# 补全缺失图像 / 单独导出 Ren'Py 工程
curl -X POST http://localhost:3002/projects/{id}/export/generate-assets
curl -X POST http://localhost:3002/projects/{id}/export/renpy
```

</details>

## ☁️ 模型与路由体系

工作台内置开放的供应商连接池，兼容任意 **OpenAI Chat / Image 协议**接口（如 Agnes Cloud、OpenAI、DeepSeek、Moonshot、SiliconFlow、智谱及本地 Ollama / vLLM）：

- **`textDirector`（主脑导演槽）**：负责 Pass 0 归并、剧情导演演出、视觉提示词与保真审查
- **`textFast`（高频解析槽）**：负责单元分类、归因与场景边界切分，支持与主脑共用或切换至本地 Qwen3-8B LoRA 省流
- **`imageCloud`（云端生图槽）**：负责 2D Galgame 横屏背景与立绘/同脸表情差分生成

## 🤖 本地微调模型 (Qwen3-8B SFT + LoRA)

基于 Qwen3-8B-Instruct 微调，提供 3 个专注前序结构化提取的 LoRA 适配器：

| 模型 | 任务 | 指标 |
|---|---|---|
| [qwen3-8b-novel-base-sft](https://huggingface.co/mikuhhn1239/qwen3-8b-novel-base-sft) | 小说叙事风格基座 | — |
| [qwen3-8b-narrative-parsing-lora](https://huggingface.co/mikuhhn1239/qwen3-8b-narrative-parsing-lora) | 叙事单元分类 | 72.8% |
| [qwen3-8b-attribution-assist-lora](https://huggingface.co/mikuhhn1239/qwen3-8b-attribution-assist-lora) | 角色归因 | 86.7% |
| [qwen3-8b-scene-segmentation-lora](https://huggingface.co/mikuhhn1239/qwen3-8b-scene-segmentation-lora) | 场景边界检测 | 30.5% F1 |

**训练硬件:** 8× NVIDIA A800-80GB · **方法:** LoRA r=64 α=128 · **详述:** [model_cards.md](docs/training/model_cards.md) · [TRAINING_LOG.md](docs/training/TRAINING_LOG.md)

## 📊 质量与评测指标

| 模块 | 指标 | 目标 |
|---|---|---|
| Structure | 章节识别 F1 | ≥ 0.95 |
| Narrative Parsing | 宏 F1 | ≥ 0.86 |
| Attribution | 说话人归属准确率 | ≥ 0.87 |
| Scene Segmentation | 边界 F1 | ≥ 0.78 |
| VN Mapping | 对话保留率 / 非原文添加 | ≥ 95% / ≤ 5% |
| Fidelity Review | 严重问题召回率 | ≥ 0.92 |
| 系统稳定性 | 章节完成率 / 预览可用率 | ≥ 85% / ≥ 90% |

## 🗄️ 证据文件与数据库保护

- **DB 启动门禁**：[apps/api/src/index.ts](apps/api/src/index.ts) 启动前通过 `precheckExistingDatabase` 自动做 SQLite `quick_check` 与轮转备份，异常时阻断启动避免静默覆盖。
- **失败证据三层保留**：管线失败时的原始模型响应按 `data/projects/{pid}/logs/` 转储，并由 `pruneEvidenceFiles` 执行「章节成功即清 / 每阶段保留最近 3 份 / 单项目默认 50MB 上限（可通过 `N2G_PROJECT_LOGS_MAX_BYTES` 调整）」。

> ⚠️ **隐私提示**：证据文件含小说原文与模型响应片段，分享日志、截图或提交 issue 之前，请**不要原样粘贴**证据文件内容。

## 🗺️ 路线图

- [x] **Phase 1–10**：7-Agent 主链路、Web 剧院、Ren'Py 导出、全量 ~60 项质量审计修复
- [x] **Phase 11–13**：5 级舞台景别/动效、角色外貌一致性锚点与实弹验收
- [x] **Phase 14 & v2 架构重整**：移除冗余 Docker / ChromaDB RAG / LangGraph 栈，切换纯 TS 管线 Runner、`WorldBible v2.0`、`StageCompiler` 与 **IR v1.2**
- [x] **日本轻小说与美术/工作台升级**：支持 GB18030 与日系引号卷话解析；实现同脸全套表情生成、白衣线稿保护泛洪/ONNX 两级抠图、亮色柔雾白框、以及轻小说原稿纸 × ACG 制片工作台重构
- [ ] **下一阶段**：跨章批量精修体验增强与更多运行时导出目标扩展（HTML5 / Godot）

## 📚 文档

| 文档 | 内容 |
|---|---|
| [docs/plans/architecture-v2-optimization-plan.md](docs/plans/architecture-v2-optimization-plan.md) | v2 架构优化与重整方案 |
| [docs/training/model_cards.md](docs/training/model_cards.md) | Qwen3-8B SFT 与 LoRA 模型卡 |
| [docs/README.md](docs/README.md) | 核心文档索引 |
| [CONTRIBUTING.md](CONTRIBUTING.md) | 贡献指南 |

## 🤝 贡献

欢迎提交 PR 修复问题、完善评测集或改进演出与导出体验，详见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## License

Apache 2.0 — 详见 [LICENSE](LICENSE)
