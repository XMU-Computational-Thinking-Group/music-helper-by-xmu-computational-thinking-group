# 多平台音乐练习助手（music-helper）

面向日常乐器练习的轻量级纯前端 Web 工具集，整合了**节拍器**、**BPM 测速**、**练习记录与可视化统计**以及**本地 PDF 乐谱管理**四大模块。项目采用原生 HTML / CSS / JavaScript 实现，零构建工具依赖，开箱即用，同时为练习记录与乐谱管理预留了后端接入接口。

## 功能概览

| 模块 | 入口路径 | 核心能力 | 数据存储与外部依赖 |
| :--- | :--- | :--- | :--- |
| **首页导航** | `index.html` | 统一卡片式入口，跳转至各功能模块 | 无 |
| **节拍器** | `metronome/index.html` | Web Audio API 实时合成节拍声（首拍重音 1200Hz / 常规拍 800Hz）、BPM 40–240 调节、4/4・3/4・2/4・6/8 拍号切换、视觉节拍闪烁指示 | 无（浏览器原生 Web Audio API） |
| **BPM 测速** | `bpm/index.html` | 鼠标点击或空格键 Tap Tempo 测速（25–300 BPM）、最近 8 个间隔中位数抗干扰算法、变异系数稳定度评分、超时（2.4s）自动重置、深色主题支持 | 无；对外暴露 `window.BPMTapper` 及 `bpmchange` / `bpmback` 事件 |
| **练习记录** | `records/index.html` | 55 种中西乐器自动补全与自定义输入、单次时长上限校验（1–1440 分钟）、今日目标进度条、周视图 / 月视图 / 月热力图切换 | 优先请求 `/api/*` 后端接口，不可用时自动降级 `localStorage`；图表依赖 ECharts 5.5.0（jsDelivr CDN） |
| **乐谱管理** | `score/index.html` | 乐谱名称与 PDF 文件一次保存、重名与格式校验、列表单击内嵌预览、双击或按钮触发页面内全屏阅读（支持 `Esc` 退出与下拉切谱） | 优先浏览器 IndexedDB（`music-helper/scores`）持久化 Blob，受限时自动降级为内存模式 |

## 快速开始

### 方式一：本地静态服务器启动（推荐）

在项目根目录（`music-helper/`）下运行任意静态文件服务器，例如使用 Python：

```bash
python -m http.server 8000
```

随后在浏览器访问 `http://localhost:8000/` 即可使用全部功能。使用 HTTP 服务可确保 IndexedDB 持久化正常工作，避免 `file://` 协议下的浏览器安全限制。

### 方式二：直接打开

直接双击根目录的 `index.html` 也可浏览页面，但需注意：

- 部分浏览器在 `file://` 协议下会禁用 IndexedDB，此时「乐谱管理」会自动降级为**预览模式（内存存储）**，刷新页面后已上传乐谱会清空。
- 「练习记录」的统计图表需联网加载 jsDelivr CDN 上的 ECharts 5.5.0；离线时仍可正常保存记录与查看今日进度条。

## 项目结构

```text
music-helper/
├── index.html                  # 项目总入口（四大模块卡片导航）
├── Problem_1.md                # 团队迭代问题清单与模块提交规范
├── metronome/                  # 节拍器模块
│   ├── index.html
│   └── js/
│       └── metronome.js        # Web Audio API 音频合成与节拍调度
├── bpm/                        # BPM 测速模块
│   ├── index.html              # 含内联样式与降级脚本
│   ├── css/
│   │   └── bpm.css
│   └── js/
│       └── bpm.js              # 中位数测速、稳定度计算与事件联动
├── records/                    # 练习记录模块
│   ├── index.html
│   ├── css/
│   │   └── style.css
│   └── js/
│       ├── records.js          # 记录增删查、目标进度与 ECharts 多视图
│       └── score.js            # 与 score/js/score.js 相同的历史副本（未被引用）
└── score/                      # 乐谱管理模块
    ├── index.html
    ├── css/
    │   └── style.css
    ├── js/
    │   └── score.js            # IndexedDB / 内存双模式存储与全屏 PDF 阅读器
    ├── 1-粘贴到-index.html.txt  # 早期单页合并用 HTML 片段
    ├── 2-粘贴到-style.css.txt   # 早期单页合并用 CSS 片段
    └── 4-合并说明.md            # 早期单页合并步骤说明
```

## 技术实现与接口约定

### 1. BPM 测速联动接口（`bpm/js/bpm.js`）

- **全局对象 `window.BPMTapper`**：提供 `init()`、`reset()`、`getState()`、`computeBPM(taps)`、`computeStability(taps)` 以及配置常量 `config`。
- **自定义事件**：
  - `bpmchange`：派发于 `document`，`event.detail.bpm` 为最新测算的整数 BPM，可用于与节拍器模块联动。
  - `bpmback`：派发于返回链接 `#bpm-back`（可取消），单页化集成时监听并调用 `event.preventDefault()` 即可接管返回逻辑。

### 2. 练习记录前后端接口（`records/js/records.js`）

模块默认采用前后端分离设计，请求失败时自动无缝降级到 `localStorage`（键名 `musicRecords` 与 `musicGoal`）：

| 方法 | 路径 | 说明 | 请求 / 响应数据结构 |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/save_record` | 保存单条练习记录 | 请求体：`{ "instrument": "钢琴", "duration": 30, "date": "YYYY-MM-DD" }` |
| `GET` | `/api/get_records` | 获取全部练习记录 | 响应体：上述记录对象组成的 JSON 数组 |
| `DELETE` | `/api/clear_records` | 清空全部记录（预留） | 无特殊要求，后端未实现时前端仅清理本地存储 |

> 注：当月尚无真实练习记录时，「月热力图」会按日期生成确定性伪随机数据用于界面效果预览，新增任意当月记录后自动切换为真实数据。

### 3. 乐谱管理扩展点（`score/js/score.js`）

- 数据结构为 `{ id, name, size, createdAt, blob }`，默认写入浏览器 IndexedDB（库名 `music-helper`，表名 `scores`）。
- 后续接入服务端文件存储时，只需替换 `loadFromStorage()`、`persist()` 及删除时的 `dbDelete()` 逻辑即可。

## 协作与待优化项

- **分模块协作规范**：详见根目录 `Problem_1.md`，各成员仅修改各自负责的模块目录，交付时按 `section_name.zip`（含 `index.html`、`js/section_name.js` 及可选 `css/style.css`）打包提交。
- **当前待完善事项**：
  - **节拍器**：支持更自由的拍号配置及 BPM 拖动滑块（见 `Problem_1.md`）。
  - **仓库清理**：`records/js/score.js` 为未被引用的重复文件，`score/` 目录下的 `1-粘贴到-index.html.txt`、`2-粘贴到-style.css.txt`、`4-合并说明.md` 为早期合并文档，可在整理仓库时按需清理。
