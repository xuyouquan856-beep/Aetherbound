# Phase 1 交付记录

## 1A 中文 TXT

原有 TXT 解析已使用源文本偏移生成章节和定位。沿用解码器、章节结构和设置存储，给自定义正则增加隔离执行，并把清洗后的坐标映射回原文。

### 变更文件

- 解析与定位包括 `src/formats/txt/adapter.ts`、`chapters.ts`、`chapter-rule.ts`、`cleanup.ts`、`locator.ts`。
- 设置与 IPC 包括 `src/shared/txt-chapter-rule.ts`、`src/shared/contracts.ts`、`src/shared/ipc.ts`、`src/preload/index.ts`、`src/main/ipc/register-ipc.ts`、`src/backend/storage/settings-repository.ts`、`src/backend/storage/library-backup.ts`、`src/backend/library/library-service.ts`。
- 界面包括 `src/renderer/src/features/reader/TxtPreferenceSettings.tsx`、`features/shell/LibrarySettings.tsx`、`features/library/BookDetailsDialog.tsx`、`renditions/TxtRendition.tsx`、`renditions/txt-dom-range.ts`。
- 验证包括 `vitest.config.ts`、`tests/formats/txt-chapter-rules.test.ts`、`txt-cleanup.test.ts`、`txt-locator.test.ts`、`txt-reanchor.test.ts`、`tests/backend/database-backup.test.ts`、`tests/e2e/txt-preferences.e2e.ts`、`txt-continuity.e2e.ts`、`reader-workspace.e2e.ts`。

### 数据库与验证

- 复用 SQLite 设置表，无需迁移。备份恢复测试覆盖单书设置。
- `pnpm verify` 通过，165 个测试文件、1011 项测试通过，类型检查及构建通过。
- TXT 设置、续读和标注的 10 条定向 E2E 通过。超过 10 MiB 的无分章书籍成功恢复到接近末尾的锚点。
- 初轮全量 E2E 暴露的 EPUB 冷启动耗时和窄窗侧栏裁切随后按 1D 验证。

### 边界

简繁转换是有限的单字映射。大型无分章文件仍整章载入及挂载。改变分章规则后，旧标注可能需要按引文搜索定位。详见 [中文 TXT 分章与清洗](phase-1a-txt.md)。

## 1B AZW3、MOBI 和 FB2

原有 EPUB 路径已涵盖归档预算、正文清洗和隔离渲染。新增格式先在独立进程转换，再沿用这条路径。书库、扫描和索引分别保留原格式。

### 变更文件

- 格式和进程包括 `src/shared/book-formats.ts`、`src/formats/legacy/convert.ts`、`src/formats/epub/errors.ts`、`src/main/legacy-publication-task.ts`、`src/main/run-legacy-publication-task.ts`、`src/main/bootstrap/services.ts`、`electron.vite.config.ts`、`package.json`、`pnpm-lock.yaml`。
- 书库、搜索和备份包括 `src/backend/library/library-admission-service.ts`、`library-service.ts`、`epub-preparation-service.ts`、`cover-thumbnail-backfill.ts`、`search-service.ts`、`src/backend/indexing/book-text-extractor.ts`、`text-indexer.ts`、`src/backend/storage/database.ts`、`book-repository.ts`、`library-backup.ts`、`migrations/022-publication-formats.ts`、`src/backend/records/reading-records-service.ts`。
- 扫描包括 `src/backend/library-scan/inventory-walker.ts`、`path-guard.ts`、`lightweight-metadata-extractor.ts`、`file-inventory-repository.ts`、`duplicate-resolver.ts`、`edition-language-resolver.ts`、`local-resolution-service.ts`、`scan-review-service.ts`、`types.ts`。
- 入口与界面包括 `src/shared/contracts.ts`、`window-title-bar.ts`、`src/main/external-open.ts`、`src/main/ipc/register-ipc.ts`、`src/preload/index.ts`、`build/windows-open-with.nsh`、`src/renderer/src/app/App.tsx`、`features/library/AllBooksView.tsx`、`FulltextSearchPage.tsx`、`ImportNotice.tsx`、`library-query.ts`、`shelf-preferences.ts`。
- 验证包括 `tests/formats/legacy-publication.test.ts`、`tests/formats/fixtures/epictetus.azw3`、`tests/backend/publication-formats-migration.test.ts`、`tests/backend/search-service.test.ts`、`tests/backend/reading-records.test.ts`、`tests/main/external-open.test.ts`、`tests/renderer/all-books-controls.test.tsx`、`tests/e2e/legacy-publication.e2e.ts`。

### 数据库与验证

- 迁移 022 扩展书目和扫描清单的格式约束，保留旧记录、索引和全文清理触发器。
- `pnpm verify` 通过，167 个测试文件、1022 项测试通过，类型检查及构建通过。
- 新格式打开、外部打开和文件夹扫描定向 E2E 通过 5 项。Windows 验证包另通过 FB2 打开、目录和全文索引场景。验证包复用已有 SQLite 原生依赖。

### 边界

支持无 DRM 的文件。转换受输入大小、输出大小和超时限制。扫描先基于文件名入组，解析元数据在准备阶段完成。详见 [AZW3、MOBI 和 FB2](phase-1b-publication-formats.md)。

## 1C 阅读记录与导出

原有阅读记录已包含三色高亮以及单条语句的 Markdown 与 Obsidian 交接。沿用记录类型、定位结构与排版逻辑，补齐标签、筛选和批量文件导出。

