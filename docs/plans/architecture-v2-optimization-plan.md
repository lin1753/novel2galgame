# All Novel Can Be Galgame — v2 架构优化完整方案（最终定稿蓝图）

> **状态**：最终定稿待实施（Finalized Blueprint v2.0）  
> **日期**：2026-12-01  
> **基线分支**：`feature/langgraph-unify` @ `649002e`（Phase 14 完成，Legacy 双轨已清理）  
> **依据来源**：全仓前后端与管线源码审计、`M7_` 真实导出产物实证、本地冻结 `Qwen3-8B` SFT/LoRA 模型核查、`samplegame`（《心跳文学部》DDLC）底层资产结构拆解、`docs/research/` 4 份 Galgame 行业调研报告。

---

## 一、产品初心与硬性架构边界

### 1.1 产品核心定位
**All Novel Can Be Galgame** 不是自由续写或剧情魔改工具，也不是重运维的云端 SaaS，而是面向普通 Galgame 爱好者的**轻量级可本地部署视觉小说制作工作台（Narrative-to-VN Converter）**：
- **AI 承担 80% 结构化转译与舞台化重活**：分章、分句、角色归因、场景切分、镜头/站位/表情编排、立绘与背景提示词组装；
- **创作者掌控 20% 审美与节奏**：在本地 Web 工作台审核角色设定圣经、调整画风与分镜、上传/重绘关键美术资产、实时试玩并一键导出可运行的 Ren'Py 工程；
- **忠实度与视听化清洗边界**：严禁篡改原著剧情事实、人物关系、事件顺序与角色台词本意；但**明确允许执行视听化结构清洗**——将中文小说中的对话引导语（如 `“一杯拿铁，谢谢。”她低头对店员说。`）自动剥离为 `action(她低头对店员说。)` + 纯净 `say(一杯拿铁，谢谢。)`，并对超长纯叙述段落按句分屏，提升视觉小说对话框阅读节奏。

### 1.2 算力、模型与基础设施硬约束
1. **文字处理（云端与本地双模自由可选）**：
   - **云端模式**：通过统一 OpenAI 兼容接口接入任意云端 LLM（DeepSeek、通义千问、OpenAI、Agnes 等）；
   - **本地省流模式（冻结权重适配）**：支持项目已有微调模型 `Qwen3-8B-Novel-Base-SFT`（16GB 基座）及 3 个专项 LoRA（`narrative-type-lora`、`attribution-best-lora`、`scene-boundary-lora`，各 682MB，4-bit 量化可运行于 8GB 显存显卡）或本地 Ollama / vLLM。**该组 SFT/LoRA 权重已冻结、不再重新训练**，架构必须从代码协议侧严格适配其训练期 Prompt 与输入输出分布。
2. **图像生成（仅限云端 API，多供应商灵活可选）**：
   - 不引入本地 Stable Diffusion / ComfyUI 等重型 Python 视觉推理包袱；
   - **架构纠偏**：免费云端 Agnes（`agnes-image-2.1-flash`）**仅作为测试阶段的内置默认预设之一**，绝不作为架构唯一前提。系统必须通过统一能力抽象灵活支持 OpenAI（`gpt-image-1`）、SiliconFlow（`FLUX.1-schnell` / `FLUX.1-Kontext` / `SD3.5`）、智谱（`CogView-4`）、Agnes 及任意自定义 OpenAI Images 兼容端点，并按所选模型能力自适应切换立绘一致性策略；
   - 所有图像后处理（`2×2` 表情切分、主体包围盒裁剪、标准 `960×960` 归一化、前景抠图）全部在本地由 Node.js `sharp` 与轻量本地库完成。
3. **零容器轻量运行底座**：
   - 彻底移除外部 Docker ChromaDB 容器依赖与 `@langchain/langgraph` 冗余图封装；
   - 全栈仅依赖 **Node.js ≥ 20 + SQLite + 本地文件系统**（`pnpm install && pnpm dev` 开箱即用；启用本地文字模型时可选启动轻量 `serve-sft.py` 或 Ollama）。

---

## 二、全维度现状审计结论与重构策略定性

### 2.1 前后端重构评估结论（KISS 原则）
- **拒绝推倒重写**：前端 `apps/workbench`（41 个文件约 3,800 LOC，React 19 + Vite 6 + Tailwind 4 + TanStack Query）与后端 `apps/api`（26 个核心文件约 3,500 LOC，Express + SQLite）技术栈现代、体量轻量，推倒重写徒增数周工期而无实质用户收益。
- **执行“三层靶向重构”**：聚焦并彻底重写当前腐化最严重的三个横切层：
  1. **统一能力驱动的多模型接入与配置层**（消除四重脑裂与名称硬编码猜测）；
  2. **全链路 Zod + IR 契约校验与错误处理层**（消除跳过 IR 校验、HTTP 200 假成功与静默吞错）；
  3. **前后端状态收敛与“5 步创作者工作台”界面层**（收拢 10 个碎片化页面，统一实时真图舞台与状态缓存）。

### 2.2 十大结构性病灶清单（源码实证）

