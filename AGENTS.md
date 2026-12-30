# AGENTS.md — Sora的复习题（通用多科目刷题 & AI 纠错）交接文档

本文件为后续接手维护、二次开发或部署本项目的开发者与 AI Agent 提供完整上下文、架构约定、数据协议与验收标准。

---

## 1. 项目定位与核心能力

- **定位**：通用多科目、零构建依赖、移动端优先的离线刷题 Progressive Web App（PWA），同时支持 `file://` 双击即开、静态 HTTP/HTTPS 托管部署，以及原生 Android APK 安装包。
  - *注：项目目录名仍保留为 `aircraft-quiz-app`，但应用本体已完全去学科化，命名为「Sora的复习题」（Android 包名 `com.studyquiz.app`），内置的《飞机电气系统》仅作为示例题库。*
- **核心能力**：
  1. **客观题随机刷题（本地自动判分）**：支持 `single`（单选）、`multi`（多选）、`judge`（判断）、`blank`（填空，支持有序/无序二分图匹配、同义别名容错与 AI 语义兜底）。
  2. **主观题 DeepSeek AI 纠错**：支持 `calc`（计算）、`short`（简答/电路看图/设计题），直接从浏览器调用 DeepSeek（或任意 OpenAI-compatible）Chat Completions 接口，返回结构化 JSON（评分、判定、总评、得分要点、遗漏/纠错、高分示范答案、记忆口诀）。
  3. **题库导入/导出与管理**：支持 `.json` 文件导入、JSON 文本粘贴导入、导出当前题库、多题库切换、恢复内置默认题库、关键词搜索与分类筛选、错题本与收藏夹。
  4. **课程内置数据**：`data/aircraft-electrical-system.json` 与 `data/default-bank.js` 收录《飞机电气系统》作业 1～8 全部 **71 题**（含 **6 道**原卷重复题标记 `duplicateOf`，去重后 **65 题**；附 4 幅高清裁剪电路原图）。

---

## 2. 目录结构与模块职责

```text
aircraft-quiz-app/
├── AGENTS.md                           # 本交接文档
├── README.md                           # 面向使用者的快速上手与手机使用说明
├── index.html                          # 单页多视图入口（刷题/答题/题库/设置 + 放大镜 + Toast）
├── manifest.json                       # PWA 安装清单（支持手机添加到主屏幕）
├── sw.js                               # Service Worker（静态资源离线缓存，跳过外部 API）
├── hot-update.json                     # 热更新清单（version + files，由 tools/generate_hot_update.py 生成）
├── css/
│   ├── app.css                         # 移动端设计系统（CSS 变量、深浅色自适应、安全区适配）
│   └── liquid-glass.css                # 液态玻璃视觉样式
├── js/
│   ├── storage.js                      # localStorage 读写封装（题库、激活 ID、进度/错题/AI 历史、设置）
│   ├── validator.js                    # 题库 JSON Schema 校验、标准化与题型元数据
│   ├── grader.js                       # 题目洗牌、原序选项展示、客观题判分（含无序多空二分图匹配）
│   ├── deepseek.js                     # DeepSeek API 客户端（连通性测试、主观题纠错、JSON 容错解析）
│   ├── liquid-glass.js                 # 液态玻璃交互效果
│   └── app.js                          # 主控制器（视图切换、会话状态机、DOM 渲染、事件绑定）
├── data/
│   ├── aircraft-electrical-system.json # 独立可导入的《飞机电气系统》题库文件（UTF-8）
│   └── default-bank.js                 # 同源 JS 镜像（挂载 window.DEFAULT_QUESTION_BANK，保障 file:// 可用）
├── assets/
│   ├── icon.svg                        # 应用图标
│   └── images/                         # 课程电路原图（4 张 PNG）
│       ├── fig_trim_tab.png            # 作业 5 第 5 题：调整片电动操纵机构
│       ├── fig_flap.png                # 作业 5 第 9 题：飞机襟翼收放电路
│       ├── fig_ice_scan_light.png      # 作业 6 第 6 题：飞机探冰灯控制电路
│       └── fig_taxi_light.png          # 作业 8 第 6 题：飞机滑行灯与起飞灯控制电路
├── tools/
│   └── generate_hot_update.py          # 计算静态资源哈希并生成 hot-update.json
├── .github/workflows/
│   └── refresh-hot-update.yml          # push main 后自动重算 hot-update.json 并提交
└── android/                            # 原生 WebView 壳与离线 APK 打包脚本（见 §7.3 / §8）
```

