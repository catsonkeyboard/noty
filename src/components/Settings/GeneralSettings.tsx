import { useSettingsStore } from "@/store/SettingsStore";
import { Button } from "@/components/ui/button";
import { FolderOpenIcon } from "lucide-react";
import { switchVault } from "@/store/switchVault";
import type { Theme } from "@/store/SettingsStore";
import type { Language } from "@/lib/i18n";
import { displayPath } from "@/lib/vaultPaths";
export default function GeneralSettings() {
  const { vaultPath, theme, language, t, setTheme, setLanguage } = useSettingsStore();
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <label className="text-sm font-medium">{t.vaultFolder}</label>
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate rounded-md bg-muted/50 px-3 py-1.5 text-xs text-muted-foreground">
            {vaultPath && displayPath(vaultPath)}
          </span>
          <Button variant="outline" size="sm" className="shrink-0" onClick={switchVault}>
            <FolderOpenIcon size={14} className="mr-1.5" />
            {t.changeFolder}
          </Button>
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <label className="text-sm font-medium">{t.themeLabel}</label>
        <div className="flex flex-wrap gap-2">
          {(["light", "dark", "system"] as Theme[]).map((th) => (
            <Button
              key={th}
              aria-pressed={theme === th}
              variant={theme === th ? "default" : "outline"}
              size="sm"
              className="capitalize shrink-0"
              onClick={() => setTheme(th)}
            >
              {th === "light" ? t.themeLight : th === "dark" ? t.themeDark : t.themeSystem}
            </Button>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <label className="text-sm font-medium">{t.languageLabel}</label>
        <div className="flex flex-wrap gap-2">
          {(["en", "zh-CN"] as Language[]).map((lang) => (
            <Button
              key={lang}
              aria-pressed={language === lang}
              variant={language === lang ? "default" : "outline"}
              size="sm"
              className="shrink-0"
              onClick={() => setLanguage(lang)}
            >
              {lang === "en" ? t.langEn : t.langZhCN}
            </Button>
          ))}
        </div>
      </div>
    </>
  );
}
