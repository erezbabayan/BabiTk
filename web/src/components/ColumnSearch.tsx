import { useEffect, useRef, type FormEvent } from "react";

/** Logo order: orange → blue → slate */
export type ColumnSearchTone = "orange" | "blue" | "slate";

const SEARCH_DEBOUNCE_MS = 300;

interface ColumnSearchProps {
  value: string;
  onChange: (value: string) => void;
  activeQuery: string;
  onSearch: () => void;
  onClear: () => void;
  placeholder: string;
  tone: ColumnSearchTone;
  loading?: boolean;
  inline?: boolean;
}

function SearchIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="2" />
      <path d="M16 16l5 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function ColumnSearch({
  value,
  onChange,
  activeQuery,
  onSearch,
  onClear,
  placeholder,
  tone,
  loading = false,
  inline = false,
}: ColumnSearchProps) {
  const isActive = activeQuery.trim().length > 0 || value.trim().length > 0;
  const timerRef = useRef<number | null>(null);
  const onSearchRef = useRef(onSearch);
  onSearchRef.current = onSearch;

  function cancelTimer() {
    if (timerRef.current != null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }

  function searchNow() {
    cancelTimer();
    onSearchRef.current();
  }

  function scheduleSearch() {
    cancelTimer();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      onSearchRef.current();
    }, SEARCH_DEBOUNCE_MS);
  }

  useEffect(() => () => cancelTimer(), []);

  function handleChange(next: string) {
    onChange(next);
    if (next.trim()) {
      scheduleSearch();
    } else {
      cancelTimer();
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (value.trim()) {
      searchNow();
    } else if (isActive) {
      onClear();
    }
  }

  function handleClear() {
    cancelTimer();
    onChange("");
    onClear();
  }

  return (
    <form
      onSubmit={handleSubmit}
      className={`board-search board-search--${tone} relative mb-0 w-full min-w-0 ${inline ? "" : ""}`}
      data-babitk-column-search="true"
    >
      <span className="board-search-icon" aria-hidden>
        <SearchIcon />
      </span>
      <input
        type="search"
        value={value}
        onChange={(e) => handleChange(e.target.value)}
        placeholder={placeholder}
        className="board-search-input"
        dir="rtl"
        aria-label={placeholder}
      />
      {loading ? (
        <span className="board-search-spinner" aria-hidden>
          …
        </span>
      ) : null}
      {isActive ? (
        <button type="button" className="board-search-clear" onClick={handleClear} aria-label="נקה חיפוש">
          ×
        </button>
      ) : null}
    </form>
  );
}