---

## 3. 架构约定与不变量（Invariants）

1. **禁止引入 ES Module `import`/`export`（除非同时提供构建步骤）**：
   - 全部 JS 挂载在 `window.AeroQuiz` 命名空间下，按 `<script>` 顺序加载：`default-bank.js` → `storage.js` → `validator.js` → `grader.js` → `deepseek.js` → `app.js`。
   - 原因：保障直接通过 `file://` 打开 `index.html` 时不被浏览器 CORS 拦截，且无需 Node/Vite 构建。
2. **禁止在未转义情况下将题库文本写入 `innerHTML`**：
   - 所有来自题库 JSON、用户输入、AI 返回的内容插入 DOM 前必须经过 `js/app.js` 中的 `esc()` 函数转义（防 XSS）。
3. **默认题库双份同步原则**：
   - 修改 `data/aircraft-electrical-system.json` 时，**必须**同步更新 `data/default-bank.js`（内容严格等于 `window.DEFAULT_QUESTION_BANK = <JSON>;`）。
4. **Service Worker 缓存失效规则**：
   - 每次改动 `index.html`、`css/*`、`js/*`、`data/*`、`assets/*` 后，必须递增 `sw.js` 中的 `CACHE_NAME`（当前为 `study-quiz-v13`），并同步核对 `ASSETS` 列表。
   - `sw.js` 绝不能缓存非 `self.location.origin` 的请求或非 `GET` 请求，避免拦截或脏缓存 DeepSeek API。
5. **原卷忠实度原则（针对课程内置题库）**：
   - 内置题库中仅包含原 PDF 真实存在的题型（`single`: 29、`multi`: 8、`blank`: 21、`short`: 13；无伪造 `judge`/`calc`）。
   - `hw4-q4` 原卷括号为空未印答案，已设 `"referenceOnly": true` 并在 `note` 字段显式标注，禁止静默移除该警告。
   - 原卷 6 道重复题通过 `duplicateOf` 字段关联到首次出现的题目 ID，禁止直接删掉记录；当前版本不再提供“跳过重复题”开关，所有抽题池均保留完整题目记录。
6. **热更新一致性规则（Android）**：
   - 每次发版必须同时递增 `android/AndroidManifest.xml` 的 `versionCode` / `versionName` 与 `index.html` 关于页显示的版本号，并重新运行 `python tools/generate_hot_update.py` 生成 `hot-update.json`。
   - APK 启动时若检测到 `versionName` 变化，会清空 `filesDir/hot_www` 与 `PREF_HOT_VERSION` 并回退到 APK 内置资源，避免旧热更新覆盖新版本 APK。
   - `hot-update.json` 中的文件路径必须是相对路径（不含 `..`、反斜杠、盘符），只能通过 HTTPS 下载。

---

## 4. 题库 JSON 数据协议（Schema v1.0.0）

由 `js/validator.js` 中的 `validateBank(raw)` 强制校验与标准化。

### 4.1 顶层结构

```json
{
  "schemaVersion": "1.0.0",
  "id": "unique-bank-id",
  "title": "题库名称",
  "description": "可选描述",
  "course": "可选课程名",
  "updatedAt": "2026-12-28",
  "questions": []
}
```

### 4.2 题目对象通用字段

