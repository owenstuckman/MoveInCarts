"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";

export type ComboboxOption = {
  /** What lands in the input, and what the form submits. */
  value: string;
  /** Secondary text — a cart's building, say. Also searched. */
  hint?: string | null;
};

/**
 * A text input with a real dropdown of choices underneath it.
 *
 * The native `<datalist>` this replaces looked like a browser autocomplete
 * suggestion rather than a control staff could see and click: Chrome renders it
 * as a thin menu, Safari barely renders it at all, and none of it is styleable.
 * At a desk with a line of people, the list of available carts has to be
 * visible and tappable.
 *
 * It is deliberately still an `<input>`, not a `<select>`: typing "37" and
 * pressing Enter has to keep working, because that is how the desk actually
 * runs. The highlight therefore starts at *nothing* — Enter submits the form
 * unless someone has arrowed onto an option first.
 */
export function Combobox({
  options,
  value,
  onValueChange,
  layout = "list",
  emptyText = "No matches",
  inputRef,
  className,
  name,
  id,
  placeholder,
  required,
  disabled,
  ariaLabel,
  ariaInvalid,
  ariaDescribedBy,
  autoFocus,
  onCommit,
  onEscape,
}: {
  options: ComboboxOption[];
  value: string;
  onValueChange: (next: string) => void;
  /** `grid` packs short values (cart numbers) into tiles; `list` is one per row. */
  layout?: "grid" | "list";
  emptyText?: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  className?: string;
  name?: string;
  id?: string;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  ariaInvalid?: boolean;
  ariaDescribedBy?: string;
  autoFocus?: boolean;
  /** Fired when focus leaves the whole control, or Enter is pressed on a row. */
  onCommit?: (value: string) => void;
  /** Fired on Escape. Return true if you handled it (stops it bubbling). */
  onEscape?: () => boolean | void;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const ownRef = useRef<HTMLInputElement>(null);
  const input = inputRef ?? ownRef;
  const listId = useId();

  // Typing narrows the list, but a value that exactly matches an option means
  // the pick is already made — show everything again so it can be changed.
  const matches = useMemo(() => {
    const needle = value.trim().toLowerCase();
    if (!needle) return options;
    if (options.some((o) => o.value.toLowerCase() === needle)) return options;
    return options.filter(
      (o) =>
        o.value.toLowerCase().includes(needle) ||
        (o.hint ?? "").toLowerCase().includes(needle),
    );
  }, [options, value]);

  // A narrowing list can leave the highlight past the end of it.
  useEffect(() => {
    setActive((current) => (current >= matches.length ? -1 : current));
  }, [matches.length]);

  useEffect(() => {
    if (active < 0) return;
    listRef.current
      ?.querySelector(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  function choose(option: ComboboxOption) {
    onValueChange(option.value);
    setOpen(false);
    setActive(-1);
    input.current?.focus();
    onCommit?.(option.value);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setActive(event.key === "ArrowDown" ? 0 : matches.length - 1);
        return;
      }
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((current) => {
        if (matches.length === 0) return -1;
        const next = current + step;
        if (next < 0) return matches.length - 1;
        if (next >= matches.length) return 0;
        return next;
      });
      return;
    }

    if (event.key === "Enter") {
      // Only intercept Enter when someone has arrowed onto a row. Otherwise it
      // belongs to the form — "type the number, hit Enter" must stay intact.
      if (open && active >= 0 && matches[active]) {
        event.preventDefault();
        choose(matches[active]);
      }
      return;
    }

    if (event.key === "Escape") {
      if (open) {
        // Close the menu without also cancelling whatever the page does with
        // Escape — one press, one effect.
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        setActive(-1);
        return;
      }
      if (onEscape?.()) event.stopPropagation();
      return;
    }

    if (event.key === "Tab") {
      setOpen(false);
      setActive(-1);
    }
  }

  return (
    <div
      ref={rootRef}
      className="relative"
      onBlur={(event) => {
        // Ignore focus moving inside the control (the toggle button).
        if (rootRef.current?.contains(event.relatedTarget as Node | null)) return;
        setOpen(false);
        setActive(-1);
        onCommit?.(value);
      }}
    >
      <input
        ref={input}
        id={id}
        name={name}
        value={value}
        required={required}
        disabled={disabled}
        placeholder={placeholder}
        autoFocus={autoFocus}
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={
          open && active >= 0 ? `${listId}-${active}` : undefined
        }
        aria-label={ariaLabel}
        aria-invalid={ariaInvalid}
        aria-describedby={ariaDescribedBy}
        className={className}
        onChange={(event) => {
          onValueChange(event.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onMouseDown={() => setOpen(true)}
        onKeyDown={handleKeyDown}
      />

      {options.length > 0 && (
        <button
          type="button"
          tabIndex={-1}
          aria-hidden
          disabled={disabled}
          // Keeps focus on the input, so the caret never leaves the field.
          onMouseDown={(event) => {
            event.preventDefault();
            setOpen((current) => !current);
            input.current?.focus();
          }}
          className="absolute inset-y-0 right-0 flex w-8 items-center justify-center text-stone-400 transition hover:text-stone-600 disabled:opacity-40"
        >
          <svg viewBox="0 0 20 20" className="h-4 w-4" fill="currentColor">
            <path d="M5.5 7.5 10 12l4.5-4.5z" />
          </svg>
        </button>
      )}

      {open && (
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          className="absolute left-0 top-full z-30 mt-1 max-h-64 w-full min-w-56 overflow-y-auto rounded-md border border-stone-300 bg-white p-1.5 shadow-lg"
        >
          {matches.length === 0 ? (
            <p className="px-2 py-3 text-center text-sm text-stone-500">
              {emptyText}
            </p>
          ) : (
            <div
              className={
                layout === "grid"
                  ? "grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-1.5"
                  : "flex flex-col gap-0.5"
              }
            >
              {matches.map((option, index) => {
                const selected = option.value === value;
                const highlighted = index === active;
                return (
                  <button
                    key={option.value}
                    id={`${listId}-${index}`}
                    data-index={index}
                    type="button"
                    tabIndex={-1}
                    role="option"
                    aria-selected={selected}
                    // preventDefault keeps focus in the input, so a click never
                    // fires the blur-commit path before the pick registers.
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => choose(option)}
                    onMouseEnter={() => setActive(index)}
                    className={
                      layout === "grid"
                        ? `flex flex-col items-center justify-center rounded-md border px-1 py-2 transition ${
                            highlighted
                              ? "border-maroon-500 bg-maroon-50"
                              : selected
                                ? "border-maroon-300 bg-white"
                                : "border-stone-200 bg-white hover:border-stone-300"
                          }`
                        : `flex items-center justify-between gap-2 rounded px-2.5 py-2 text-left text-sm transition ${
                            highlighted
                              ? "bg-maroon-50 text-maroon-700"
                              : "text-stone-700 hover:bg-stone-100"
                          }`
                    }
                  >
                    <span
                      className={
                        layout === "grid"
                          ? "font-semibold tabular-nums leading-tight"
                          : "font-medium"
                      }
                    >
                      {option.value}
                    </span>
                    {option.hint && (
                      <span
                        className={
                          layout === "grid"
                            ? "mt-0.5 line-clamp-1 text-[0.625rem] leading-tight text-stone-500"
                            : "text-xs text-stone-500"
                        }
                      >
                        {option.hint}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
