# Sora的复习题 · 使用指南

一个通用多科目、零依赖、手机端友好的离线刷题与 AI 纠错程序，内置《飞机电气系统》作为示例题库（71 题），可随时导入任意其他学科的 JSON 题库并在首页一键切换科目。

> GitHub 仓库：<https://github.com/sora968/aircraft-quiz-app> ｜ 网页版：<https://sora968.github.io/aircraft-quiz-app/> ｜ APK 下载：<https://github.com/sora968/aircraft-quiz-app/releases/latest>

## 功能亮点

- **选填判随机刷题**：支持单选、多选、判断、填空；选项保持原题顺序，支持按章节筛选、自定义题量（全部/10/20/30 题）、自动错题本与收藏夹。
- **计算简答 DeepSeek AI 纠错**：在“设置”填入 DeepSeek API Key 后，提交计算/简答/看图设计题作答，即可获得 0～100 分评分、答对要点、遗漏纠错、高分示范答案与记忆口诀。
- **多题库导入导出 & 首页一键切换科目**：支持 `.json` 文件导入或直接粘贴 JSON 文本，不同科目的进度、错题本、收藏和 AI 批改历史相互独立。
- **离线可用 / 可装到手机桌面**：基于 PWA（`manifest.json` + `sw.js`），在手机 Safari/Chrome 点击 **“添加到主屏幕”** 即可全屏像原生 App 一样使用。
- **Android APK 与热更新**：APK（`dist/sora-review-v1.0.9.apk`）安装后无需重装即可接收热更新；每次启动后台检查 `hot-update.json`，有新版本自动下载、下次启动生效，离线时继续使用当前版本。

## 快速开始

1. **电脑端直接用**：双击打开 [index.html](./index.html) 即可直接开始刷题。
2. **手机端使用（推荐）**：
   - 方式 A（局域网临时体验）：在项目目录运行 `python -m http.server 8080`，手机连接同一 Wi-Fi 后浏览器访问 `http://电脑局域网IP:8080`。
   - 方式 B（长期离线使用）：将整个文件夹部署到 GitHub Pages / Cloudflare Pages / Vercel（自动 HTTPS），手机打开网址后添加到主屏幕即可。
   - 方式 C（Android 安装包）：安装 `dist/sora-review-v1.0.9.apk`（或从 [Releases](https://github.com/sora968/aircraft-quiz-app/releases/latest) 下载，`versionCode=10` / `versionName=1.0.9`）。应用启动时会自动检查 GitHub 上的 `hot-update.json` 实现热更新；从旧版本（1.0.8 及以前）升级时，首次启动会自动把原有学习记录迁移到新的存储源。
3. **配置 DeepSeek AI 纠错**：
   - 打开底部 **「设置」** → 填入你的 DeepSeek API Key（默认地址 `https://api.deepseek.com`，模型 `deepseek-chat`）→ 点击 **「测试连接」**。
   - API Key 仅保存在你的本机浏览器中。

## 导入自定义题库

- 本课程独立题库文件位于：`data/aircraft-electrical-system.json`
- 在底部 **「题库」** → **「导入 JSON」** 选择文件，或展开粘贴区直接导入。
- 完整题库格式与开发交接说明请查看 [AGENTS.md](./AGENTS.md)。

## 发布新版本（含热更新）

1. 修改前端/题库后递增 `sw.js` 的 `CACHE_NAME`。
2. 同时递增 `android/AndroidManifest.xml` 的 `versionCode` / `versionName` 和 `index.html` 中的版本号。
3. 运行 `python tools/generate_hot_update.py` 重新生成 `hot-update.json`。
4. 提交并推送 `main` 分支（GitHub Actions 会自动复核清单）。
5. 如需更新 APK 安装包，运行 `powershell -ExecutionPolicy Bypass -File .\android\build-apk.ps1`，产物输出到 `dist/sora-review-v<versionName>.apk`。

详细的热更新架构、清单格式与验收说明见 [AGENTS.md](./AGENTS.md) 第 8 节。
