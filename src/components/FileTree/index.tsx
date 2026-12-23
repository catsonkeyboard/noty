import { useState, useMemo } from "react";
import { FilePlusIcon, FolderPlusIcon, SearchIcon } from "lucide-react";
import { useUiStore } from "@/store/UiStore";
import { useVaultStore } from "@/store/VaultStore";
import { useEditorStore } from "@/store/EditorStore";
import { useSettingsStore } from "@/store/SettingsStore";
import { buildCommands, titleWithShortcut } from "@/lib/commands";
import { pathName } from "@/lib/vaultPaths";
import { ScrollArea } from "@/components/ui/scroll-area";
import TreeItem from "./TreeItem";
import { dirPaths, filterTree } from "./filterTree";

const cmd = (id: string) => buildCommands().find((c) => c.id === id)!;

const FileTree = () => {
  const { focusMode, setSearchOpen } = useUiStore();
  const vaultPath = useSettingsStore((s) => s.vaultPath);
  const t = useSettingsStore((s) => s.t);
  const { tree, error, createNote, createFolder, move, expandDir } = useVaultStore();
  const openNote = useEditorStore((s) => s.openNote);
  const [filter, setFilter] = useState<string>("");
  const shown = useMemo(() => (filter.trim() ? filterTree(tree, filter.trim()) : tree), [tree, filter]);
  const applyFilter = (value: string) => {
    setFilter(value);
    const q = value.trim();
    if (q) for (const p of dirPaths(filterTree(tree, q))) expandDir(p);
  };

  if (!vaultPath) return null;
  const vaultName = pathName(vaultPath) || t.breadcrumbRoot;

  const onNewNote = async () => {
    const path = await createNote(vaultPath, t.untitled);
    if (path) openNote(path, { newTab: true });
  };

  // dropping on the empty area moves an entry to the vault root
  const onRootDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    const from = e.dataTransfer.getData("noty/path");
    if (!from) return;
    await move(from, vaultPath);
  };

  return (
    <section
      inert={!focusMode}
      aria-hidden={!focusMode}
      className={`h-full shrink-0 select-none overflow-hidden border-border transition-[width,transform] duration-200 ease-out motion-reduce:transition-none ${focusMode ? "w-[260px] translate-x-0 border-r" : "w-0 -translate-x-[260px]"}`}
    >
      <div className="flex h-full w-[260px] flex-col">
        <div className="flex items-center justify-between px-3 pt-3 pb-1">
          <span className="truncate text-sm font-semibold" title={vaultName}>
            {vaultName}
          </span>
          <div className="flex items-center gap-1 text-muted-foreground">
            <button
              className="grid h-7 w-7 place-items-center rounded-md hover:bg-accent hover:text-accent-foreground"
              title={titleWithShortcut(cmd("search.toggle"))}
              onClick={() => setSearchOpen(true)}
            >
              <SearchIcon size={15} />
            </button>
            <button
              className="grid h-7 w-7 place-items-center rounded-md hover:bg-accent hover:text-accent-foreground"
              title={titleWithShortcut(cmd("file.new-note"))}
              onClick={onNewNote}
            >
              <FilePlusIcon size={15} />
            </button>
            <button
              className="grid h-7 w-7 place-items-center rounded-md hover:bg-accent hover:text-accent-foreground"
              title={t.newFolder}
              onClick={() => createFolder(vaultPath, t.newFolder)}
            >
              <FolderPlusIcon size={15} />
            </button>
          </div>
        </div>
        <div className="px-3 pb-1">
          <input
            className="h-7 w-full rounded-md border border-input bg-background px-2 text-xs outline-none placeholder:text-muted-foreground focus:border-ring"
            aria-label={t.filterFilesPlaceholder}
            placeholder={t.filterFilesPlaceholder}
            value={filter}
            onChange={(e) => applyFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setFilter("");
            }}
          />
        </div>
        {error && (
          <div className="mx-3 my-1 rounded bg-destructive/10 p-2 text-xs text-destructive">{error}</div>
        )}
        <ScrollArea className="noty-tree min-h-0 flex-1">
          <div
            role="tree"
            aria-label={vaultName}
            tabIndex={shown.length ? 0 : -1}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.tabIndex = 0;
            }}
            onFocus={(e) => {
              // Once inside, Shift+Tab must leave the tree rather than re-enter it.
              const tree = e.currentTarget;
              tree.tabIndex = -1;
              if (e.target !== tree) return;
              const item = tree.querySelector<HTMLElement>('[role="treeitem"][aria-selected="true"]')
                ?? tree.querySelector<HTMLElement>('[role="treeitem"]');
              item?.focus();
            }}
            className="px-2 pb-4 min-h-full"
            onDragOver={(e) => e.preventDefault()}
            onDrop={onRootDrop}
          >
            {focusMode && shown.map((node) => <TreeItem key={node.path} node={node} depth={0} />)}
            {shown.length === 0 && (
              <p className="px-2 py-4 text-xs text-muted-foreground">
                {filter.trim() ? t.noFilesMatched : t.noNotesYet}
              </p>
            )}
          </div>
        </ScrollArea>
      </div>
    </section>
  );
};

export default FileTree;