| 字段 | 必填 | 类型 | 说明 |
| :--- | :---: | :--- | :--- |
| `id` | 是 | `string` | 题库内唯一 ID（重复会抛错） |
| `chapter` | 否 | `string` | 章节名，默认 `"未分组"` |
| `number` | 否 | `number` | 原卷题号 |
| `type` | 是 | `string` | `single` \| `multi` \| `judge` \| `blank` \| `calc` \| `short` |
| `prompt` | 是 | `string` | 题干文本（支持 `\n` 换行） |
| `answer` | 是 | 依题型 | 见下表 |
| `options` | 选择题必填 | `array` | `[{"key":"A","text":"..."}]` 或字符串数组 |
| `ordered` | 否 | `boolean` | 仅 `blank` 使用；`false` 表示多空无序匹配（默认 `true`） |
| `accept` | 否 | `string[][]` | 仅 `blank` 使用；第 `i` 空允许的同义答案数组 |
| `aiSuggest` | 否 | `boolean` | 仅 `blank` 使用；判题后高亮引导点击 AI 语义纠错 |
| `rubric` | 否 | `string[]` | `calc` / `short`（及 `blank` AI 纠错）的采分点列表 |
| `images` | 否 | `string[]` | 图片相对路径或 HTTPS URL（点击支持全屏放大） |
| `explanation` | 否 | `string` | 答案解析或记忆口诀 |
| `note` | 否 | `string` | 原卷勘误、缺印答案、印刷淡出等提示 |
| `duplicateOf` | 否 | `string` | 指向重复源题的 `id`，用于显示“原卷重复题”徽章（记录始终保留） |
| `referenceOnly` | 否 | `boolean` | `true` 时在题卡顶部显示“原卷缺印答案”提示徽章 |
| `tags` | 否 | `string[]` | 检索与分组标签 |

### 4.3 各题型最小合法示例

```json
// 单选 (single)
{ "id": "s1", "type": "single", "prompt": "……", "options": [{"key":"A","text":"选项1"},{"key":"B","text":"选项2"}], "answer": ["A"] }

// 多选 (multi)
{ "id": "m1", "type": "multi", "prompt": "……", "options": [{"key":"A","text":"……"},{"key":"B","text":"……"}], "answer": ["A", "B"] }

// 判断 (judge) — 接受 true/false 或 "对"/"错"/"正确"/"错误"/"√"/"×"
{ "id": "j1", "type": "judge", "prompt": "交流发电机有换向器。", "answer": false, "explanation": "直流发电机才有换向器。" }

// 填空 (blank)
{ "id": "b1", "type": "blank", "prompt": "交流电网电压 ___ V / ___ V。", "answer": ["115", "200"], "ordered": false }

// 计算 (calc) — 自动进入 DeepSeek AI 纠错流
{ "id": "c1", "type": "calc", "prompt": "已知……求……", "answer": "公式、代入过程与结果（含单位）", "rubric": ["公式正确", "代入无误", "结果与单位正确"] }

// 简答/设计 (short) — 自动进入 DeepSeek AI 纠错流
{ "id": "d1", "type": "short", "prompt": "请描述……", "answer": "参考答案……", "rubric": ["要点1", "要点2"], "images": ["assets/images/example.png"] }
```

---

## 5. 本地存储 Schema（`localStorage`）

| Key | 内容 |
| :--- | :--- |
| `aero_quiz_banks_v1` | 已导入题库数组（`Bank[]`）；为空时回退到 `window.DEFAULT_QUESTION_BANK` |
| `aero_quiz_active_bank_v1` | 当前激活题库的 `id` |
| `aero_quiz_settings_v1` | `{ apiBaseUrl, apiKey, model, systemPrompt, theme, liquidGlass, objectiveCount }` |
| `aero_quiz_state_v1` | 按 `bankId` 映射：`{ wrongIds: string[], starIds: string[], stats: { [qid]: { attempts, correct } }, aiHistory: { [qid]: { userText, result, at } } }` |