| # | 病灶领域 | 源码现场与实证证据 | 严重度 |
|---|---------|-------------------|:---:|
| **1** | **多模型与生图接入层“四重脑裂”** | `@novel2gal/providers` 4 个 ImageProvider 仅挂在孤立路由 `routes/config.ts` / `routes/images.ts`；主干生图硬编码 `packages/asset/src/openai-image-producer.ts`（写死非法尺寸 `1024x576`、硬编码 `response_format: "url"` 致 `gpt-image-1` 400、粗暴拼接 `/v1/images/generations` 破坏智谱 `/api/paas/v4`）；`routes/export.ts:175-198` 漏传 `baseUrl/model` 却硬编码标记 `"agnes-image"`；`routes/config.ts:144` 与 `routes/images.ts:21` 靠猜 Profile 名字前缀路由；`ConfigPage.tsx` 强迫文图共用单 Profile 且 `server.ts:47` 忽略 `modelAssignments`。 | P0 |
| **2** | **一键导出“真图黑洞”** | `apps/api/src/routes/auto-export.ts:441-465` 将生成的 1.3MB 真图写入 `export/<title>/{bg,char}/`，导致 Ren'Py 实际读取的 `export/<title>/game/images/` 仅剩 1.4KB~8.5KB 色块占位图且非 `default` 表情全缺，Web 目录 `projects/<id>/assets/images/` 为空。 | P0 |
| **3** | **API 边界零校验与静默吞错** | `PropertiesPanel.tsx:38-46` 退化回旧版 8 种 Step（缺 `action`、`scene_description` 及演化属性）；`routes/scenes.ts:50-81` `PUT /script` 未调用 `@novel2gal/ir` 的 `validateIR` 直接落盘；`routes/config.ts:35-45` `POST /config/profiles` 零 Zod 校验；`ProjectOverviewPage.tsx:117` `{ maxChapters: Infinity }` 经 JSON 序列化变成 `null` 且漏传 `generateAssets: true`；`routes/assets.ts:253` 与 `routes/export.ts:224` 报错仍返回 HTTP 200；`AssetsPage.tsx:67-128` 改 Prompt 不透传后端；`ConfigPage.tsx` 7 处硬编码 `http://localhost:3002`。 | P0 |
| **4** | **前端导航碎片化、双预览割裂与样式断链** | `ProjectSidebar.tsx` 平铺 10 个入口（`ScenesPage`/`VNScriptPage`/`EditorPage` 三页重复查看剧本，`VisualPromptPage`/`AssetsPage` 割裂）；`ScenePreview.tsx:70-83` 用粉色方块代替真图；`PreviewPage.tsx:296-306` 缺图时立绘彻底隐形；`EditorPage`（`['script', sceneId]`）与 `PreviewPage`（`['script', projectId, sceneId]`）Query Key 分裂；`autoExportStore.ts` 复制两套分歧 SSE 逻辑；`SakuraParticles.tsx` 引用缺失 `@keyframes sakura-fall`、`RagInspectorPage.tsx` 引用未定义的 `to-sakura-dark`、`TasksPage.tsx` 亮色背景使用 `text-yellow-400` 看不清。 | P1 |
| **5** | **立绘跨表情换脸、几何失调与画风互搏** | 无闭合表情致 `M7_` 单角色膨胀 ~60 张 PNG 且独立抽卡换脸；`visual-prompt-agent.ts:28-37` 默认模板写死 `"Hyper-realistic commercial 3D CG / cinematic photography"` 与 2D 背景/立绘互搏；`alpha-processor.ts` `RGB >= 240` 漫水填充吃穿白衬衫；`templates.ts:16-63` 写死 `textbox_height = 278` + `xysize(300, 400)` 导致对话框遮挡立绘大半截。 | P0 |
| **6** | **背景自由造词爆炸、透视不当与昼夜颠倒** | `vn-mapping` 每 5 单元造新 `backgroundId` 致同一岗亭裂变 10+ ID；`renpy-builder.ts:224-230` 子串模糊匹配使 `street_night` 错配 `city_street_day` 白天提示词；背景缺 1.5m 平视前景留白构图约束。 | P0 |
| **7** | **向量 RAG 管角色库错配** | 实测 3 本小说全书角色仅 7~22 人（全量目录 ~1.5k tokens），Top-3 向量截断反而造成跨章失忆；`chapter-nodes.ts:222` 漏传 `characterId` 致主角分裂 6 个 ID；正则切块污染人设文本。 | P0 |
| **8** | **500 字回抄微切片 + `BATCH_SIZE = 5` 盲切编导** | 单章 3,000 字串行发起 50+ 次请求，频撞 429 与 JSON 引号转义崩溃；批次间无舞台状态传递；角色台词混入“她说”引导语。 | P1 |
| **9** | **调研演出规范“知行脱节”** | `schema.ts:71` 漏写 `cameraEffect: "reset"` 且 `templates.ts` 无复位变换，触发一次推镜全书卡死；`bust/closeup` 以脚底原点放大 1.5 倍把头部顶出画面外；让 LLM 每句手动输出 `show focus/dim` 浪费 Token 且双人抢焦；缺乏昼夜立绘染调与心声/回忆演出。 | P1 |
| **10** | **本地冻结 SFT/LoRA 三处断路** | `routes/projects.ts:467` 创建 `PipelineTaskQueue` 漏传 `agentModels`；请求未映射精确 adapter 名 `"narrative"|"attribution"|"scene"`；`scripts/serve-sft.py` 每次磁盘重载 682MB 而未内存常驻 `set_adapter()`，且长 Prompt 偏离冻结训练集分布。 | P1 |

---

## 三、目标系统架构全景（Architecture v2.0）

### 3.1 全链路架构蓝图

```mermaid
flowchart TB
    subgraph CFG["1. 统一能力配置与预检中心"]
        CONN["供应商连接池 (OpenAI/DeepSeek/本地SFT/SiliconFlow/智谱/Agnes/自定义)"]
        SLOTS["三大独立槽位 (textDirector / textFast / imageCloud)"]
        PRE["Preflight 预检门禁 (JSON Schema 连通测试 + LoRA 就绪校验 + 测试生图)"]
        CONN --> SLOTS --> PRE
    end

    subgraph P0["2. Pass 0 全书选角与世界圣经"]
        TXT["小说原文 .txt (GBK/UTF-8 清洗 + 分章)"]
        STAT["0 Token 预统计 (称谓词频 + 共现分析)"]
        CAST["Book Casting Agent (1~3 次云端归并)"]
        BIBLE["WorldBible v2.0 (world_bible.json: 四级角色表 + 标准地点母表)"]
        TXT --> STAT --> CAST --> BIBLE
    end

    subgraph PIPE["3. 轻量章节管线与确定性舞台编译器"]
        SPLIT["Step 1: 确定性分句清洗器 (0 Token 剥离引导语 + 长旁白分屏)"]
        ROUTE{"textFast 槽位路由"}
        CLOUD["Step 2A: 云端 2500 字滑窗索引 (不回抄原文)"]
        LORA["Step 2B: 冻结本地 LoRA 精确适配 (narrative / attribution / scene)"]
        DIR["Step 3: 整场景有状态导演 (8 表情枚举 + 标准地点 + 心理站位)"]
        COMP["Step 4: StageCompiler 确定性编译器 (自动聚焦/镜头复位/环境光/BGM)"]
        BIBLE --> SPLIT --> ROUTE
        ROUTE -->|"云端模型"| CLOUD --> DIR
        ROUTE -->|"本地 SFT+LoRA"| LORA --> DIR
        DIR --> COMP
    end

    subgraph VIS["4. 能力自适应视觉资产与双端交付"]
        IR["VN Script IR v1.2 (补齐 reset + timeOfDay + atmosphere + bgm)"]
        ADAPT{"imageCloud 能力路由"}
        TRACK_A["轨道 A: 参考图微调 + 颈下躯干锁定 (gpt-image-1 / Kontext)"]
        TRACK_B["轨道 B: 2x2 同源表情设定图 + sharp 裁切 (Agnes / Schnell / CogView)"]
        NORM["三级透明抠图 (原生Alpha / ONNX分割) + DDLC 960x960 贴底归一化"]
        OUT_W["Web 5步创作者工作台 (Director / Art / 共享 VNStageCanvas)"]
        OUT_R["Ren'Py 工程导出 (game/images 同步 + ATL 演化 + 自绘 GUI + BGM)"]
        COMP --> IR --> ADAPT
        ADAPT -->|"supportsImageEditRef=true"| TRACK_A --> NORM
        ADAPT -->|"txt2img_only"| TRACK_B --> NORM
        NORM --> OUT_W
        NORM --> OUT_R
        IR --> OUT_W
        IR --> OUT_R
    end
```

