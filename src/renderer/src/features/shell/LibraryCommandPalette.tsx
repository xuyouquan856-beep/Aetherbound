import { BookOpen, MagnifyingGlass, X } from "@phosphor-icons/react";
import { Command } from "cmdk";
import { useMemo, useState } from "react";
import type { BookSummary } from "../../../../shared/contracts.js";
import { getBookToContinue } from "../library/continue-reading.js";
import { scoreBookQuery } from "../library/matchesBookQuery.js";
import { LibraryDialog } from "./LibraryDialog.js";
import "./library-command-palette.css";

export type LibraryCommand = {
  id: string;
  label: string;
  keywords?: string;
  detail?: string;
  run(): void;
};

type Props = {
  books: readonly BookSummary[];
  commands: readonly LibraryCommand[];
  onOpenBook(book: BookSummary): void;
  onClose(): void;
};

const BOOK_LIMIT = 12;

function rankMatchingBooks(books: readonly BookSummary[], search: string) {
  if (!search) return [];
  const buckets: BookSummary[][] = [[], [], [], [], [], []];
  for (const book of books) {
    const bucket = buckets[scoreBookQuery(book, search)];
    if (bucket && bucket.length < BOOK_LIMIT) bucket.push(book);
  }
  return buckets.reverse().flat().slice(0, BOOK_LIMIT);
}

export default function LibraryCommandPalette({ books, commands, onOpenBook, onClose }: Props) {
  const [query, setQuery] = useState("");
  const search = query.trim().toLocaleLowerCase();
  const continuation = useMemo(() => getBookToContinue(books), [books]);
  const actions = continuation ? [{
    id: "continue",
    label: "继续阅读",
    keywords: "续读 resume",
    detail: continuation.title,
    run: () => onOpenBook(continuation),
  }, ...commands] : commands;
  const matchingActions = actions.filter(action =>
    [action.label, action.keywords ?? ""].some(value => value.toLocaleLowerCase().includes(search)));
  const matchingBooks = useMemo(() => rankMatchingBooks(books, search), [books, search]);
  const hasExactTitle = matchingBooks[0]?.title.toLocaleLowerCase() === search;
  const hasActionLabel = matchingActions.some(action => action.label.toLocaleLowerCase().includes(search));
  const booksFirst = hasExactTitle && !hasActionLabel;

  function execute(action: () => void) {
    onClose();
    action();
  }

  const actionGroup = matchingActions.length > 0 && (
    <Command.Group key="actions" heading="命令">
      {matchingActions.map(action => (
        <Command.Item key={action.id} value={`action:${action.id}`} onSelect={() => execute(action.run)}>
          <span>{action.label}</span>
          {action.detail && <small>{action.detail}</small>}
        </Command.Item>
      ))}
    </Command.Group>
  );
  const bookGroup = matchingBooks.length > 0 && (
    <Command.Group key="books" heading="书籍">
      {matchingBooks.map(book => (
        <Command.Item key={book.id} value={`book:${book.id}`} onSelect={() => execute(() => onOpenBook(book))}>
          <BookOpen size={17} aria-hidden="true" />
          <span>{book.title}</span>
          <small>{book.author && `${book.author} · `}{book.availabilityStatus === "available" ? book.format.toUpperCase() : "需重新定位"}</small>
        </Command.Item>
      ))}
    </Command.Group>
  );

  return (
    <LibraryDialog
      className="library-command-palette"
      labelledBy="library-command-title"
      onDismiss={onClose}
      dismissOnBackdrop
    >
      <header className="library-command-palette__header">
        <h2 id="library-command-title">快捷命令</h2>
        <button className="icon-button" type="button" aria-label="关闭快捷命令" onClick={onClose}><X size={18} /></button>
      </header>
      <Command label="搜索快捷命令或书籍" shouldFilter={false} loop vimBindings={false}>
        <div className="library-command-palette__search">
          <MagnifyingGlass size={19} aria-hidden="true" />
          <Command.Input data-dialog-focus value={query} onValueChange={setQuery} maxLength={200} placeholder="搜索命令、书名或作者" />
        </div>
        <Command.List label="快捷命令和书籍">
          {booksFirst ? [bookGroup, actionGroup] : [actionGroup, bookGroup]}
          <Command.Empty>没有匹配结果</Command.Empty>
        </Command.List>
      </Command>
    </LibraryDialog>
  );
}