> [!CAUTION]
> **隐私与安全**：`apiKey` 仅保存在客户端浏览器 `localStorage` 中，**不要**在任何构建产物、默认配置、提交记录或公开部署文件中硬编码真实 API Key。

---

## 6. DeepSeek API 接入约定（`js/deepseek.js`）

- **默认地址**：`https://api.deepseek.com`（代码自动补全 `/chat/completions`，兼容用户填入完整路径或第三方 OpenAI-compatible 代理地址）。
- **默认模型**：UI 显示为 **Flash**（`deepseek-chat`）/ **Pro**（`deepseek-reasoner`）/ 自定义模型名；支持在「设置」中自定义 `systemPrompt`（留空回退至 `DeepSeek.DEFAULT_SYSTEM_PROMPT`）。
  - 当模型名包含 `reasoner` 时，代码自动省略 `temperature` 和 `response_format` 字段以兼容推理模型限制。
- **结构化输出协议**：
  ```json
  {
    "score": 0,
    "verdict": "正确 | 基本正确 | 部分正确 | 错误",
    "summary": "一句话总评",
    "hits": ["答对的要点"],
    "missing": ["遗漏或错误的要点及原因"],
    "improved_answer": "精炼易背的高分示范答案",
    "memory_tip": "一句便于记忆的口诀或提示"
  }
  ```
- **容错机制**：`extractJson()` 依次尝试直接 `JSON.parse`、提取 Markdown ```` ```json ```` 代码块、截取首个 `{...}`；若均失败则将原文放入 `improved_answer` 展示，绝不崩溃。
- **常见错误映射**：`401`（Key 无效）、`402`（余额不足）、`429`（限流）、`AbortError`（超时 45s/60s）、网络/CORS 错误均有中文提示。
- **客观判定回写策略**：AI 批改得分 **≥ 70** 记为正确并移出错题本；**< 70** 加入错题本（见 `js/app.js` `recordAiHistory`）。

---

## 7. 常用本地运行与验证命令

### 7.1 本地启动静态服务（推荐用于手机局域网访问或 PWA 测试）

```powershell
# 进入项目目录后启动临时 HTTP 服务（手机与电脑同一 Wi-Fi 下访问 http://<电脑IP>:8080）
python -m http.server 8080
```

> **注意**：Service Worker（`sw.js`）仅在 `https://` 或 `http://localhost` 下可注册；局域网 IP 非 HTTPS 环境下不影响刷题与 DeepSeek 调用，但无法触发离线 SW 缓存。正式手机离线安装建议部署到 **GitHub Pages / Cloudflare Pages / Vercel**（均免费提供 HTTPS）。

### 7.2 静态语法与题库完整性自检

```powershell
# 检查所有 JS 文件语法（需安装 Node.js）
node --check js/storage.js
node --check js/validator.js
node --check js/grader.js
node --check js/deepseek.js
node --check js/app.js
node --check data/default-bank.js
node --check sw.js

# 检查 JSON 题库结构与引用图片是否存在
python -c "import json, os; b=json.load(open('data/aircraft-electrical-system.json', encoding='utf-8')); ids=[q['id'] for q in b['questions']]; assert len(ids)==len(set(ids)); imgs=[im for q in b['questions'] for im in q.get('images',[])]; missing=[im for im in imgs if not os.path.exists(im)]; assert not missing, missing; print('OK:', len(ids), 'questions,', len(imgs), 'images')"
```

### 7.3 一键重新打包 Android APK（无需 Gradle 联网下载）

项目已内置原生 WebView 壳与离线打包脚本（直接调用本机 `aapt2` + `javac` + `d8` + `zipalign` + `apksigner`）：