### 3.2 重构前后核心指标对比

| 指标维度 | Phase 14 现状 | v2.0 目标架构 |
|---------|--------------|-------------|
| **外部服务依赖** | Node + SQLite + Docker ChromaDB + LangGraph 0.2.74 | **仅 Node ≥ 20 + SQLite**（零容器；本地 SFT 按需可选） |
| **多模型接入自由度** | 靠 Profile 名猜供应商、文图强绑、主干硬编码 `OpenAIImageProducer` | **连接池 + 三槽位独立配置**，全供应商基于统一能力元数据调度 |
| **3,000 字单章 LLM 调用** | **50+ 次**（微切片 + 回抄易崩溃） | **云端档 4~6 次**；**云+端混合档云端仅 3~4 次**（其余本地 0 Token） |
| **角色与背景一致性** | 主角分裂 6 ID，单角色 ~60 表情换脸，地点裂变且昼夜颠倒 | **Pass 0 全局唯一 ID + 8 表情自适应双轨一致 + 标准地点/时段精确查表** |
| **立绘几何与透明画质** | 全身缩成一团、RGB≥240 抠穿白衬衫、对话框占屏 40% | **DDLC 标准 `960×960` 七分身贴底对齐 + 原生/ONNX 净边透明** |
| **镜头/焦点/演出可靠性** | 推镜永久卡死、特写削头、双人抢焦、全程无 BGM | **引擎自动焦点轮转 + 镜头自动复位 + 锁脸特写 + 昼夜染调 + 循环 BGM** |
| **前端工作流复杂度** | 10 个平级碎片页、假色块预览、报错静默吞掉 | **5 步创作者工作台 + 全局 Toast + 共享真图舞台 + 本地传图替换** |

---

## 四、六大核心子系统详细技术方案

### 4.1 统一能力驱动的多模型接入层与预检门禁

#### 1. 连接池与三大独立功能槽位（Connections + Role Slots）
废除通过 `profileName.startsWith(...)` 猜测协议的实现，拆分为“供应商连接池”与“功能槽位绑定”两层模型（支持全局默认 + 项目级覆盖）：

```typescript
export type ProviderKind =
  | "openai-compatible"   // 任意云端 OpenAI 兼容文本源 (DeepSeek/Qwen/OpenAI/Agnes 等)
  | "local-sft"           // 本地 serve-sft.py (Qwen3-8B-SFT + 3 LoRA)
  | "ollama"              // 本地 Ollama / vLLM
  | "openai-image"        // OpenAI Images API (gpt-image-1 等，支持参考图编辑与原生透明)
  | "siliconflow-image"   // SiliconFlow (FLUX.1-schnell / FLUX.1-Kontext / SD3.5)
  | "zhipu-image"         // 智谱 CogView-4
  | "agnes-image"         // Agnes 测试生图源 (内置测试预设之一)
  | "custom-image";       // 自定义 OpenAI Images 兼容生图端点

export interface ProviderConnection {
  id: string;
  name: string;
  category: "text" | "image";
  providerKind: ProviderKind;
  baseUrl: string;
  apiKey?: string;        // 本地源可留空
  defaultModel: string;
  enabled: boolean;
}

export interface RoleSlotAssignments {
  textDirector: { connectionId: string; model: string }; // 主脑导演槽：Pass 0/VN Mapping/Visual Prompt/Fidelity
  textFast:     { connectionId: string; model: string }; // 高频解析槽：Narrative/Attribution/Segmentation (可选本地 SFT)
  imageCloud:   { connectionId: string; model: string }; // 云端生图槽：立绘/背景生成 (仅云端)
}
```

**三大算力快捷预设（工作台一键填充，也可任意自定义混搭）**：

| 预设档位 | `textDirector`（主脑导演） | `textFast`（高频解析） | `imageCloud`（云端生图） |
|---------|--------------------------|---------------------|----------------------|
| **1. 纯云端零门槛档** | 用户选定云端大模型 | 复用同一云端大模型 | 任选云端生图源（测试期预设 Agnes，可随时切换 OpenAI/SiliconFlow/智谱） |
| **2. 云+端混合省流档（推荐）** | 云端大模型（仅 Pass 0 与整场景导演，每章 3~5 次） | **本地冻结 `local-sft` (`narrative` / `attribution`)** | 任选云端生图源 |
| **3. 纯本地剧本草稿档** | 本地 `qwen3-8b-sft` / Ollama（先离线调通剧本） | **本地冻结 `local-sft` (`narrative` / `attribution` / `scene`)** | 定稿后按需触发云端生图 |

#### 2. 单一 `ImageProvider` 能力元数据与 `AssetGenerationService`
- 删除 `packages/asset/src/openai-image-producer.ts` 中的裸 `fetch` 与硬编码逻辑，删除 `assets.ts` / `export.ts` / `auto-export.ts` 中重复的清单构建与生图代码；
- 全系统生图与配置测试统一通过 `@novel2gal/providers` 工厂实例化的 `ImageProvider` → 注入唯一业务服务 `AssetGenerationService`；
- 每个 `ImageProvider` 必须声明能力描述符 `ImageProviderCapabilities`：

