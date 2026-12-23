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

  return (
    <div className="flex min-w-0 flex-1 items-center gap-0.5 text-sm">
      {folders.map((fullPath) => {
        const folder = pathName(fullPath);
        return (
          <button
            key={fullPath}
            className="flex shrink-0 items-center gap-0.5 text-muted-foreground hover:text-foreground"
            title={`在侧栏中显示「${folder}」`}
            onClick={() => useVaultStore.getState().revealPath(fullPath)}
          >
            <span className="max-w-32 truncate">{folder}</span>
            <ChevronRightIcon size={13} className="shrink-0" />
          </button>
        );
      })}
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
  const [value, setValue] = useState(fileName);

  const submit = () => {
    const trimmed = value.trim();
    if (trimmed && trimmed !== fileName) onRename(trimmed);
    else setValue(fileName);
  };

  return (
    <input
      className="min-w-0 flex-1 truncate bg-transparent font-semibold outline-none"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={submit}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") setValue(fileName);
      }}
      spellCheck={false}
    />
  );
};

export default Breadcrumb;