```text
android/
├── AndroidManifest.xml                 # 包名 com.studyquiz.app，versionCode 10 / 1.0.9，minSdk 24 / targetSdk 34
├── build-apk.ps1                       # 一键编译、注入 Web 资源（强制 `/` 路径）、对齐、签名、校验
├── res/                                # 应用名（Sora的复习题）、主题色与 5 档密度 launcher 图标
├── src/com/studyquiz/app/MainActivity.java
└── studyquiz-release.jks               # 本地自签密钥库（正式分发请替换为私有密钥并勿提交仓库）
```

> [!WARNING]
> **Windows `aapt2 -A` 已知坑（已规避）**：在 Windows 上给 `aapt2 link` 传 `-A <assetsDir>` 会向 APK ZIP 写入**反斜杠路径**（如 `assets/www\index.html`），导致真机 WebView 报错 `net::ERR_FILE_NOT_FOUND`。`build-apk.ps1` 已改为通过 .NET `ZipFileExtensions` 强制写入 `/` 正斜杠路径，并自带零反斜杠断言；**切勿改回 `aapt2 -A`**。

**`AndroidBridge` 原生桥接约定**：
- `AndroidBridge.postJson(callbackId, url, authHeader, bodyJson, timeoutMs)`：`js/deepseek.js` 在 APK 内自动改走 Java `HttpURLConnection`，彻底规避 WebView `file://` 下 `fetch` 的 CORS 限制；完成后回调 `window.__nativeHttpCallback(callbackId, status, text, errorMsg)`。
- `AndroidBridge.getClipboardText()`：供「设置 → API Key → 粘贴」按钮直接读取 Android 系统剪贴板，解决部分机型 WebView 长按无法粘贴密钥的问题。
- `AndroidBridge.shareText(filename, content)`：`js/app.js` 导出题库时调用系统分享面板（适配 Android 7～15，无需申请存储权限）。
- 文件导入：通过 `WebChromeClient.onShowFileChooser` 唤起系统文件选择器读取 `.json`。

```powershell
# 修改 Web 前端或题库后重新生成 APK（自动按 AndroidManifest 版本输出到 dist\sora-review-v<versionName>.apk）
powershell -ExecutionPolicy Bypass -File .\android\build-apk.ps1
```

> **注意**：`sw.js` 仅在 `https://` 或 `http://localhost` 生效；APK 内通过虚拟 HTTPS 源 `https://appassets.androidplatform.net/assets/www/index.html` 加载内置 `assets/www/` 或热更新目录 `hot_www`（见 §8）。若同时维护网页端，改动前端后请顺手递增 `sw.js` 中的 `CACHE_NAME`。

### 7.4 交接更新记录（2026-12-30，v1.0.9 热更新版）

- 已接入 Android 热更新（虚拟 HTTPS 源 + `hot_www` 覆盖 + 旧 `file://` 数据迁移），详见 §8；源码托管于 `https://github.com/sora968/aircraft-quiz-app`（`main` 分支），网页版可通过 `https://sora968.github.io/aircraft-quiz-app/` 访问。
- GitHub Release `v1.0.9` 已发布并附带 `sora-review-v1.0.9.apk` 安装包（`https://github.com/sora968/aircraft-quiz-app/releases/tag/v1.0.9`）；Pages 与 `raw.githubusercontent.com` 两个清单地址均可访问。
- 新增 `hot-update.json`、`tools/generate_hot_update.py`、`.github/workflows/refresh-hot-update.yml`；`.gitignore` 已排除 `dist/`、`android/build-*/`、签名密钥库与 APK。
- 已生成并通过 `aapt2 dump badging` / `apksigner verify --print-certs` 校验的 APK：`dist\sora-review-v1.0.9.apk`，约 2.08 MB，Android `versionCode=10` / `versionName=1.0.9`；包内 `sw.js` 缓存版本为 `study-quiz-v13`。
- 底部导航固定为「刷题 / 题库 / 设置」，错题库和答题页通过页面内按钮进入，不作为底部导航标签。
- 所有答题模式统一为“提交后立即显示对错/批改结果，确认结果后才能点击下一题”；未作答题目不可跳过。
- 主观题 AI 批改结果只属于当前答题会话，上一轮 AI 历史仅用于预填答案，不会冒充本轮结果。
- 错题库完整重刷结束后自动清零；按客观/主观分类重刷时清除本次完成的对应错题。
- 移除顶部 API 接入状态标签，并压缩正确/错误提示框与 AI 结果卡片的尺寸，减少答题页面滚动距离。
- 移除网页内容中常驻顶部的品牌栏（logo、标题、副标题）；答题进度信息保留在答题页内部。
- 答题页「上一题 / 下一题」操作栏固定在底部导航上方，查看反馈后可直接点击下一题。
- 正确/错误反馈框移除“回答正确 / 回答有误”标题行并进一步压缩高度；选择题选项固定保持题库原顺序，不再提供选项乱序开关；不再过滤 `duplicateOf` 重复题，首页移除“跳过重复题”开关。
- 每次发版必须同时递增 `AndroidManifest.xml` 的 `versionCode`、`versionName` 和 `index.html` 关于页显示的版本号；打包脚本会校验两者一致。

