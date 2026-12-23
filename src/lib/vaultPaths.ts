// Rust canonicalizes Windows paths before returning them. Keep those strings
// intact for IPC and tree keys, and only remove the device prefix for display.
export function displayPath(path: string): string {
  return path.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, "");
}

const windowsPath = /^(?:[a-z]:[\\/]|[\\/]{2})/i;

function slashPath(path: string): string {
  // A backslash is a valid part of a POSIX filename.
  return windowsPath.test(path) ? displayPath(path).replaceAll("\\", "/") : path;
}

export function pathName(path: string): string {
  const clean = slashPath(path).replace(/\/+$/, "");
  return /^[a-z]:$/i.test(clean) ? "" : clean.slice(clean.lastIndexOf("/") + 1);
}

export const noteTitle = (path: string) => pathName(path).replace(/\.md$/i, "");

/** Fall back to a filename when the selected folder and canonical root differ. */
export function vaultRelativePath(path: string, vault: string | null): string {
  if (!vault) return pathName(path);
  const root = slashPath(vault).replace(/\/+$/, "") + "/";
  const file = slashPath(path);
  const prefix = file.slice(0, root.length);
  if (prefix === root || (windowsPath.test(vault) && prefix.toLowerCase() === root.toLowerCase())) {
    return file.slice(root.length);
  }
  return pathName(path);
}

/** Use the original path prefixes so the breadcrumb matches the tree exactly. */
export function vaultAncestors(path: string, vault: string | null): string[] {
  const relative = vaultRelativePath(path, vault);
  const start = path.length - relative.length;
  return Array.from(relative.matchAll(/\//g), (separator) => path.slice(0, start + separator.index));
}
