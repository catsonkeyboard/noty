import { useEffect } from "react";
import { buildCommands } from "@/lib/commands";
import { eventMatches } from "@/lib/hotkeys";
import { useUiStore } from "@/store/UiStore";
import { useSettingsStore } from "@/store/SettingsStore";

/**
 * Single global hotkey listener (window capture phase — runs before
 * Tiptap/browser handlers, so ⌘E/⌘S can be intercepted cleanly).
 * Skipped entirely while an overlay is open, except the two overlay
 * toggles themselves (⌘K / ⌘P close their own overlay).
 */
export function useHotkeys() {
  useEffect(() => {
    const onKey = async (e: KeyboardEvent) => {
      const ui = useUiStore.getState();
      const t = useSettingsStore.getState().t;
      if (e.isComposing || e.defaultPrevented || !(e.metaKey || e.ctrlKey)) return;
      const isToggle = eventMatches(e, "mod+k") || eventMatches(e, "mod+p");
      const listOpen = ui.searchOpen || ui.paletteOpen;
      const modalOpen = ui.settingsOpen || ui.aiPanel ||
        document.querySelector("dialog[open]:not([data-list-dialog]), [role=alertdialog]");
      if (modalOpen) {
        if (isToggle) e.preventDefault();
        return;
      }
      if (listOpen && !isToggle) return;

      for (const cmd of buildCommands()) {
        if (cmd.when && !cmd.when()) continue;
        for (const binding of cmd.shortcuts ?? []) {
          if (binding.when && !binding.when()) continue;
          if (!eventMatches(e, binding.combo)) continue;
          e.preventDefault();
          e.stopImmediatePropagation();
          try {
            await cmd.run();
          } catch (err) {
            console.error(`command ${cmd.id} failed:`, err);
            ui.showToast(t.commandFailedToast.replace("{title}", cmd.title));
          }
          return;
        }
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, []);
}
