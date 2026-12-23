import { create } from "zustand";
import { dictionaries, type Language, type Translations } from "@/lib/i18n";

import {
  configApi,
  type Theme,
  type EditorWidth,
  type ServiceRequest,
  type ConfigPatch,
} from "@/lib/tauri";
export type { Theme, EditorWidth } from "@/lib/tauri";

export type WebdavSettings = {
  webdavUrl: string;
  webdavUsername: string;
  webdavRemoteDir: string;
  webdavSyncOnStart: boolean;
  webdavAutoSyncIntervalMins: number;
};

type SettingsState = {
  hydrated: boolean;
  vaultPath: string | null;
  theme: Theme;
  language: Language;
  editorWidth: EditorWidth;
  llmBaseUrl: string;
  llmModel: string;
  webdavUrl: string;
  webdavUsername: string;
  webdavRemoteDir: string;
  webdavSyncOnStart: boolean;
  /** 0 = auto sync disabled */
  webdavAutoSyncIntervalMins: number;
  t: Translations;
  configError: boolean;
  saveService: (service: ServiceRequest) => Promise<void>;
  hydrate: () => Promise<void>;
  setVaultPath: (path: string) => Promise<void>;
  setTheme: (theme: Theme) => Promise<void>;
  setLanguage: (language: Language) => Promise<void>;
  setEditorWidth: (width: EditorWidth) => Promise<void>;
};

const DEFAULT_BASE_URL = "https://api.openai.com/v1";

const detectDefaultLanguage = (): Language => {
  if (typeof navigator !== "undefined" && navigator.language?.toLowerCase().startsWith("zh")) {
    return "zh-CN";
  }
  return "en";
};

export const useSettingsStore = create<SettingsState>()((set) => {
  let queue = Promise.resolve();
  const enqueue = (job: () => Promise<void>) => {
    const task = queue.then(job);
    queue = task.catch(() => {});
    return task;
  };
  const persist = (patch: ConfigPatch) =>
    enqueue(async () => {
      try {
        await configApi.save(patch);
        set({
          ...patch,
          ...(patch.language && { t: dictionaries[patch.language] }),
          configError: false,
        });
      } catch {
        set({ configError: true });
      }
    });

  const defaultLang = detectDefaultLanguage();

  return {
    hydrated: false,
    configError: false,
    vaultPath: null,
    theme: "system",
    language: defaultLang,
    t: dictionaries[defaultLang],
    editorWidth: "normal",
    llmBaseUrl: DEFAULT_BASE_URL,
    llmModel: "",
    webdavUrl: "",
    webdavUsername: "",
    webdavRemoteDir: "noty",
    webdavSyncOnStart: true,
    webdavAutoSyncIntervalMins: 10,

    hydrate: async () => {
      try {
        const config = await configApi.load();
        const lang: Language =
          config.language === "zh-CN" || config.language === "en"
            ? config.language
            : detectDefaultLanguage();
        set({
          hydrated: true,
          vaultPath: config.vaultPath ?? null,
          theme: config.theme ?? "system",
          language: lang,
          t: dictionaries[lang],
          editorWidth: config.editorWidth ?? "normal",
          llmBaseUrl: config.llm?.baseUrl ?? DEFAULT_BASE_URL,
          llmModel: config.llm?.model ?? "",
          webdavUrl: config.webdav?.url ?? "",
          webdavUsername: config.webdav?.username ?? "",
          webdavRemoteDir: config.webdav?.remoteDir ?? "noty",
          webdavSyncOnStart: config.webdav?.syncOnStart ?? true,
          webdavAutoSyncIntervalMins: config.webdav?.autoSyncIntervalMins ?? 10,
        });
      } catch (e) {
        console.error("failed to load config:", e);
        set({ hydrated: true, configError: true });
      }
    },

    setVaultPath: (vaultPath) => persist({ vaultPath }),
    setTheme: (theme) => persist({ theme }),
    setLanguage: (language) => persist({ language }),
    setEditorWidth: (editorWidth) => persist({ editorWidth }),
    saveService: (service) =>
      enqueue(async () => {
        const { llm, webdav } = await configApi.saveService(service);
        if (service.kind === "ai")
          set({ llmBaseUrl: llm.baseUrl ?? DEFAULT_BASE_URL, llmModel: llm.model ?? "" });
        else
          set({
            webdavUrl: webdav.url ?? "",
            webdavUsername: webdav.username ?? "",
            webdavRemoteDir: webdav.remoteDir ?? "noty",
            webdavSyncOnStart: webdav.syncOnStart ?? true,
            webdavAutoSyncIntervalMins: webdav.autoSyncIntervalMins ?? 10,
          });
      }),
  };
});
