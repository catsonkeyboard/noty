import { useEffect, useRef, useState } from "react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  FileTextIcon,
  FolderIcon,
} from "lucide-react";
import type { TreeNode } from "@/types/vault";
import { useVaultStore } from "@/store/VaultStore";
import { useEditorStore } from "@/store/EditorStore";
import { useSettingsStore } from "@/store/SettingsStore";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { cn } from "@/lib/utils";

type Props = {
  node: TreeNode;
  depth: number;
};

const TreeItem = ({ node, depth }: Props) => {
  const { expandedDirs, revealedPath, toggleDir, createNote, createFolder, rename, remove, move } =
    useVaultStore();
  const activePath = useEditorStore((s) => s.activePath);
  const openNote = useEditorStore((s) => s.openNote);
  const t = useSettingsStore((s) => s.t);

  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const expanded = expandedDirs.has(node.path);
  const displayName = node.is_dir ? node.name : node.name.replace(/\.md$/, "");
  const revealed = revealedPath === node.path;
  const itemRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (revealed) itemRef.current?.scrollIntoView({ block: "center" });
  }, [revealed]);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  const submitRename = async () => {
    const value = inputRef.current?.value.trim();
    setEditing(false);
    if (!value || value === displayName) return;
    await rename(node.path, value);
  };

  const onClick = (e: React.MouseEvent) => {
    if (editing) return;
    if (node.is_dir) toggleDir(node.path);
    // Cmd (macOS) / Ctrl (Windows) + click opens in a new tab
    else openNote(node.path, { newTab: e.metaKey || e.ctrlKey });
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (editing || event.target !== event.currentTarget || event.nativeEvent.isComposing) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (node.is_dir) toggleDir(node.path);
      else void openNote(node.path, { newTab: event.metaKey || event.ctrlKey });
      return;
    }
    if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const tree = event.currentTarget.closest('[role="tree"]');
    if (!tree) return;
    const rows = Array.from(tree.querySelectorAll<HTMLElement>('[role="treeitem"]'));
    const i = rows.indexOf(event.currentTarget);
    switch (event.key) {
      case "ArrowDown": rows[i + 1]?.focus(); break;
      case "ArrowUp": rows[i - 1]?.focus(); break;
      case "Home": rows[0]?.focus(); break;
      case "End": rows.at(-1)?.focus(); break;
      case "ArrowRight":
        if (node.is_dir && !expanded) toggleDir(node.path);
        else if (rows[i + 1]?.getAttribute("aria-level") === String(depth + 2)) rows[i + 1].focus();
        break;
      case "ArrowLeft":
        if (node.is_dir && expanded) toggleDir(node.path);
        else rows.slice(0, i).findLast((row) => row.getAttribute("aria-level") === String(depth))?.focus();
        break;
    }
  };

  const onNewNote = async () => {
    const path = await createNote(node.path, t.untitled);
    if (path) openNote(path, { newTab: true });
  };

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    const from = e.dataTransfer.getData("noty/path");
    if (!from || from === node.path) return;
    await move(from, node.path);
  };

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger>
          <div
            ref={itemRef}
            role="treeitem"
            tabIndex={-1}
            aria-level={depth + 1}
            aria-expanded={node.is_dir ? expanded : undefined}
            aria-selected={node.path === activePath}
            title={displayName}
            onKeyDown={onKeyDown}
            draggable={!editing}
            onDragStart={(e) => {
              e.dataTransfer.setData("noty/path", node.path);
              e.dataTransfer.effectAllowed = "move";
            }}
            onDragOver={
              node.is_dir
                ? (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setDragOver(true);
                  }
                : undefined
            }
            onDragLeave={node.is_dir ? () => setDragOver(false) : undefined}
            onDrop={node.is_dir ? onDrop : undefined}
            onClick={onClick}
            className={cn(
              "flex items-center gap-1.5 rounded-md px-2 py-1 text-sm cursor-pointer select-none",
              "hover:bg-accent hover:text-accent-foreground hover:[&_svg]:text-accent-foreground",
              activePath === node.path && "bg-muted",
              dragOver && "bg-accent ring-1 ring-ring",
              revealed && "bg-accent/15"
            )}
            style={{ paddingLeft: `${8 + depth * 14}px` }}
          >
            {node.is_dir ? (
              <>
                {expanded ? (
                  <ChevronDownIcon size={14} className="shrink-0" />
                ) : (
                  <ChevronRightIcon size={14} className="shrink-0" />
                )}
                <FolderIcon size={14} className="shrink-0 text-muted-foreground" />
              </>
            ) : (
              <FileTextIcon
                size={14}
                className="ml-[18px] shrink-0 text-muted-foreground"
              />
            )}
            {editing ? (
              <input
                ref={inputRef}
                aria-label={t.rename}
                defaultValue={displayName}
                className="w-full bg-transparent outline-none ring-1 ring-ring rounded px-1"
                onClick={(e) => e.stopPropagation()}
                onBlur={submitRename}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "Enter") submitRename();
                  if (e.key === "Escape") setEditing(false);
                }}
              />
            ) : (
              <span className="min-w-0 truncate">{displayName}</span>
            )}
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent>
          {node.is_dir && (
            <>
              <ContextMenuItem onClick={onNewNote}>{t.newNote}</ContextMenuItem>
              <ContextMenuItem onClick={() => createFolder(node.path, t.newFolder)}>
                {t.newFolder}
              </ContextMenuItem>
              <ContextMenuSeparator />
            </>
          )}
          <ContextMenuItem onClick={() => setEditing(true)}>{t.rename}</ContextMenuItem>
          <ContextMenuItem
            className="text-destructive"
            onClick={() => setConfirmDelete(true)}
          >
            {t.delete}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>

      {node.is_dir &&
        expanded &&
        node.children.map((child) => (
          <TreeItem key={child.path} node={child} depth={depth + 1} />
        ))}

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent style={{ maxWidth: 450 }}>
          <AlertDialogTitle>
            {t.deleteConfirmTitle.replace("{name}", displayName)}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {node.is_dir ? t.deleteFolderConfirmDesc : t.deleteNoteConfirmDesc}
          </AlertDialogDescription>
          <div className="mt-4 flex justify-end gap-3">
            <AlertDialogCancel asChild>
              <Button variant="secondary">{t.cancel}</Button>
            </AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button
                variant="destructive"
                onClick={async () => {
                  await remove(node.path);
                }}
              >
                {t.delete}
              </Button>
            </AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

export default TreeItem;
