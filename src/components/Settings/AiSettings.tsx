import { useSettingsStore } from "@/store/SettingsStore";
import { Button } from "@/components/ui/button";
import CredentialField from "./CredentialField";
import { inputCls, useProbe, type Field } from "./useServiceSettings";
import { cn } from "@/lib/utils";
import { RefreshCwIcon } from "lucide-react";
import { llmApi } from "@/lib/tauri";
type Props = {
  llmBaseUrl: string;
  llmModel: string;
  setLlmBaseUrl: (url: string) => void;
  setLlmModel: (model: string) => void;
  apiKey: Field;
};
export default function AiSettings({ llmBaseUrl, llmModel, setLlmBaseUrl, setLlmModel, apiKey }: Props) {
  const t = useSettingsStore((s) => s.t);
  const { result, run } = useProbe<string[]>(apiKey, llmBaseUrl);
  const loadingModels = result.kind === "testing";
  const models = result.kind === "ok" ? result.value : [];
  const refreshModels = () => run(() => llmApi.models(llmBaseUrl, apiKey.value || null));
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="settings-baseUrl" className="text-sm font-medium">{t.baseUrl}</label>
        <input
          id="settings-baseUrl"
          className={inputCls}
          value={llmBaseUrl}
          onChange={(e) => setLlmBaseUrl(e.target.value)}
          placeholder="https://api.openai.com/v1"
          spellCheck={false}
        />
        <p className="text-xs text-muted-foreground">{t.baseUrlHint}</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="settings-model" className="text-sm font-medium">{t.model}</label>
        <div className="flex items-center gap-2">
          <input
            id="settings-model"
            className={cn(inputCls, "flex-1")}
            value={llmModel}
            onChange={(e) => setLlmModel(e.target.value)}
            placeholder="gpt-4o-mini"
            list="noty-models"
            spellCheck={false}
          />
          <Button
            variant="outline"
            size="sm"
            className="shrink-0"
            onClick={refreshModels}
            disabled={loadingModels}
            title={t.fetchModels}
          >
            <RefreshCwIcon size={14} className={loadingModels ? "animate-spin" : ""} />
          </Button>
        </div>
        <datalist id="noty-models">
          {models.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </div>
      {result.kind === "fail" && (
        <p role="alert" className="text-xs text-destructive">
          {result.msg}
        </p>
      )}
      <CredentialField field={apiKey} />
    </>
  );
}
