import { KeyboardEvent, useEffect, useRef, useState } from "react";

export interface SearchableOption {
  id: string;
  code: string;
  name: string;
}

/**
 * A text-input combobox that filters `options` by code OR name as the user
 * types — native `<select>` typeahead only jump-matches from the start of
 * the visible label, so it can't find e.g. "ACME" by typing "acm" once the
 * list is long. Click-outside closes the dropdown; selecting an option
 * shows "CODE — Name" the same way the old `<select>` did.
 */
export function SearchableSelect({
  options,
  value,
  onChange,
  placeholder,
  required,
  disabled,
}: {
  options: SearchableOption[];
  value: string;
  onChange: (id: string) => void;
  placeholder: string;
  required?: boolean;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  // Row the arrow keys / mouse are on; Enter picks it.
  const [active, setActive] = useState(0);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const dropRef = useRef<HTMLDivElement>(null);
  // The list is positioned against the viewport so a scrolling/overflow parent (e.g. the invoice line-items box)
  // can not clip it; it opens upward when there is more room above, and sizes itself to the space available.
  const [pos, setPos] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null);

  function place() {
    const rect = inputRef.current?.getBoundingClientRect();
    if (!rect) return;
    const below = window.innerHeight - rect.bottom - 12;
    const above = rect.top - 12;
    const openUp = below < 220 && above > below;
    const maxHeight = Math.max(120, Math.min(340, openUp ? above : below));
    const width = Math.max(rect.width, 280);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    setPos({ top: openUp ? Math.max(8, rect.top - maxHeight - 2) : rect.bottom + 2, left, width, maxHeight });
  }

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    }
    const openedAt = Date.now();
    function onScroll(e: Event) {
      // the browser may scroll the field into view as it gains focus; ignore that first moment
      if (Date.now() - openedAt < 300) return;
      // scrolling inside the list itself must not close it
      if (dropRef.current && e.target instanceof Node && dropRef.current.contains(e.target)) return;
      setOpen(false);
      setQuery("");
    }
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [open]);

  const selected = options.find((o) => o.id === value);
  // Capitals, spaces and punctuation do not matter: "alnokhaba" finds "Al Nokhaba" and "AL-NOKHABA".
  const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const q = norm(query);
  const filtered = q ? options.filter((o) => norm(o.code).includes(q) || norm(o.name).includes(q)) : options;

  // keep the highlighted row visible while moving with the keyboard
  useEffect(() => {
    const list = dropRef.current;
    const row = list?.children[active] as HTMLElement | undefined;
    if (!list || !row) return;
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight;
  }, [active, open, pos]);

  function openList() {
    place();
    setOpen(true);
    setQuery("");
    setActive(Math.max(0, options.findIndex((o) => o.id === value)));
  }

  function choose(id: string) {
    onChange(id);
    setOpen(false);
    setQuery("");
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return openList();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((i) => Math.max(0, Math.min(filtered.length - 1, i + step)));
    } else if (e.key === "Enter") {
      // pick the row; never submit the surrounding form from this box
      e.preventDefault();
      if (open && filtered[active]) choose(filtered[active].id);
    } else if ((e.key === "Escape" && open) || e.key === "Tab") {
      setOpen(false);
      setQuery("");
    }
  }

  return (
    <div ref={wrapperRef} style={{ position: "relative" }}>
      <input
        ref={inputRef}
        value={open ? query : selected ? `${selected.code} — ${selected.name}` : ""}
        onFocus={openList}
        onClick={() => {
          if (!open) openList();
        }}
        onKeyDown={onKeyDown}
        onChange={(e) => {
          if (!open) {
            place();
            setOpen(true);
          }
          setQuery(e.target.value);
          setActive(0);
        }}
        placeholder={placeholder}
        required={required && !value}
        disabled={disabled}
        autoComplete="off"
      />
      {open && pos && (
        <div
          ref={dropRef}
          style={{
            position: "fixed",
            top: pos.top,
            left: pos.left,
            width: pos.width,
            zIndex: 500,
            background: "#fff",
            border: "1px solid #d0d5dd",
            borderRadius: 6,
            boxShadow: "0 2px 8px rgba(0,0,0,0.15)",
            maxHeight: pos.maxHeight,
            overflowY: "auto",
          }}
        >
          {filtered.length === 0 && <div style={{ padding: "8px 10px", color: "#667085", fontSize: 13 }}>No matches</div>}
          {filtered.map((o, i) => (
            <div
              key={o.id}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(o.id);
              }}
              onMouseMove={() => setActive(i)}
              style={{
                padding: "6px 10px",
                fontSize: 13,
                cursor: "pointer",
                background: i === active ? "#dbe8ff" : o.id === value ? "#eef4ff" : undefined,
              }}
            >
              {o.code} — {o.name}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
