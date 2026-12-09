# Phase 2 交付记录

阶段顺序为 2A、2B、2D。2C 的听书和词典属于独立阶段。

## 2A 启动与阅读动效

### 实现

- `src/main/index.ts` 沿用隐藏窗口、夜空窗口底色和 `ready-to-show`，把命令行直开的首次窗口标记为独立启动路径。
- `src/renderer/index.html`、`src/renderer/src/main.tsx`、`src/renderer/src/app/App.tsx`、`src/renderer/src/styles/phase-2-motion.css` 统一首帧背景、蝴蝶开屏、封面间隔和工作区过渡。
- `src/renderer/src/features/shell/AppShell.tsx`、`LibrarySettings.tsx`、`usePageTransition.ts` 和 `src/renderer/src/features/reader/ReaderStage.tsx` 保留路由、滚动恢复和键盘焦点，接入系统和手动减弱动效选项。
- `src/renderer/src/renditions/EpubRendition.tsx`、`src/renderer/src/epub-runner/main.ts`、`protocol.ts`、`src/renderer/epub-runner.html` 在隔离渲染里传递减弱动效状态，正文在排版和位置就绪后淡显。
- `src/shared/contracts.ts`、`src/shared/ipc.ts`、`src/preload/index.ts`、`src/main/ipc/register-ipc.ts`、`src/backend/storage/settings-repository.ts` 使用已有 SQLite 设置表，书库备份继续整库复制设置。无需迁移。

### 验证

`tests/backend/database-backup.test.ts` 验证手动设置随备份恢复。`tests/e2e/phase-2a-motion.e2e.ts` 验证重新加载后的设置、EPUB 隔离状态和退出阅读。

`pnpm verify` 通过 170 个测试文件和 1038 项测试，类型检查、构建及 `git diff --check` 通过。最终定向 E2E 5 项通过，另一次定向运行覆盖 EPUB 冷热开性能和布局，共 6 项通过、1 项可选真实语料跳过。

### 边界

沉浸隐藏保留 Windows 原生标题栏按钮。TXT 在正文滚轮输入时立即隐藏应用侧提示。EPUB 正文在隔离框内，应用侧提示按空闲计时隐藏。无 View Transitions API 时使用 CSS 淡入淡出。首屏错峰用于现有展台和最近加入的封面，卡片数随实际书库而变。

窗口拉起后，夜空开屏先展示 Aetherbound 标志。蝴蝶原地振翅两拍，星点与银蓝光环随之舒展。书库就绪后先铺在开屏下方，开屏用 320 毫秒淡出，同时书封错峰渐显。开屏层始终允许鼠标事件穿透。会话存储记录首次入场，刷新不重复播放。直接打开书籍与减弱动效会跳过开屏。纸张主题与夜空书库直接交叉淡入淡出。外观面板、选文工具条和脚注预览使用 150 毫秒入场和 100 毫秒退场。`tests/e2e/phase-2a-motion.e2e.ts` 覆盖开屏到书库的重叠淡出、刷新和减弱动效。

## 2B 伴读窗口

- `src/main/companion-window.ts` 管理当前窗口的置顶、系统透明度和全局快捷键。`src/main/index.ts` 接入窗口生命周期，退出时注销快捷键。
- `src/shared/contracts.ts`、`src/shared/ipc.ts`、`src/main/ipc/register-ipc.ts`、`src/preload/index.ts` 校验请求并同步状态。配置写入 `src/backend/storage/settings-repository.ts` 管理的设置表，随现有书库备份复制。
- `src/renderer/src/features/shell/CompanionSettings.tsx`、`LibrarySettings.tsx`、`AppShell.tsx`、`src/renderer/src/app/App.tsx` 和 `src/renderer/src/styles/companion-window.css` 提供设置、阅读顶栏控制和 480×360 的退出入口。
- `tests/backend/database-backup.test.ts`、`tests/main/companion-preferences.test.ts`、`tests/e2e/phase-2b-companion.e2e.ts` 覆盖配置恢复、组合键限制、原生窗口属性和隐藏恢复。E2E 使用模拟的系统快捷键注册结果，直接运行隐藏回调。

`pnpm verify` 通过 171 个测试文件和 1039 项测试，类型检查、构建及 `git diff --check` 通过。2A、2B 定向回归 2 项通过。

### 使用与边界

设置页包含系统置顶、65%–100% 透明度和老板键。透明度作用于整个 Windows 窗口。老板键默认关闭，开启时可填入带 Ctrl 或 Alt 的组合键，如 `Ctrl+Alt+F8`。窗口隐藏时不继续自动滚动。阅读顶栏可以置顶和进入或退出伴读。极简伴读保留系统窗口拖拽和管理区域。

## 2D 阅读统计与分享卡片

- `src/backend/sessions/reading-analytics.ts` 只读汇总已有的每日有效阅读时间，以及书目、标签、完成状态、珍藏和摘录。`src/main/reader-extras.ts` 将新的累计时间增量在本地午夜切开，并继续复用会话去重游标。
- `src/shared/contracts.ts`、`src/shared/ipc.ts`、`src/main/ipc/register-ipc.ts` 和 `src/preload/index.ts` 校验统计范围与图片内容。主进程通过保存对话框写入 PNG，页面只提交定长画布生成的图片数据。
- `src/renderer/src/features/statistics/ReadingAnalyticsPage.tsx`、`reading-card.ts`、`src/renderer/src/styles/reading-analytics.css` 提供星海主题统计页、SVG 热力图、周期排行和 Canvas 导出。入口位于 `src/renderer/src/features/shell/Sidebar.tsx`，由 `AppShell.tsx` 和 `src/renderer/src/app/App.tsx` 接入。
- `tests/backend/reading-analytics.test.ts` 和 `tests/e2e/phase-2d-statistics.e2e.ts` 覆盖跨年午夜、连续天数、闰年热力图、异常值和 PNG 实际落盘。

### 验证

- 最终应用代码通过 `pnpm verify`，共 172 个测试文件和 1041 项测试。类型检查、构建及 `git diff --check` 通过。
- 最终 Windows 解包版的外部打开、伴读配置、统计和短窗侧栏定向 E2E 5 项通过。
- `pnpm test:e2e` 全量 71 项，67 项通过，3 项按配置跳过，1 项 EPUB 性能用例在挂载前采样失败。测试等待书库挂载后，保持原耗时门槛定向重跑 3 次均通过。

### 使用与边界

从左侧进入「阅读统计」，选年份、月份或珍藏，按书籍、格式或标签查看排行。导出前可选一条摘录，输出为 1000×720 PNG。概览按当前自然周、月、年及书库范围计算，热力图和排行跟随所选周期。多标签图书会在每个标签分别计时。

统计沿用已有的有效阅读秒数。旧版本已记到某一天的阅读增量没有足够信息重建当时的午夜分配。未上报的时间不会依据会话打开时长补算。数据库结构沿用现有表，无需迁移。
