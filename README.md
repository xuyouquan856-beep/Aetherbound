# Aetherbound

Aetherbound 是面向 Windows 的本地 TXT / EPUB 阅读器。它提供书库、珍藏、文件夹扫描、阅读进度、书签、摘录、笔记、书内与全库正文搜索、EPUB 脚注预览和图片目录，以及字体管理、排版预设、词典、阅读统计与自动滚动。阅读界面与书库界面分开，书库使用夜空、银蓝色文字和蝴蝶动效。

## 安装

在 [GitHub Releases](https://github.com/xuyouquan856-beep/Aetherbound/releases) 下载 `Aetherbound-Setup-*-x64.exe` 并运行。ZIP 可解压后直接运行。更新时请手动下载新版安装包。

安装程序只包含应用程序，不包含小说文件或个人书库。默认数据库与 EPUB 阅读缓存位于当前用户的 `%APPDATA%\Aetherbound`。原始 TXT / EPUB 文件仍保存在你选择的文件夹中；移除书目时，只有明确选择“同时删除原始文件”才会尝试把原文件移入系统回收站。卸载程序不会删除用户数据。

已有书库的用户应先关闭旧版，再安装新版。升级前建议备份 `%APPDATA%\Aetherbound` 和原始书籍文件夹；如果用户目录被链接到别的磁盘，也要保留链接目标。开发或测试时可通过 `READER_DATA_ROOT` 指定独立的数据目录。

## 快捷入口

- 书库里按 `Ctrl+K` 可按书名、作者找书，继续阅读或打开摘录库。
- 左侧「全库搜索」查找所有已索引书籍的正文，点击结果回到原文。
- 阅读时按 `V` 打开外观设置，可选择实际系统字体、导入字体、保存预设；EPUB 可切换原书排版。
- 选中文字后点击「查词」，或从阅读工具栏打开词典。滚动阅读模式下可从工具栏开启自动滚动，手动操作会暂停。
- Windows 安装版支持在资源管理器的「打开方式」中选 Aetherbound 打开 TXT／EPUB。应用会登记书目，原件留在原路径。也可以将绝对文件路径作为命令行参数传给目录版。
- 在摘录详情中点击「发送到 Obsidian」。首次填写资料库名称或 ID，以及资料库中的 Markdown 路径，例如 `阅读/Aetherbound 摘录.md`。发送会请求 Obsidian 追加正文、出处及回跳链接。安装版处理摘录链接，源书暂不可用时会显示保留下来的摘录。

字体、脚注、词库格式和统计边界见 [Beta.14 阅读功能说明](docs/reader-features-2026-11-24.md)。

阅读导航、双侧栏、分组外观设置与新批注流程见 [Beta.15 阅读工作区说明](docs/reader-workspace-guide-2026-11-24.md)。

Beta.16 将标记与笔记合为批注，并改用原文旁编辑；最新用法见 [批注与收藏说明](docs/reader-record-interaction-2026-11-25.md)。

Beta.17 的自动分栏、紧凑侧栏和约 50%—300% 界面缩放见 [阅读界面自适应说明](docs/reader-responsive-2026-11-25.md)。

Beta.18 解除了原生窗口的旧尺寸限制，可拖到 480×360，详见 [小窗口阅读说明](docs/reader-small-window-2026-11-25.md)。

Beta.19 保留设置子页返回时的滚动位置，并更新侧栏图标和备份入口。各版本改动见 [更新日志](CHANGELOG.md)。

## 开发与验证

需要 Node.js 22、pnpm 10 和 Windows x64。

```powershell
pnpm install --frozen-lockfile
pnpm dev
pnpm verify
pnpm package:win
```

`pnpm package:win` 生成完整的 NSIS 安装程序和 ZIP，输出到 `release/distribution/`。`pnpm package:dir` 只生成可运行的解压目录。打包结果、测试数据、个人书库和设计阶段使用的真实书籍封面均不进入源码仓库。

发布检查见 [docs/release-checklist.md](docs/release-checklist.md)。

## 数据与权限

应用在本机处理书籍，默认不上传书籍内容，也不包含账户或遥测。本地词库查询不联网；主动点击「联网查英文」时，将当前词语发送到 Dictionary API 获取英文释义。出处链接由用户交给系统浏览器。主动发送到 Obsidian 时，应用会通过系统协议把所选摘录交给其目标笔记。渲染界面没有 Node.js 文件系统权限。EPUB 阅读内容与应用界面隔离。

## 许可证

源码与本仓库中的原创素材按 [MIT License](LICENSE) 发布。用户自行导入的书籍与封面不属于本仓库。