```typescript
export interface ImageProviderCapabilities {
  /** 业务长宽比自动映射到该供应商合法像素尺寸，根除 1024x576 非法参数 */
  aspectRatios: {
    landscape_16_9: string; // e.g. OpenAI "1536x1024", SiliconFlow "1344x768", Agnes "1024x768"
    portrait_3_4: string;   // e.g. OpenAI "1024x1536", Agnes "768x1024"
    square_1_1: string;     // e.g. "1024x1024"
  };
  supportsTransparentBg: boolean; // gpt-image-1 为 true，原生产出 RGBA
  supportsImageEditRef: boolean;  // gpt-image-1 / FLUX.1-Kontext 为 true，支持锚点图编辑表情
  supportsSeed: boolean;          // 是否支持固定 seed 参数
  responseFormat: "b64_json" | "url" | "auto"; // gpt-image-1 不允许传 response_format="url"
}
```

#### 3. 运行前预检门禁（Preflight Gate）
- **文本槽预检**：发送最小 JSON Schema 结构化探针，校验连通性、鉴权与有效 JSON 输出；当 `textFast` 指向 `local-sft` 时，额外请求 `/v1/models` 校验 `narrative`、`attribution`、`scene` 三个 LoRA Adapter 是否就绪；
- **生图槽预检**：按该连接声明的 `square_1_1` 合法尺寸生成 1 张极简小图并校验响应解码；
- **执行拦截**：启动章节流水线或一键导出前运行轻量预检，若槽位缺失、Key 为空或端口不可达，立即以可读中文错误拦截并高亮跳转到对应配置项。

---

### 4.2 前后端契约加固与“5 步创作者工作台”界面重塑

#### 1. 后端契约与存储收敛
- **全路由 Zod 输入校验**：为 `config`、`projects`、`chapters`、`scenes`、`assets`、`auto-export` 全部请求体补齐 Zod 校验中间件。`PUT /projects/:id/scenes/:sceneId/script` 强制执行 `@novel2gal/ir` 的 `validateIR`，严禁未校验 JSON 落盘。
- **消除“HTTP 200 假成功”**：`routes/assets.ts`、`routes/export.ts` 与全局异常处理统一返回 `{ code, error, details }` 及准确 4xx/5xx 状态码。
- **磁盘单源与 `reindex` 恢复**：所有剧本、圣经、资产以 `data/projects/<projectId>/` 磁盘文件为唯一真源；后端启动及项目导入执行轻量对账，新增幂等接口 `POST /projects/reindex`，在 SQLite 损坏或状态卡死时从磁盘产物无损重建索引与完成计数。

