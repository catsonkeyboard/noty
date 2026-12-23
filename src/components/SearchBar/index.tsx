import { useSelectedRow } from "@/hooks/useSelectedRow";
import { Modal } from "@/components/ui/Modal";
import { useEffect, useRef, useState } from "react";
import { SearchIcon } from "lucide-react";
import { vaultApi } from "@/lib/tauri";
import { vaultRelativePath } from "@/lib/vaultPaths";
import type { SearchHit } from "@/types/vault";
import { useVaultStore } from "@/store/VaultStore";
import { useUiStore } from "@/store/UiStore";
import { useSettingsStore } from "@/store/SettingsStore";
import { useEditorStore } from "@/store/EditorStore";
import { cn } from "@/lib/utils";

const SEARCH_DEBOUNCE_MS = 200;

/** Highlight the first case-insensitive match of `query` inside `text`. */
const Snippet = ({ text, query }: { text: string; query: string }) => {
  const idx = text.toLowerCase().indexOf(query.toLowerCase());
  if (idx < 0 || !query) return <>{text}</>;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="rounded-sm bg-yellow-200 px-0.5 dark:bg-yellow-700/70">
        {text.slice(idx, idx + query.length)}
      </mark>
      {text.slice(idx + query.length)}
    </>
  );
};

const SearchBar = () => {
  const revision = useVaultStore((s) => s.indexRevision);
  const degraded = useVaultStore((s) => s.watchDegraded);
  const [failed, setFailed] = useState(false);
  const open = useUiStore((s) => s.searchOpen);
  const setOpen = useUiStore((s) => s.setSearchOpen);
  const vaultPath = useSettingsStore((s) => s.vaultPath);
  const t = useSettingsStore((s) => s.t);
  const openNote = useEditorStore((s) => s.openNote);

  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [selected, setSelected] = useState(0);
  const selectedRow = useSelectedRow(selected, hits);
  const inputRef = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setHits([]);
      setSelected(0);
      // focus after the overlay is painted
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  useEffect(() => {
    if (!open || !vaultPath) return;
    if (timer.current) clearTimeout(timer.current);
    setHits([]);
    setSelected(0);
    setFailed(false);
    if (!query.trim()) {
      return;
    }
    let cancelled = false;
    timer.current = setTimeout(async () => {
      try {
        const results = await vaultApi.searchVault(vaultPath, query);
        if (!cancelled) {
          setFailed(false);
          setHits(results);
          setSelected(0);
        }
      } catch (e) {
        if (!cancelled) {
          setFailed(true);
          console.error("search failed:", e);
        }
      }
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [query, open, vaultPath, revision]);

  const openHit = (hit: SearchHit) => {
    setOpen(false);
    openNote(hit.path);
  };

  if (!open) return null;

  return (
    <Modal listDialog label={t.searchNotes} onDismiss={() => setOpen(false)}>
      <div
        className="flex max-h-full w-[560px] max-w-full flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-warm"
      >
        <div className="flex items-center gap-2 border-b border-border px-3">
          <SearchIcon size={16} className="text-muted-foreground" />
          <input
            ref={inputRef}
            className="h-11 w-full bg-transparent text-sm outline-none"
            role="combobox"
            aria-controls="search-results"
            aria-expanded={hits.length > 0}
            aria-activedescendant={hits[selected] ? "search-hit-" + selected : undefined}
            aria-label={t.searchNotes}
            placeholder={t.searchPlaceholder}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || !hits.length) return;
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setSelected((s) => Math.min(s + 1, hits.length - 1));
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setSelected((s) => Math.max(s - 1, 0));
              }
              if (e.key === "Enter" && hits[selected]) openHit(hits[selected]);
            }}
          />
        </div>
        <div id="search-results" role="listbox" aria-label={t.searchNotes} className="max-h-[50vh] overflow-y-auto p-1">
          {(degraded || failed) && (
            <p role="status" className="p-2 text-xs text-muted-foreground">
              {failed ? t.indexFailed : t.watchFallback}
            </p>
          )}
          {hits.map((hit, i) => (
            <button
              role="option"
              aria-selected={i === selected}
              id={"search-hit-" + i}
              tabIndex={-1}
              ref={i === selected ? selectedRow : undefined}
              key={`${hit.path}:${hit.line_number}:${i}`}
              className={cn(
                "flex w-full flex-col gap-0.5 rounded-md px-3 py-2 text-left",
                i === selected && "bg-accent text-accent-foreground",
              )}
              onMouseMove={() => setSelected(i)}
              onClick={() => openHit(hit)}
            >
              <span className={cn("max-w-full truncate text-xs", i !== selected && "text-muted-foreground")}>
                {vaultRelativePath(hit.path, vaultPath)}
                {hit.line_number > 0 && `:${hit.line_number}`}
              </span>
              <span className="max-w-full truncate text-sm">
                <Snippet text={hit.snippet} query={query} />
              </span>
            </button>
          ))}
          {query.trim() && hits.length === 0 && (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">
              {t.searchNoResults.replace("{query}", query)}
            </p>
          )}
        </div>
      </div>
    </Modal>
  );
};

export default SearchBar;
