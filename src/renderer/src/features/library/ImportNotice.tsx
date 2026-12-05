import { CheckCircle, Info, WarningCircle, X } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import type { LibraryImportItemResult, LibraryImportProgress } from "../../../../shared/contracts.js";
import { sanitizePublicReaderText } from "../../errors/public-error.js";

type ImportFailure = Extract<LibraryImportItemResult, { status: "failed" | "unsupported" }>;

export function summarizeImportItems(items: LibraryImportItemResult[]) {
  let imported = 0;
  let duplicate = 0;
  let preparing = 0;
  const failures: ImportFailure[] = [];
  for (const item of items) {
    if (item.status === "failed" || item.status === "unsupported") {
      failures.push(item);
      continue;
    }
    if (item.status === "imported") imported += 1;
    else duplicate += 1;
    if (item.book.format === "epub" &&
      (item.book.preparationStatus === "queued" || item.book.preparationStatus === "preparing")) {
      preparing += 1;
    }
  }
  return { imported, duplicate, preparing, failures };
}

export function ImportNotice({ label, title, tone = "info", children, actions, onDismiss }: {
  label: string;
  title: string;
  tone?: "info" | "success" | "warning";
  children?: ReactNode;
  actions?: ReactNode;
  onDismiss?(): void;
}) {
  const Icon = tone === "success" ? CheckCircle : tone === "warning" ? WarningCircle : Info;
  return (
    <div className="import-notice" data-tone={tone}>
      <Icon className="import-notice__icon" size={18} weight="duotone" aria-hidden="true" />
      <div className="import-notice__body">
        <div className="import-notice__status" role="status" aria-label={label}>
          <strong title={title}>{title}</strong>
          {children}
        </div>
        {actions && <div className="import-notice__actions">{actions}</div>}
      </div>
      {onDismiss && <button className="icon-button import-notice__dismiss" type="button"
        aria-label="关闭导入结果" onClick={onDismiss}><X size={16} aria-hidden="true" /></button>}
    </div>
  );
}

export function ImportProgressNotice({ label, waiting, progress }: {
  label: string;
  waiting: string;
  progress: LibraryImportProgress | null;
}) {
  const measured = progress && progress.total > 0 ? progress : null;
  const fileName = progress?.fileName ? sanitizePublicReaderText(progress.fileName) : null;
  return (
    <ImportNotice label={label} title={measured ? `正在导入 ${measured.processed} / ${measured.total}` : waiting}>
      {fileName && <span className="import-notice__filename" title={fileName}>{fileName}</span>}
      {measured && <progress className="import-notice__track" aria-hidden="true"
        value={measured.processed} max={measured.total} />}
    </ImportNotice>
  );
}

export function ImportFailureDetails({ failures }: { failures: ImportFailure[] }) {
  if (!failures.length) return null;
  const shownFailures = failures.slice(0, 5);
  return (
    <details className="import-notice__details">
      <summary>查看失败详情</summary>
      <ul tabIndex={0} aria-label="导入失败条目">
        {shownFailures.map((item, index) => (
          <li key={`${item.fileName}:${index}`}>
            {sanitizePublicReaderText(item.fileName)} · {item.errorCode}
            {item.status === "failed" ? ` · ${sanitizePublicReaderText(item.message)}` : ""}
          </li>
        ))}
        {failures.length > shownFailures.length && <li>另有 {failures.length - shownFailures.length} 项失败</li>}
      </ul>
    </details>
  );
}
