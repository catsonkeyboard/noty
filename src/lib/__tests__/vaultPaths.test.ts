import { expect, it } from "vitest";
import { displayPath, noteTitle, pathName, vaultAncestors, vaultRelativePath } from "../vaultPaths";

it("matches canonical Windows paths to the selected folder across casing and separators", () => {
  const vault = "c:/Users/Ming/Noty/";
  const path = "\\\\?\\C:\\Users\\ming\\Noty\\项目\\v1.2.md";
  expect(pathName(vault)).toBe("Noty");
  expect(pathName("C:\\Users\\ming\\Noty\\")).toBe("Noty");
  expect(displayPath(path)).toBe("C:\\Users\\ming\\Noty\\项目\\v1.2.md");
  expect(vaultRelativePath(path, vault)).toBe("项目/v1.2.md");
  expect(noteTitle(path)).toBe("v1.2");
  expect(vaultAncestors(path, vault)).toEqual(["\\\\?\\C:\\Users\\ming\\Noty\\项目"]);
});

it("keeps the network share in settings and only shows the part inside the vault elsewhere", () => {
  const vault = "\\\\server\\share\\Noty";
  const path = "\\\\?\\UNC\\server\\share\\Noty\\A\\B.md";
  expect(displayPath(path)).toBe(vault + "\\A\\B.md");
  expect(vaultRelativePath(path, vault)).toBe("A/B.md");
  expect(vaultAncestors(path, vault)).toEqual(["\\\\?\\UNC\\server\\share\\Noty\\A"]);
});

it("handles drive roots and never shows an unmatched absolute path as a label", () => {
  expect(pathName("C:\\")).toBe("");
  expect(pathName("/")).toBe("");
  expect(vaultRelativePath("C:\\folder\\a.md", "C:\\")).toBe("folder/a.md");
  expect(vaultRelativePath("C:\\Noty2\\private\\a.md", "C:\\Noty")).toBe("a.md");
  expect(vaultRelativePath("/real/location/a.md", null)).toBe("a.md");
  expect(vaultAncestors("/real/location/a.md", "/alias")).toEqual([]);
});

it("preserves POSIX names and only reveals directories below the vault", () => {
  const path = "/home/me/Notes/work/2026/a\\b.md";
  expect(noteTitle(path)).toBe("a\\b");
  expect(vaultRelativePath(path, "/home/me/Notes")).toBe("work/2026/a\\b.md");
  expect(vaultAncestors(path, "/home/me/Notes/")).toEqual([
    "/home/me/Notes/work",
    "/home/me/Notes/work/2026",
  ]);
});
