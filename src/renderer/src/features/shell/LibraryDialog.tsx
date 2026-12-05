import { createContext, useContext, useLayoutEffect, useRef, type ReactNode } from "react";

export const LibraryDialogsEnabled = createContext(true);

type Props = {
  className: string;
  labelledBy: string;
  describedBy?: string;
  onDismiss(): void;
  dismissible?: boolean;
  dismissOnBackdrop?: boolean;
  children: ReactNode;
};

/** Library modals share Chromium's top layer and native focus management. */
export function LibraryDialog({
  className,
  labelledBy,
  describedBy,
  onDismiss,
  dismissible = true,
  dismissOnBackdrop = false,
  children,
}: Props) {
  const enabled = useContext(LibraryDialogsEnabled);
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog || !enabled) return;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-dialog-focus]")?.focus({ preventScroll: true });
    return () => dialog.close();
  }, [enabled]);

  return (
    <dialog
      ref={ref}
      className={`library-themed library-dialog ${className}`}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      closedby={dismissible ? (dismissOnBackdrop ? "any" : "closerequest") : "none"}
      onCancel={event => {
        event.preventDefault();
        if (dismissible) onDismiss();
      }}
      onKeyDownCapture={event => {
        if (event.key === "Escape" && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault();
      }}
    >
      {children}
    </dialog>
  );
}
