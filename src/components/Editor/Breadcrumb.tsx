import { useState } from "react";
import { ChevronRightIcon } from "lucide-react";
import { noteTitle, pathName, vaultAncestors } from "@/lib/vaultPaths";
import { useSettingsStore } from "@/store/SettingsStore";
import { useVaultStore } from "@/store/VaultStore";

type Props = {
  path: string;
  onRename: (newName: string) => void;
};

/** Vault-relative breadcrumb; the last segment is an editable title. */
const Breadcrumb = ({ path, onRename }: Props) => {
  const vaultPath = useSettingsStore((s) => s.vaultPath);
  const folders = vaultAncestors(path, vaultPath);
  const t = useSettingsStore((s) => s.t);
  const visible = folders.length > 2 ? folders.slice(-1) : folders;
  const reveal = useVaultStore((s) => s.revealPath);

  return (
    <div className="flex min-w-0 flex-[1_1_14rem] items-center gap-1 text-sm">
      {folders.length > 0 && (
        <div className="flex min-w-0 max-w-[50%] items-center gap-0.5">
          {folders.length > 2 && (
            <select
              aria-label={t.parentFolders}
              title={t.parentFolders}
              className="w-8 shrink-0 cursor-pointer appearance-none rounded bg-transparent text-center text-muted-foreground hover:bg-muted focus-visible:outline-ring"
              value=""
              onChange={(event) => reveal(event.currentTarget.value)}
            >
              <option disabled value="">…</option>
              {folders.slice(0, -1).map((folder) => (
                <option key={folder} value={folder}>{pathName(folder)}</option>
              ))}
            </select>
          )}
          {visible.map((fullPath) => {
            const folder = pathName(fullPath);
            return (
              <button
                key={fullPath}
                className="flex min-w-0 items-center gap-0.5 text-muted-foreground hover:text-foreground"
                title={t.revealFolder.replace("{name}", folder)}
                onClick={() => reveal(fullPath)}
              >
                <span className="max-w-32 truncate">{folder}</span>
                <ChevronRightIcon size={13} className="shrink-0" />
              </button>
            );
          })}
        </div>
      )}
      <TitleInput key={path} fileName={noteTitle(path)} onRename={onRename} />
    </div>
  );
};

const TitleInput = ({
  fileName,
  onRename,
}: {
  fileName: string;
  onRename: (newName: string) => void;
}) => {
  const t = useSettingsStore((s) => s.t);
  const [value, setValue] = useState(fileName);

  const submit = () => {
    const trimmed = value.trim();
    if (trimmed && trimmed !== fileName) onRename(trimmed);
    else setValue(fileName);
  };

  return (
    <input
      className="min-w-0 flex-1 truncate bg-transparent font-semibold outline-none"
      aria-label={t.noteName}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={submit}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") setValue(fileName);
      }}
      spellCheck={false}
    />
  );
};

export default Breadcrumb;
