import type { FolderCollectionImportProgress, FolderCollectionImportResult } from "../../../../shared/contracts.js";
import { sanitizePublicReaderText } from "../../errors/public-error.js";
import { ImportFailureDetails, ImportNotice, ImportProgressNotice, summarizeImportItems } from "./ImportNotice.js";

type Props = {
  active: boolean;
  progress: FolderCollectionImportProgress | null;
  result: FolderCollectionImportResult | null;
  onDismiss(): void;
};

export function FolderImportSummary({ active, progress, result, onDismiss }: Props) {
  if (active) return <ImportProgressNotice label="文件夹导入进度" waiting="正在准备导入文件夹" progress={progress} />;
  if (!result || result.status === "cancelled") return null;
  if (result.status === "empty") return (
    <ImportNotice label="文件夹导入结果" title="文件夹中没有可导入的 EPUB 或 TXT" onDismiss={onDismiss}>
      <span>{sanitizePublicReaderText(result.folderName)} 未创建珍藏。</span>
    </ImportNotice>
  );

  const { imported, duplicate, preparing, failures } = summarizeImportItems(result.items);
  const title = result.status === "completed"
    ? `已加入《${sanitizePublicReaderText(result.collection.name)}》`
    : result.status === "organized"
      ? `已按 ${result.collections.length} 个珍藏整理`
      : `《${sanitizePublicReaderText(result.folderName)}》未能导入`;

  return (
    <ImportNotice label="文件夹导入结果" title={title} tone={failures.length || result.status === "failed" ? "warning" : "success"}
      onDismiss={onDismiss} actions={<ImportFailureDetails failures={failures} />}>
      <span>新加入 {imported} · 已有 {duplicate} · 忽略 {result.ignoredEntries} · 失败 {failures.length}</span>
      {result.status === "organized" && result.rootFiles > 0 && <span>根目录 {result.rootFiles} 本未自动归类</span>}
      {preparing > 0 && <span>{preparing} 本 EPUB 已提交准备，最新状态可在书架查看。</span>}
    </ImportNotice>
  );
}