---

## 8. Android 热更新机制（Hot Update，1.0.9 起）

> 源码仓库：`https://github.com/sora968/aircraft-quiz-app`（分支 `main`）；网页版：`https://sora968.github.io/aircraft-quiz-app/`。

### 8.1 总体流程

1. **稳定虚拟源**：APK 不再直接加载 `file:///android_asset/www/index.html`，而是加载 `https://appassets.androidplatform.net/assets/www/index.html`。`WebViewClient.shouldInterceptRequest` 拦截该源的所有请求：优先读取 `filesDir/hot_www/` 下的热更新文件，文件不存在时回退到 APK 内置 `assets/www/`。
   - 虚拟 HTTPS 源保证 `localStorage` 的 origin 永久稳定：热更新替换前端文件后，学习记录（题库、错题本、收藏、AI 历史）不会丢失。
2. **旧数据迁移**：首次启动（`PREF_MIGRATED=false`）先加载 `file:///android_asset/www/index.html?legacyExport=1`，由 `js/app.js` 顶部的迁移代码把所有 `aero_quiz_*` localStorage 通过 `AndroidBridge.saveLegacyStorage()` 交给原生侧；原生侧随即加载新虚拟源页面，新页面再通过 `AndroidBridge.consumeLegacyStorage()` 写入新源 localStorage。若 3 秒内没有回调，则超时兜底直接加载新页面。
3. **启动检查热更新（后台线程，不阻塞启动）**：
   - 清单地址（依次尝试，带 `?t=<时间戳>` 防止 CDN 缓存）：`https://raw.githubusercontent.com/sora968/aircraft-quiz-app/main/hot-update.json` → `https://sora968.github.io/aircraft-quiz-app/hot-update.json`。
   - 清单格式：`{ "version": "<versionName>-<hash12>", "appVersion": "1.0.9", "files": ["index.html", "js/app.js", ...] }`。
   - 当 `version` 与本地 `PREF_HOT_VERSION` 不同：把 `files` 中每个文件按清单 URL 所在目录拼接（`new URL(manifestUrl, relative + "?v=" + version)`）下载到 `filesDir/hot_www_tmp/`；校验存在 `index.html` 且所有路径安全、全为 HTTPS 后，整体替换为 `filesDir/hot_www/`，保存版本号并 Toast「热更新 <version> 已下载，下次启动生效」。
   - 任一文件失败则丢弃暂存目录、继续使用当前资源（离线 / 断网可用）。
4. **APK 版本变化**：`prepareHotUpdateState()` 每次启动比对 `versionName`，发现变化就清空 `hot_www` 与 `PREF_HOT_VERSION`，确保新 APK 内置资源优先于旧热更新。
5. **导航限制**：`shouldOverrideUrlLoading` 只允许 `file://` 与 `appassets.androidplatform.net`，其余链接交给系统浏览器。
6. **与 Service Worker 的关系**：`js/app.js` 仅在非 Android WebView（`!window.AndroidBridge`）且协议为 `http(s)` 时注册 Service Worker，避免 SW 缓存干扰虚拟源读取热更新。