### 变更文件

- 存储与契约包括 `src/backend/storage/migrations/023-reading-record-tags.ts`、`database.ts`、`library-backup.ts`、`src/backend/records/reading-records-service.ts`、`src/shared/reading-records.ts`、`quote-markdown.ts`、`src/preload/index.ts`、`src/main/ipc/register-ipc.ts`。
- 编辑、显示与导出包括 `src/renderer/src/features/quotes/QuoteLibrary.tsx`、`quote-transfer.ts`、`features/reader/ReaderTools.tsx`、`ReaderRecordEditor.tsx`、`ReaderRecordsPanel.tsx`、`useReaderWorkspace.ts`、`reading-record-export.ts`、`features/library/BookDetailsDialog.tsx`、`epub-runner/main.ts`、`epub-runner/protocol.ts`、`renditions/TxtRendition.tsx`、`renditions/reading-tools.ts`、`styles/reader-record-editor.css`、`styles/reader-workspace.css`。
- 验证包括 `tests/backend/reading-records.test.ts`、`database-backup.test.ts`、`tests/formats/record-batch-export.test.ts`、`tests/e2e/record-batch-export.e2e.ts`、`reading-tools.e2e.ts`。

### 数据库与验证

- 迁移 023 扩展记录颜色约束并加入标签字段，保留原记录及去重索引。
- `pnpm verify` 通过，168 个测试文件、1025 项测试通过，类型检查及构建通过。
- 摘录文件落盘、标签和颜色恢复、EPUB 绿色高亮及珍藏笔记定向 E2E 通过 5 项。

### 边界

大型 JSON 导出可超过本应用单次导入的 2 MiB、500 条限制。通用 Markdown 和回跳链接已测试生成结果。详见 [阅读记录标签和导出](phase-1c-reading-records.md)。

## 1D 批量整理与后台计算

原有珍藏、元数据覆盖、阅读状态和源指纹已可单本使用。扩展这些服务承担批量管理和原件校验，并将准备、读取与索引任务中耗时较长的解析移入隔离进程。

### 变更文件

- 书库与存储包括 `src/backend/library/book-duplicates-service.ts`、`library-service.ts`、`collection-service.ts`、`library-admission-service.ts`、`src/backend/storage/book-repository.ts`、`database.ts`、`library-backup.ts`、`migrations/024-book-details.ts`。
- 后台任务包括 `src/backend/library/book-preparation-coordinator.ts`、`book-preparation-job-repository.ts`、`epub-preparation-service.ts`、`src/backend/library-scan/scan-job-service.ts`、`src/backend/indexing/book-text-extractor.ts`、`text-indexer.ts`、`src/formats/epub/inspect-prepared.ts`、`src/formats/txt/chapters.ts`、`src/main/reader-compute-task.ts`、`run-reader-compute-task.ts`、`bootstrap/services.ts`、`index.ts`、`electron.vite.config.ts`。
- 契约、IPC 与资源包括 `src/shared/contracts.ts`、`tags.ts`、`reading-records.ts`、`ipc.ts`、`src/preload/index.ts`、`src/main/ipc/register-ipc.ts`、`protocols/publication-protocol.ts`。
- 书架与阅读器包括 `src/renderer/src/app/App.tsx`、`features/library/AllBooksView.tsx`、`AddToCollectionsDialog.tsx`、`BookManagementDialogs.tsx`、`BookDetailsDialog.tsx`、`matchesBookQuery.ts`、`features/reader/ReaderView.tsx`、`renditions/EpubRendition.tsx`、`renditions/TxtRendition.tsx`、`styles/app.css`、`styles/library-workspace.css`，以及 `src/formats/txt/locator.ts`。
- 验证包括 `tests/backend/book-duplicates-service.test.ts`、`library-book-details.test.ts`、`database-backup.test.ts`、`book-preparation-coordinator.test.ts`、`text-indexer.test.ts`、`tests/formats/txt-locator.test.ts`、`tests/main/publication-protocol.test.ts`、`tests/renderer/epub-reader.test.tsx`、`tests/e2e/phase-1d-library.e2e.ts`、`ui-migration.e2e.ts`。

### 数据库

迁移 024 增加主系列指针、书籍标签、封面字节及系列查找索引。备份恢复测试覆盖自定义封面和标签。

### 验证

- `pnpm verify` 通过，170 个测试文件、1038 项测试通过，类型检查及构建通过。
- Windows 新构建的导入、扫描、窄窗布局和 EPUB 打开性能定向复测通过 5 项。205 本 TXT 跨页导入通过。EPUB 冷开正文就绪为 281.2 毫秒，热开 p95 为 101.2 毫秒。
- `pnpm test:e2e` 全量运行 67 项，64 项通过，3 项按配置跳过，无失败。三项可选用例需要真实 TXT 语料、真实 EPUB 样本及珍藏性能测试库。其余用例覆盖了 Windows 解包构建、命令行打开及旧库升级。
- 用实际 Electron 进程验证接近 10 MiB 的 TXT 索引中途关闭后恢复，390 个文本单元可被索引，末尾文本可搜到。

### 边界

主进程仍负责分批写入 SQLite、删除旧索引与生成原生封面缩略图。合并保留已选书目的有效元数据，冲突记录仍在语句库。Windows 安装程序的文件关联注册仍待安装器验证。详见 [批量整理与后台计算](phase-1d-library-management.md)。