#### 2. 前端工程清债
- **统一 API 客户端**：彻底清除 [ConfigPage.tsx](file:///d:/Project/novel2glagame/apps/workbench/src/pages/ConfigPage.tsx) 中 7 处硬编码 `http://localhost:3002`，全站请求走 `services/api.ts` + `/api` Vite 代理（代理超时提升至 1800s），接入全局非阻塞中文 Toast 错误弹窗；
- **统一状态与缓存**：新建 `apps/workbench/src/lib/queryKeys.ts` 统一 `project / chapters / scenes / script / visualPrompt / bible / manifest` 缓存键（消灭 `EditorPage` 与 `PreviewPage` 键名不一致问题）；合并 `autoExportStore.ts` 中重复的 SSE `onmessage` 处理器，任务终态时自动失效并刷新全套关联缓存；
- **修复阻断与视觉细节 Bug**：
  - 修复 `ProjectOverviewPage` `maxChapters: Infinity` 序列化成 `null` 及未显式传递 `generateAssets` 开关的缺陷；
  - 在 `index.css` 中补齐 `@keyframes sakura-fall` 与缺失色彩变量（替代原 `RagInspectorPage` 中的未定义 `to-sakura-dark`），修正 `TasksPage` 在 `#FFFAF6` 暖白底上的深色高对比度状态文字（`text-amber-700` / `text-emerald-700` / `text-rose-700`）。

#### 3. 前端信息架构重塑（10 页收敛为“5 步创作者工作台”）
保留暖樱花白（Warm Sakura Studio）温和视觉基调，将项目内 10 个零散菜单整合为符合创作直觉的 **5 个核心工作区**（加上折叠的任务耗时日志）：

```
顶栏 TopBar: [返回列表] / 《小说标题》 | [模型胶囊: 主脑 · 解析 · 生图 (点击快切/预检)] | [后台任务悬浮进度]
├── 1. 总览与导出 (Overview & Export) —— 四步向导进度、批处理控制台、显式生图开关、失败重试、一键导出 Ren'Py
├── 2. 角色与世界观 (World Bible)     —— 四级角色设定卡 (别名合并/外貌Tag锁定/立绘预览) + 标准地点母表 (昼/暮/夜)
├── 3. 剧本导演台 (Director Studio)   —— [三合一] 章节场景树 + 共享真图舞台 <VNStageCanvas /> + 全量 IR 编辑面板 + 原文对照
├── 4. 立绘与背景工坊 (Art Studio)    —— [二合一] 锚点/8表情宫格 + 背景昼夜画廊 + Prompt改词直出 + 透明棋盘格对比 + 本地传图替换
└── 5. 剧院试玩 (Theater Preview)     —— 共享 <VNStageCanvas /> 纯正播放器 (悬浮文本框/说话弹跳/自动与快进/历史对白/全屏)
    └─ (底部折叠入口: 任务与模型耗时日志 Tasks)
```

**关键交互细节**：
1. **配置中心重构（`ConfigPage.tsx`）**：上半部分为“三大功能槽位选择卡片 + 算力档位一键预设 + 实时预检”，下半部分为“供应商连接池管理”。
2. **统一 `<VNStageCanvas />` 舞台组件**：在“剧本导演台”与“剧院试玩”间共享同一个 `16:9` 真图渲染舞台，彻底淘汰 `ScenePreview.tsx` 的粉色方块；**缺图时不再隐藏 DOM 导致角色隐身**，而是展示带角色名与目标表情的优雅半透明剪影占位卡片。
3. **完整的 `PropertiesPanel`**：支持 IR v1.1/v1.2 全部 Step 类型（补齐 `action`、`scene_description`、`bgm` 及 `shotType`、`enterEffect`、`cameraEffect`），切换 Step 类型时基于 Schema 构建干净默认对象，不残留旧字段。
4. **美术工坊“AI 生成 + 本地拖图替换”双模式**：所有立绘/背景卡片修改 Prompt 后直接保存并透传重绘接口；同时支持拖入本地 PNG/JPG 图片替换，后端自动执行尺寸归一化与抠图，极大方便普通爱好者二次加工。
5. **高级诊断抽屉**：原 `叙事解析 / 归因 JSON` 详情收纳进导演台右上角“算法诊断抽屉”，不打扰日常创作体验同时保留全链路排障能力。

---

### 4.3 轻量编排与 Pass 0 全书设定圣经（`WorldBible` & `LocationRegistry`）

#### 1. 编排瘦身（纯 TS  Runner + 去 ChromaDB）
- 保留并复用成熟稳健的 `packages/pipeline/src/stages/`（`withStageCache`、`STAGE_VERSIONS`、`Semaphore(3)`、`run-manifest`、`raw-evidence`、`AbortSignal`、`ChapterWatchdog`）；
- 用直观的 `packages/pipeline/src/runner/chapter-runner.ts`（约 150 行）替代臃肿的图状态机包装层，移除 `@langchain/langgraph*` 与 `checkpoints.db`；
- 彻底下线 ChromaDB 外部容器与 `bge-small-zh` 向量写入；全书角色/地点统一由结构化 `world_bible.json` 内存/磁盘查表供给（若未来需跨百章关键词检索，采用内置 SQLite FTS5）。

#### 2. `WorldBible` v2.0 数据契约
导入 `.txt` 完成 L0 分章后、运行章节流水线前，执行一次 **`runBookCastingStage`** 生成 `data/projects/<projectId>/world_bible.json`：

```typescript
export type CharacterRoleTier = "protagonist" | "main" | "supporting" | "cameo";
export type AgeGroup = "child" | "teen" | "young_adult" | "middle_aged" | "elderly";
export type CanonicalExpression =
  | "neutral" | "happy" | "shy" | "angry"
  | "sad" | "surprised" | "serious" | "worried";
export type TimeOfDay = "day" | "sunset" | "night";

export interface CharacterBibleEntry {
  characterId: string;            // 全局唯一规范 ID，如 "char_dingchi"
  canonicalName: string;          // 规范中文名，如 "丁池"
  aliases: string[];              // 全书别名与早期未具名代称，如 ["狐狸眼女人", "宋小姐"]
  roleTier: CharacterRoleTier;    // protagonist/main=全套差分, supporting=单张neutral, cameo=0立绘
  gender: "female" | "male";      // 必填明确性别
  ageGroup: AgeGroup;             // 必填年龄段，消除 "young woman ... older woman" 冲突
  personaSummary: string;         // 一句话性格与核心关系
  /** cameo 之外的角色必填具体英文视觉特征，严禁 "No specific clothing..." 空话 */
  visualSpec?: {
    hair: string;                 // e.g. "short messy black hair with slight bangs"
    eyes: string;                 // 经 CHINESE_IDIOM_PROMPT_MAP 转译的眼型与瞳色
    faceAndBuild: string;         // 脸型、肤色、体型气质
    defaultOutfit: string;        // 全书常服锁死（原文未提及时按身份时代合理补全锁定）
  };
}

export interface LocationBibleEntry {
  locationId: string;             // 标准英文蛇形 ID，如 "police_booth"
  canonicalName: string;          // 标准中文名，如 "街角治安岗亭"
  supportedTimes: TimeOfDay[];    // 支持时段枚举
  visualDescription: string;      // 不含人物与特定时刻光线的 2D 空间环境描述
}

export interface WorldBible {
  version: "2.0";
  projectId: string;
  genre: "modern" | "school" | "ancient" | "xianxia";
  artStyleKey: "modern-2d-galgame" | "school-2d-galgame" | "ancient-2d-galgame";
  characters: Record<string, CharacterBibleEntry>;
  locations: Record<string, LocationBibleEntry>;
  lockedByUser?: boolean;         // 用户在工作台手工确认微调后置 true
  updatedAt: string;
}
```

**Pass 0 两步低成本建档法**：
1. **0 Token 代码预统计**：扫描全书提取引号周边说话称谓频次、角色共现图谱及各章首尾高发地点名词；
2. **1~3 次云端全局归并**：打通早期未具名代称与后续真名（不再把第一章的“神秘女人”拆成独立角色），完成四级 `roleTier` 划分、锁定所有立绘角色具体穿搭，并建立 8~20 个全书复用标准 `locations`。用户可在工作台“角色与世界观”页微调锁定。

---

### 4.4 确定性分句清洗、冻结本地 LoRA 复活与整场景有状态导演

#### Step 1：确定性分句与视听清洗器 `dialogue-splitter.ts`（0 Token）
- 使用中文引号配对栈切分对白、思考与叙述，分配稳定 `unitId`（`u_0000`, `u_0001`...）；
- **引导语剥离**：识别 `“台词。”她低头小声说。` 或 `“A，”他顿了顿，“B。”`，拆为独立 `action` 单元 + 纯净 `dialogue` 单元，保留原文偏移追溯；
- **长旁白分屏**：对 >65 字纯叙述段按句号/分号/感叹号拆为 30~60 字适读块；
- **规则预归因（0 Token）**：当引导语明确出现唯一匹配的 `WorldBible` 角色或别名时直接锁定 `speakerId`。

#### Step 2A：云端 2500 字语义滑窗联合索引协议（单章 1~2 次调用）
将 `WorldBible` 紧凑目录（作为稳定前缀以触发 KV Cache）连同编号单元列表送入 `textDirector` / 云端 `textFast`。**禁止在 JSON 中回抄小说原文**，仅输出 `{ id, type, speakerId, actorId, emotion }` 及连续 `scenes` 边界（关联标准 `locationId` 与 `timeOfDay`），彻底消灭 JSON 引号转义崩溃。

#### Step 2B：本地冻结 SFT/LoRA 精确协议适配（零重训满血复活）
严格适配 `xl/data/datasets/training/` 中的原始训练格式，修复全部 3 处断点：
1. **升级 `scripts/serve-sft.py` 内存常驻热切换**：
   - 启动加载 4-bit 量化 `Qwen3-8B-Novel-Base-SFT` 后，顺序使用 `PeftModel.from_pretrained(..., adapter_name="narrative")`、`load_adapter(..., adapter_name="attribution")`、`load_adapter(..., adapter_name="scene")` 一次性驻留显存；
   - 请求到来时执行 `model.set_adapter(req.model)`（`< 1ms` 切换）；请求裸基座时调用 `model.disable_adapter()`；
2. **逐字对齐三条冻结 System Prompt（`packages/agents/src/local-sft/`）**：
   - **`narrative` LoRA（`model="narrative"`）**：保留原训 System Prompt，输入前将 `“”` 统一替换为 `「」`，解析 `{"labels": [{"unit_id": "1", "type": "..."}]}`；
   - **`attribution` LoRA（`model="attribution"`）**：仅对规则未决对白调用，按 `候选角色：\n- 角色A\n- 角色B` + 前后 3 句上下文 + `【目标对话】` 组装输入，解析 `best_candidate` 后映射回规范 `characterId`；
   - **`scene` LoRA（`model="scene"`，纯本地草稿档启用）**：使用 `场景边界检测。仅输出 {"boundaries":[N]}`，并叠加“最小场景单元数 ≥ 6”合并守卫，避免 8B 模型过度碎切；
3. **打通调度传参**：修复 `routes/projects.ts` 与 `routes/auto-export.ts` 将完整 `RoleSlotAssignments` 传入 `PipelineTaskQueue` 并纳入 `stage-cache` 缓存键。

#### Step 3：整场景有状态导演 Agent + 保真度规则对齐
- 废除 `BATCH_SIZE = 5` 盲切，以完整单个 Scene（8~35 个单元）为单位一次送入 `textDirector`；
- 强制锁定 `expression ∈ CanonicalExpression`（8 选 1）与 `backgroundId ∈ LocationBibleEntry`；
- **职责边界专注高阶导演**：借鉴丸户史明《白色相簿 2》空间心理调度法则，导演只需决定**心理站位距离**（亲密 `left + center`、对峙疏离 `left_far + right_far`、走近位移 `left_far -> left`）、**微表情迟滞**（如 `show(surprised) -> pause(800) -> say`）与**关键节点运镜**（日常对话保持平稳 `waist`，单场景 `cameraEffect` ≤ 2 次）。**禁止 LLM 每句手动输出冗余 `show emphasis="focus/dim"`**；
- 同步更新 `Fidelity Review` 规则：合法的引导语剥离与长旁白句级分屏判定为保真通过，严查核心剧情遗漏、台词擅自改写与人物归因张冠李戴。

---

### 4.5 能力自适应视觉资产管线与商业级几何标准（吸收 DDLC 实测参数）

#### 1. 单一资产真源与精确查表
- 全系统唯一图片落盘路径固定为 `data/projects/<projectId>/assets/images/{bg,char}/`，配对索引固定为 `data/projects/<projectId>/assets/manifest.json`；
- 彻底废除 `renpy-builder.ts:224-230` 的子串模糊匹配，改为基于 `WorldBible` 的 `locationId + timeOfDay` 精确查表；Ren'Py 导出直接增量同步项目资产真源至 `export/<title>/game/images/`。

#### 2. 全书统一 2D Galgame 画风锁与平视舞台背景
- 全面重写 `packages/agents/src/visual-prompt/visual-prompt-agent.ts` 中的 `STYLE_TEMPLATES`，现代都市、校园、古风均统一锚定 **2D 视觉小说插画与赛璐璐光影**，彻底清除 `"Hyper-realistic 3D CG"` 与 `"cinematic photography"` 污染词；
- 背景强制 `16:9`（导出 `1280×720` 或 `1920×1080`）平视舞台构图：`eye-level 1.5m camera, flat horizontal horizon, unobstructed foreground floor space for standing sprites, strictly no people`，并结合 `timeOfDay`（`day / sunset / night`）生成一致空间结构的光影变体。

#### 3. 立绘身份一致性双轨自适应策略（按 `imageCloud` 能力自动切换）
| 人物分级 `roleTier` | 生图配额与策略 |
|---|---|
| `cameo`（路人） | **0 张立绘**（舞台不站位，仅对话框展示名字） |
| `supporting`（次要配角） | **1 张 `neutral` 七分身标准立绘** |
| `protagonist` / `main` | **按所选生图模型能力自动择优走轨道 A 或轨道 B**（覆盖 4~8 标准表情） |

- **轨道 A — 参考图微调 + 躯干锁死轨**（当 `capabilities.supportsImageEditRef === true`，如 `gpt-image-1`、`FLUX.1-Kontext`）：
  1. 依据 `WorldBible.visualSpec` 先生成 1 张全分辨率 `neutral.png` 锚点基准立绘；
  2. 其余所需表情全部以 `neutral.png` 为参考输入调用编辑接口微调面部神态；
  3. **吸收 DDLC 分层精髓**：通过人脸检测/头部比例区域划分，仅替换 `y: 0..38%` 的头部/神态层并边缘羽化融合，颈部以下躯干、双手与服饰像素 **100% 直接复用 `neutral.png`**，从物理层面根除“笑一下换条领带”。
- **轨道 B — 同画布 `2×2` 表情设定图 + `sharp` 自动切分轨**（当模型仅为 `txt2img`，如测试期 Agnes、`FLUX.1-schnell`、智谱 `CogView-4`）：
  1. 利用同一画布全局 Self-Attention 天然锁死脸型、发型与衣着的特性，单次请求生成 `1024×1024` **`2×2` 四格角色设定图**（第 1 张：`neutral / happy / sad / angry`；按需第 2 张：`shy / surprised / serious / worried`；若 `supportsSeed` 为 true 则锁定同角色 `seed`）；
  2. 本地 `sharp` 按四象限裁切去边，校验每个象限非空前景占比，若有裁切粘连或空白象限自动降级单图补生回退。

#### 4. 三级透明抠图策略 + DDLC 黄金标准 `960×960` 几何归一化
- **三级透明通道引擎**（彻底淘汰吃穿白衬衫的 `RGB >= 240` 泛洪算法）：
  1. `supportsTransparentBg === true`（如 `gpt-image-1` `background: "transparent"`）：直接启用模型原生 Alpha 透明通道，零后处理损失；
  2. 常规纯白底云端生图：主路径使用本地轻量 ONNX 语义前景分割（`@imgly/background-removal-node`），精准分离人物轮廓并完整保留白衬衫、眼白与发丝边缘；
  3. 平滑 Alpha 边缘去白边收缩（1px Feather/Matte）与异常兜底。
- **DDLC `960×960` 自动构图归一化器（Auto-Framing Normalizer）**：
  - 生图构图提示词统一为七分身标准立绘：`thigh-up cowboy shot, standing straight, facing viewer, ample headroom at top, legs extending cleanly to bottom edge`；
  - 抠图后本地 `sharp` 自动扫描 Alpha 通道非透明像素 Bounding Box → 去除左右多余透明边 → 按 **头顶留白约 `7%`（`y ≈ 66px`）、下摆大腿处严格贴死画布底边（`y = 960px` bottom-bleed）** 等比缩放居中重采样至标准 **`960×960` 32-bit RGBA PNG**。实机投放至舞台 `yalign 1.0` 时，人物身高整齐划一，下摆恰由底部对话框自然承托，彻底根治半身悬空。

---

### 4.6 商业级舞台演出引擎、IR v1.2 听觉与精致 Ren'Py 导出

#### 1. VN Script IR v1.2 增量扩展（100% 向后兼容 v1.1）
- `TransitionStep.cameraEffect` 正式补齐 `"reset"` 枚举；
- `BgStep` 增补可选字段 `timeOfDay?: "day" | "sunset" | "night"` 与 `atmosphere?: "normal" | "flashback" | "rain" | "sunset_glow"`；
- 新增第 11 种可选步骤 `BgmStep`：
  `{ stepId, order, type: "bgm", trackId: "daily" | "warm" | "romantic" | "tense" | "sad" | "mysterious" | "stop", fadeMs?: number }`，仓库内置 6 首 CC0 免版权循环 `.ogg` 情绪音轨。

#### 2. `StageCompiler` 确定性舞台编译器与双端演出对齐（Web `<VNStageCanvas />` + Ren'Py ATL）
无需额外消耗生图费与 LLM Token，全部由引擎状态机与双端模板确定性完成：
1. **路人自动过滤**：移除 `roleTier === "cameo"` 的 `show / hide`，保留对话框人名与台词；`supporting` 表情归一位 `"neutral"`。
2. **柚子社/DDLC 式自动说话人聚焦**：同屏存在 `>=2` 名非路人角色时，遇到 `say(speakerId)` 自动触发**说话者 `focus`（亮度 100% + `1.02x` + `150ms` 轻弹 `yoffset -6`）**、**其余在场者 `dim`（亮度 85% + 饱和度 85% + `0.98x`）**；`narration` 时全员温和还原。
3. **镜头自动归位守卫与光学缩放原点修正**：
   - 换景 `bg`、镜头推拉后经过 3 句未续接、或场景结束前，自动注入 `cameraEffect: "reset"`；
   - 废除 `templates.ts` 的 `xysize(300, 400)` 挤压规则；`full_body / thigh / waist` 以底边居中对齐（`origin-bottom` / `yalign 1.0`），而 **`bust (1.2x)` 与 `closeup (1.5x)` 自动将变换锚点锁定于胸部/面部黄金线（约距顶 `22%~28%`）**，消除推特写削头现象。
4. **Key 社环境光自动立绘染调（Time-of-Day Tinting）**：根据当前场景 `timeOfDay` 为台上立绘自动应用环境色温乘算（`day: #FFFFFF`、`sunset: #FFE8D2`、`night: #D4DCF5`），消除夜景立绘贴纸感。
5. **心声独白、回忆滤镜与文字呼吸节拍**：
   - `thought` 步骤自动触发背景柔焦（`blur 3px`）+ 四周微暗角 + 半透明无名框内心独白排版；
   - `atmosphere: "flashback"` 自动套用 Sepia 35% 复古单色滤镜；
   - 导出 Ren'Py 脚本与 Web 打字机渲染自动识别中文省略号 `……` 与破折号 `——` 插入轻量停顿（`{w=0.25}`）。
6. **程序化自绘精致 Ren'Py GUI 皮肤（版权合规）**：参考 DDLC 视口黄金比例将 `gui.textbox_height` 从 `278` 调整为 `160`，使用代码/SVG 程序化自绘干净无版权风险的樱花粉/深空灰双套圆角半透明对话框、左上悬浮姓名牌、右下跳动 CTC 光标与底部快捷功能栏（**严格遵守版权红线：绝不提取或分发 `samplegame` 中任何原始图像或音频资源**）。

---

## 五、四阶段实施路线图与验收门禁（Phase 1 ~ Phase 4）

按照 **“接入与前后端地基 → 世界观与本地 LoRA 复活 → 整场景文本导演 → 自适应视觉与商业级演出导出”** 四阶段推进，每阶段均可独立编译、测试与实测验收：

### Phase 1：统一多模型接入层 + 前后端契约加固与工作台靶向重构
- **涉及包**：`packages/core`、`packages/ir`、`packages/providers`、`packages/asset`、`packages/runtime`、`apps/api`、`apps/workbench`
- **关键任务**：
  - [x] **1.1 连接池与三槽位基础设施**：在 `config/index.ts` 与 `routes/config.ts` 落地 `ProviderConnection` + `RoleSlotAssignments`（`textDirector` / `textFast` / `imageCloud`），废弃靠 Profile 名猜协议的分支；补全 `ImageProviderCapabilities` 元数据与 `OpenAIImageProvider` / `SiliconFlowImageProvider` / `ZhipuImageProvider` / `AgnesImageProvider` / `CustomImageProvider`。
  - [x] **1.2 收拢生图唯一引擎并修导出黑洞**：删除 `packages/asset/src/openai-image-producer.ts`，建立单一 `AssetGenerationService` 供 `assets.ts`、`export.ts`、`auto-export.ts` 复用；统一图片落盘唯一真源 `projects/<id>/assets/images/`，修复 `auto-export` 占位图覆盖问题。
  - [x] **1.3 全路由 Zod + `validateIR` 与错误规范化**：补全 `config / projects / scenes / assets / auto-export` 请求校验，`PUT /script` 强制 `validateIR`，废除报错返 HTTP 200；实现磁盘自洽与幂等 `POST /projects/reindex`。
  - [x] **1.4 预检门禁与前端 5 步工作台重塑**：重构 `ConfigPage`（三槽位 + 连接池 + 一键测文本/LoRA/生图）并去除 7 处 `localhost:3002` 硬编码；收拢 10 页至 5 个核心创作工作台页面，统一 `<VNStageCanvas />`、补全 `PropertiesPanel` 全类型编辑、修复 `queryKeys` / `autoExportStore` / `Infinity` / CSS 动画与高对比度样式、接入全局中文 Toast 报错。
- **Phase 1 验收门禁**：
  - `pnpm turbo build` 与 `pnpm turbo test` 全绿；
  - 工作台完成“深seek/Cloud 文本 + 本地/Ollama 测试 + 硅基流动/智谱/Agnes 测试”多组配置混搭与预检通过；非法 Script 保存被 `400` 拦截并弹 Toast，删除测试用 SQLite 后通过 `reindex` 无损恢复；一键生图后预览与导出目录图片 100% 对齐。

### Phase 2：编排瘦身 + Pass 0 全书设定圣经 + 冻结本地 SFT/LoRA 复活
- **涉及包**：`packages/pipeline`、`packages/storage`、`packages/rag`（退场重构）、`packages/agents`、`apps/api`、`apps/workbench`、`scripts/serve-sft.py`
- **关键任务**：
  - [x] **2.1 轻量纯 TS 编排与去 ChromaDB**：实现 `chapter-runner.ts` 复用 `stages/` 缓存与超时控制，清理 `@langchain/langgraph*`、`checkpoints.db` 与 Docker ChromaDB 依赖。
  - [x] **2.2 Pass 0 全书选角与世界观工作区**：定义 `WorldBible` v2.0 Zod Schema，落地 0 Token 共现统计 + `runBookCastingStage`；落地后端读写接口与前端“角色与世界观”页（支持人设/别名/服装 Tag/地点母表人工审核与锁定）。
  - [x] **2.3 本地冻结 LoRA 满血适配**：升级 `scripts/serve-sft.py` 启动时预加载 `narrative` / `attribution` / `scene` 3 个 Adapter 常驻并支持 `<1ms` 热切换；在 `packages/agents/src/local-sft/` 逐字实现训练同款 Prompt 与预处理格式；修复 `PipelineTaskQueue` 漏传模型槽位问题。
- **Phase 2 验收门禁**：
  - 全书选角实跑验证同人异名正确合并（如第一章未具名角色与真名贯通），`cameo` 路人准确识别，地点表收敛在 8~25 个标准 ID；
  - 切换 `textFast` 至 `local-sft` 后实测日志确认成功路由到 `narrative` 与 `attribution` Adapter，无磁盘重载卡顿。

### Phase 3：整场景有状态导演管线 + 确定性 `StageCompiler`
- **涉及包**：`packages/agents`、`packages/ir`、`packages/pipeline`、`packages/evaluation`
- **关键任务**：
  - [ ] **3.1 确定性分句与云端滑窗索引**：实现 `dialogue-splitter.ts`（引号栈切分、“她说”剥离拆分为 `action + say`、>65 字长旁白分屏、规则预归因）；重构云端 `narrative` / `attribution` / `segmentation` 为 2500 字滑窗不回抄联合索引。
  - [ ] **3.2 整场景有状态导演与保真度对齐**：重构 `vn-mapping-agent.ts` 废除 `BATCH_SIZE = 5`，锁定 8 表情与 `WorldBible` 地点，注入丸户流心理站位与适度运镜规范；更新 `Fidelity Review` 放行合法引导语清洗与长旁白拆分。
  - [ ] **3.3 确定性舞台编译器 `StageCompiler`**：实现 `compileStageScript()`，确定性完成路人立绘清除、`say` 自动 `focus/dim` 聚焦轮转、`cameraEffect: "reset"` 自动归位保护。
- **Phase 3 验收门禁**：
  - 3,000 字章节全流程 LLM 请求云端档 ≤ 6 次、混合档云端 ≤ 4 次，JSON 解析失败率为 0；
  - 对话框内不再残留“她微笑着说”后缀，不存在任何无复位特写卡死或双人同时亮起 `focus`。

### Phase 4：能力自适应视觉资产管线 + `960×960` 归一化 + IR v1.2 商业级演出与端到端验收
- **涉及包**：`packages/ir`、`packages/agents/src/visual-prompt`、`packages/asset`、`packages/export`、`packages/runtime`、`apps/workbench`
- **关键任务**：
  - [ ] **4.1 2D 画风词库与平视背景生成**：清除 3D CG / 摄影混杂模板，对齐 2D 赛璐璐光影词根与 1.5m 平视留白背景规范，严格按 `locationId + timeOfDay` 生成并复用背景。
  - [ ] **4.2 双轨立绘与三级抠图 + `960×960` 归一化**：实现能力自适应路由（参考编辑轨含颈下躯干锁定 / `2×2` 网格裁切与异常补生回退轨）、原生 Alpha / `@imgly/background-removal-node` 净边抠图、DDLC 标准 `960×960` 头顶留白 7% 贴底归一化；打通 Art Studio 本地拖图替换自动归一化。
  - [ ] **4.3 IR v1.2 听觉与商业级演出对齐**：扩展 IR v1.2（`reset`、`timeOfDay`、`atmosphere`、`bgm`）与 6 首 CC0 情绪 `.ogg`；在 Web `<VNStageCanvas />` 与 `packages/export`（Ren'Py ATL + 锁脸特写锚点 + 昼夜染调 + 心声微模糊 + 回忆滤镜 + 自绘 160px 对话框皮肤）两端完全对齐实现。
- **Phase 4 验收门禁（端到端真实样本验收）**：
  - 使用测试用真实小说分别通过至少两组生图配置（例如 Agnes 测试预设与另选 Flux/OpenAI 兼容源）完成全书建档 → 章节转译 → 资产生成 → Web 剧院试玩 → Ren'Py 导出实机启动；
  - 验证：导出工程 `game/images/` 全量真图无色块占位、主要角色多表情脸型与服装保持一致、白衬衫无破洞、不同角色站位身高比例一致、背景昼夜 100% 准确、特写镜头稳锁面部、全程具备循环情绪 BGM。

---

## 六、开发安全红线与执行约束

1. **版权合规红线**：仅吸收 `samplegame`（DDLC）在画布尺寸（`960×960`）、贴底留白、文本框占比及 ATL 节奏上的工业工程参数，**严禁提取、复制或随仓分发 `samplegame` 中的任何图片、字体或音频文件**。
2. **冻结模型红线**：`Qwen3-8B-Novel-Base-SFT` 与 3 个 LoRA 权重只读不改、不重新训练，协议适配层不得更改既定训练 System Prompt 与输入定界符。
3. **运行数据安全**：开发与测试期间绝不修改 `data/` 下已有用户项目的运行时 `.db` / `-wal` / `-shm` 文件。
4. **分步验证纪律**：每完成一个 Phase，必须执行 `pnpm turbo build` 与 `pnpm turbo test` 全量门禁，并同步更新 `docs/PROGRESS.md`。
