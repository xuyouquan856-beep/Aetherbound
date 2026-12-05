import type { LibraryImportBatchResult, LibraryImportProgress } from "../../../../shared/contracts.js";
import { ImportFailureDetails, ImportNotice, ImportProgressNotice, summarizeImportItems } from "./ImportNotice.js";

type Props = {
  active: boolean;
  progress: LibraryImportProgress | null;
  result: LibraryImportBatchResult | null;
  onDismiss(): void;
  onChooseEncoding?(): void;
};

export function FileImportSummary({ active, progress, result, onDismiss, onChooseEncoding }: Props) {
  if (active) return <ImportProgressNotice label="书籍文件导入进度" waiting="正在准备书籍文件" progress={progress} />;
  if (!result || result.status === "cancelled") return null;

  const { imported, duplicate, preparing, failures } = summarizeImportItems(result.items);
  const canChooseEncoding = onChooseEncoding && failures.some(item => item.errorCode === "TXT_ENCODING_UNCERTAIN");
  return (
    <ImportNotice label="书籍文件导入结果" title="书籍文件导入完成" tone={failures.length ? "warning" : "success"}
      onDismiss={onDismiss} actions={failures.length > 0 && <>
        {canChooseEncoding && <button type="button" className="text-action import-notice__action"
          onClick={onChooseEncoding}>选择 TXT 编码</button>}
        <ImportFailureDetails failures={failures} />
      </>}>
      <span>新加入 {imported} · 已有 {duplicate} · 失败 {failures.length}</span>
      {preparing > 0 && <span>{preparing} 本 EPUB 已提交准备，最新状态可在书架查看。</span>}
    </ImportNotice>
  );
}
