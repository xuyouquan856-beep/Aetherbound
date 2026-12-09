# Phase 3 跨设备同步

在设置页打开「跨设备同步」，选择 WebDAV 或本地同步目录。OneDrive、Syncthing 等可使用各自的本地同步目录。两台设备应配置同一个同步位置。可以先测试连接，再点「立即同步」。原书同步默认关闭。在这种模式下，可在两台设备分别导入同一份原书，系统按 SHA-256 对应书目。未匹配的变更已保存在本地，等书源就绪再应用。

## 3A 协议和迁移

- `src/shared/sync.ts` 定义远端文档、操作和配置的数据结构。 `src/backend/sync/merge.ts` 提供进度及记录版本比较、删除墓碑、会话去重和便携设置筛选。
- `src/backend/storage/migrations/025-sync-state.ts` 与 `database.ts` 新增本地设备身份、待推送队列、拉取游标、合并快照及暂缓应用的操作。旧书目与阅读数据原地升级。
- `src/backend/storage/library-backup.ts` 保留已有书库数据，通过 `src/backend/sync/state.ts` 从导出的数据库副本和还原候选中清除设备身份及复制状态。设备凭证文件独立于 SQLite 和书库备份。

远端文件使用版本 1 协议。

| 路径 | 内容 |
| --- | --- |
| `manifest.json` | 协议版本、设备 ID、设备名及最后同步时间 |
| `ops/<deviceId>/<YYYY-MM>.jsonl` | 设备专属的月日志，每行一个有唯一 ID 的操作 |
| `books/<sha256>.meta.json` | 便携书目快照，包含标题、作者、主系列、标签、珍藏及阅读状态 |
| `files/<sha256>.<ext>` | 可选原书，下载后校验 SHA-256 |

进度和标注按更新时间合并，相同时间用设备与操作 ID 打破平局，同一时刻的标注删除优先。已结束会话按会话 ID 去重。主题、字号、排版预设与 TXT 规则使用白名单。窗口偏好、本地字体引用、自定义封面、文件路径和凭证保留在本机。

## 3B 存储和调度

- `src/backend/sync/provider.ts`、`local-folder-provider.ts`、`webdav-provider.ts` 提供统一存储接口、本地同目录临时文件和原子替换、WebDAV Basic Auth 与限流退避。协议行为参考 [RFC 4918](https://datatracker.ietf.org/doc/html/rfc4918)。
- `src/backend/sync/sync-coordinator.ts` 单飞调度、按日志前缀和游标增量回放，使用操作 ID 处理重试。WebDAV PUT 以原内容为前缀更新本设备月日志，其他设备的日志只读。设备列表同时通过日志目录发现，允许并发写清单后在后续同步补齐。
- `src/backend/sync/library-replica.ts` 在本地事务内收集便携变更并合并远端操作。 `src/main/sync-runtime.ts` 管理目标、加密凭证、可选原书和状态。 `src/main/bootstrap/services.ts`、`src/main/index.ts` 与书库服务接入启动后 3 秒拉取、回书库或关书后 5 秒防抖同步、阅读期间定期拉取，以及最多 3 秒的退出补推。

## 3C 设置和阅读提示

- `src/shared/contracts.ts`、`ipc.ts`、`src/preload/index.ts` 和 `src/main/ipc/register-ipc.ts` 接入受验证的设置、目录选择、同步状态和阅读进度事件。WebDAV 密码只由主进程通过 Electron safeStorage 保存和解密。
- `src/renderer/src/features/shell/SyncSettings.tsx` 和 `LibrarySettings.tsx` 提供坚果云、OpenList / AList 和自定义 WebDAV 模板、内容开关、连接测试及同步状态。
- `src/renderer/src/features/reader/RemoteProgressToast.tsx`、`ReaderView.tsx` 和 `useReaderWorkspace.ts` 提供远端进度提示，读者可跳转或忽略。 `src/renderer/src/app/App.tsx` 接收同步后的本地书库更新。

## 验证

- 3A 运行 `pnpm exec vitest run tests/backend/sync-migration.test.ts tests/backend/sync-merge.test.ts` 和 `pnpm typecheck`。迁移、备份隔离和合并现有 5 项用例。
- 3B 运行 `pnpm exec vitest run tests/backend/sync-local-provider.test.ts tests/backend/sync-webdav-provider.test.ts` 和 `pnpm typecheck`。3 项通过，覆盖两个存储实现、限流与双设备交换。
- 3C 运行 `pnpm typecheck`、`pnpm build` 和 `pnpm exec playwright test tests/e2e/phase-3-sync.e2e.ts`。独立 Windows 桌面上的定向 E2E 通过，覆盖设置、凭证不回显、进度和摘录往返、阅读中领先提示与忽略。
- 收尾只运行一次 `pnpm verify`，Vitest 176 个文件、1049 项通过。

## 边界

- 本地 SQLite 是唯一运行数据库。同步位置只保存便携数据，服务器或同步目录的访问权限由用户管理。只有 WebDAV 凭证在应用侧加密，远端摘录和元数据为可读 JSON。
- 月日志目前上限 16 MiB，单个原书传输上限 128 MiB。日志的已回放前缀被外部修改时报告冲突。设备时钟显著偏差会影响按时间合并的结果。
- 设备在尚未获得完整 SHA-256 时会等待本地书源完成校验。原书关闭时，远端独有的书目变更会等待本地导入同一份书。TXT 拆章规则不同可能影响即时跳转的精确定位。
- WebDAV 已用本地协议模拟器验证。坚果云、NAS 和自建网盘网关的实际账号及网络环境需各自验证。