### 8.2 清单生成与发布流程

- 生成脚本：`python tools/generate_hot_update.py`（读取 `android/AndroidManifest.xml` 的 `versionName`，对 `index.html`、`manifest.json`、`sw.js`、`css/`、`js/`、`data/`、`assets/` 计算 SHA-256 内容哈希，输出 `hot-update.json`）。
- GitHub Actions：`.github/workflows/refresh-hot-update.yml` 在 push `main` 或手动触发时重跑该脚本；清单若有变化会自动提交（`chore: refresh hot update assets [skip ci]`）。
- **发布新版本推荐步骤**：
  1. 修改前端/题库，递增 `sw.js` 的 `CACHE_NAME`。
  2. 递增 `android/AndroidManifest.xml` 的 `versionCode` / `versionName` 与 `index.html` 的版本号。
  3. 运行 `python tools/generate_hot_update.py` 生成新的 `hot-update.json`。
  4. 提交并推送 `main`，GitHub Actions 会复核清单一致性。
  5. 网页端刷新即可拿到新版本（SW 换新缓存）；APK 用户在下次启动时后台下载热更新，再下一次启动生效；若要写入 APK 内置基线，则用新版本号重新打包 `dist/sora-review-v<versionName>.apk`。

### 8.3 关键文件

| 位置 | 作用 |
| :--- | :--- |
| `android/src/com/studyquiz/app/MainActivity.java` | 虚拟源拦截、旧数据迁移、热更新检查/下载/应用、`AndroidBridge` 桥接 |
| `js/app.js`（IIFE 顶部） | `legacyExport=1` 导出、`consumeLegacyStorage` 导入、SW 注册条件 |
| `hot-update.json` | 当前热更新清单（18 个静态文件） |
| `tools/generate_hot_update.py` | 清单生成脚本 |
| `.github/workflows/refresh-hot-update.yml` | CI 自动刷新清单 |

> [!NOTE]
> `android/studyquiz-release.jks` 是本地签名密钥库，已写入 `.gitignore`，**不得**提交到公开仓库；缺失时 `build-apk.ps1` 会自动生成新的本地密钥库。

---

## 9. 已知限制与后续演进建议

1. **客户端直连 API Key 暴露面**：纯静态前端模式下每位用户需填入自己的 DeepSeek API Key；若需面向多人分发并隐藏 Key，应增加轻量后端代理（如 Cloudflare Worker / Vercel Edge Function），将 `apiBaseUrl` 指向该代理即可，无需改前端业务代码。
2. **主观题图片输入**：当前向 DeepSeek 发送的是文本题干 + 采分点 + 学生文字作答，不支持将学生手拍电路图直接传给多模态模型批改。
3. **填空题同义容错边界**：`grader.js` 的 `normText()` 仅做去空白/常见标点与 `与`/`及` 归一；长句描述性填空（如 `15XYG-45`、`12HK-28`）已标记 `aiSuggest: true` 引导使用 AI 语义纠错。
4. **跨设备同步**：当前所有学习记录仅存本机 `localStorage`；如需多端同步，可扩展“导出/导入学习进度 JSON”功能。
5. **公式渲染**：当前未引入 KaTeX/MathJax（保持零依赖离线）；若后续导入含大量 LaTeX 的高等数学/物理计算题库，可在 `index.html` 按需引入本地 KaTeX 资源。
6. **热更新未做离线签名校验**：当前信任链依赖 HTTPS + GitHub 仓库（`sora968/aircraft-quiz-app` 的 `main` 分支）；若仓库被入侵仍可能下发被篡改的前端。后续可在 `hot-update.json` 中增加签名并用 APK 内置公钥验签。
