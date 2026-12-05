import { dialog, shell } from "electron";
import type { RecycleRecovery } from "../../backend/library/recycle-original.js";

export async function showOriginalRecovery(entries: RecycleRecovery[]) {
  if (!entries.length) return;
  const open = entries[0]!;
  const { response } = await dialog.showMessageBox({
    type: entries.some(entry => entry.unresolved) ? "warning" : "info",
    title: "原件回收恢复",
    message: "请核对以下书籍原件",
    detail: entries.map(entry => entry.unresolved
      ? `恢复记录尚未结案，相关原件读取已暂停。请检查该位置或系统回收站，修复后重新启动。无法确定关联书目时，会暂停所有原件读取。\n${entry.path}`
      : `原路径已被占用，原件已恢复到\n${entry.path}`).join("\n\n"),
    buttons: ["打开文件所在文件夹", "关闭"],
    defaultId: 1,
    cancelId: 1,
  });
  if (response === 0) shell.showItemInFolder(open.path);
}
