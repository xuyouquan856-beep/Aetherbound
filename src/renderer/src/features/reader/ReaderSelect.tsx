import { CaretDown, Check, MagnifyingGlass } from "@phosphor-icons/react";
import { Command } from "cmdk";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

export type ReaderOption = {
  value: string;
  label: string;
  fontFamily?: string;
  disabled?: boolean;
  tone?: "danger";
  description?: string;
  icon?: ReactNode;
};
export function ReaderSelect({
  label,
  value,
  options,
  onChange,
  disabled = false,
  placeholder = "请选择",
  action = false,
}: {
  label: string;
  value: string;
  options: ReaderOption[];
  onChange(value: string): void;
  disabled?: boolean;
  placeholder?: string;
  action?: boolean;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const openRef = useRef(false);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selected = options.find((option) => option.value === value);
  const filtered = options.filter((option) =>
    option.label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  const close = () => {
    openRef.current = false;
    setOpen(false);
    popup.current?.hidePopover();
    trigger.current?.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    if (!open) return;
    const element = popup.current;
    const button = trigger.current;
    if (element && button) {
      const rect = button.getBoundingClientRect();
      const below = window.innerHeight - rect.bottom - 12,
        above = rect.top - 12;
      const available = Math.max(below, above);
      element.style.maxHeight = `${Math.max(40, available)}px`;
      const height = Math.min(element.scrollHeight + 2, available);
      element.style.top = `${below >= height ? rect.bottom + 6 : Math.max(6, rect.top - height - 6)}px`;
    }
    popup.current
      ?.querySelector<HTMLElement>(
        action
          ? '[role="menuitem"]:not(:disabled)'
          : options.length > 8
            ? "input"
            : "[cmdk-root]",
      )
      ?.focus({ preventScroll: true });
  }, [open, action, options.length > 8]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !openRef.current) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, []);
  const show = () => {
    if (disabled || !popup.current || !trigger.current) return;
    const rect = trigger.current.getBoundingClientRect();
    const width = Math.min(
      action ? (options.some((option) => option.description) ? 256 : 208) : 360,
      Math.max(
        action
          ? options.some((option) => option.description)
            ? 256
            : 168
          : 220,
        rect.width,
      ),
      window.innerWidth - 24,
    );
    const below = window.innerHeight - rect.bottom - 12;
    const above = rect.top - 12;
    const estimated = Math.min(
      320,
      options.length * (action ? 34 : 40) +
        (!action && options.length > 8 ? 48 : 12),
    );
    const height = Math.max(80, Math.min(estimated, Math.max(below, above)));
    const boundary = action
      ? trigger.current.closest(".reader-sidebar")?.getBoundingClientRect()
      : null;
    const leftEdge = Math.max(8, boundary?.left ?? 8);
    const rightEdge = Math.min(
      window.innerWidth - 8,
      boundary?.right ?? window.innerWidth - 8,
    );
    Object.assign(popup.current.style, {
      width: `${width}px`,
      maxHeight: `${height}px`,
      left: `${Math.max(leftEdge, Math.min(action ? rect.right - width : rect.left, rightEdge - width))}px`,
      top: `${below >= height ? rect.bottom + 6 : Math.max(8, rect.top - height - 6)}px`,
    });
    setQuery("");
    popup.current.showPopover();
    openRef.current = true;
  };
  useEffect(() => {
    const dismiss = () => {
      if (openRef.current) close();
    };
    const scroll = (event: Event) => {
      if (
        openRef.current &&
        event.target instanceof Node &&
        !popup.current?.contains(event.target) &&
        event.target.contains(trigger.current)
      )
        dismiss();
    };
    window.addEventListener("resize", dismiss);
    window.addEventListener("scroll", scroll, true);
    return () => {
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("scroll", scroll, true);
    };
  }, []);
  return (
    <div className="reader-select">
      <button
        ref={trigger}
        type="button"
        className="reader-select-trigger"
        role={action ? "button" : "combobox"}
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        aria-haspopup={action ? "menu" : "listbox"}
        disabled={disabled}
        onClick={() => (open ? close() : show())}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            show();
          }
        }}
      >
        <span>{selected?.label ?? placeholder}</span>
        <CaretDown size={15} />
      </button>
      <div
        ref={popup}
        id={id}
        popover="auto"
        className="reader-select-popup"
        data-action={action || undefined}
        onToggle={(event) => {
          const visible =
            (event.nativeEvent as ToggleEvent).newState === "open";
          openRef.current = visible;
          setOpen(visible);
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Escape") {
            event.preventDefault();
            close();
          }
        }}
      >
        {open && action ? (
          <div
            role="menu"
            aria-label={label}
            onKeyDown={(event) => {
              if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key))
                return;
              event.preventDefault();
              const buttons = [
                ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
                  "button:not(:disabled)",
                ),
              ];
              const current = buttons.indexOf(
                document.activeElement as HTMLButtonElement,
              );
              const index =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? buttons.length - 1
                    : (current +
                        (event.key === "ArrowDown" ? 1 : -1) +
                        buttons.length) %
                      buttons.length;
              buttons[index]?.focus();
            }}
          >
            {options.map((option, index) => (
              <button
                key={option.value}
                type="button"
                role="menuitem"
                data-tone={option.tone}
                aria-current={value === option.value ? true : undefined}
                aria-label={option.label}
                aria-describedby={
                  option.description ? `${id}-description-${index}` : undefined
                }
                disabled={option.disabled}
                onClick={() => {
                  close();
                  onChange(option.value);
                }}
              >
                {option.icon && (
                  <span className="reader-menu-icon">{option.icon}</span>
                )}
                <span className="reader-menu-copy">
                  <span>{option.label}</span>
                  {option.description && (
                    <small id={`${id}-description-${index}`}>
                      {option.description}
                    </small>
                  )}
                </span>
                {value === option.value && (
                  <Check size={14} aria-hidden="true" />
                )}
              </button>
            ))}
          </div>
        ) : (
          open && (
            <Command
              loop
              shouldFilter={false}
              defaultValue={value}
              tabIndex={-1}
              label={label}
            >
              {options.length > 8 && (
                <div className="reader-select-search">
                  <MagnifyingGlass size={16} />
                  <Command.Input
                    value={query}
                    onValueChange={setQuery}
                    aria-label={`搜索${label}`}
                    placeholder="输入名称筛选…"
                  />
                </div>
              )}
              <Command.List label={label} role={action ? "menu" : "listbox"}>
                <Command.Empty>没有匹配项</Command.Empty>
                {filtered.slice(0, 100).map((option) => (
                  <Command.Item
                    key={option.value}
                    role={action ? "menuitem" : "option"}
                    disabled={option.disabled}
                    value={option.value || "__default__"}
                    onSelect={() => {
                      close();
                      onChange(option.value);
                    }}
                  >
                    <span
                      style={
                        option.fontFamily
                          ? { fontFamily: option.fontFamily }
                          : undefined
                      }
                    >
                      {option.label}
                    </span>
                    {value === option.value && <Check size={16} />}
                  </Command.Item>
                ))}
                {filtered.length > 100 && (
                  <p className="reader-select-hint">
                    显示前 100 项，输入名称可查找全部字体。
                  </p>
                )}
              </Command.List>
            </Command>
          )
        )}
      </div>
    </div>
  );
}
