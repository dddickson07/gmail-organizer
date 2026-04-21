const STORAGE_KEY = "workspaceAiSettings";

const DEFAULT_SETTINGS = {
  llmProvider: "gemini" as "gemini" | "openai_compatible",
  llmApiKey: "",
  llmModel: "gemini-2.0-flash",
  openaiBaseUrl: "https://api.groq.com/openai/v1",
};

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing`);
  return el;
}

async function load(): Promise<void> {
  const got = await chrome.storage.sync.get(STORAGE_KEY);
  const s = { ...DEFAULT_SETTINGS, ...(got[STORAGE_KEY] as object) };
  ( $("provider") as HTMLSelectElement ).value = s.llmProvider;
  ( $("apiKey") as HTMLInputElement ).value = (s as { llmApiKey?: string }).llmApiKey ?? "";
  ( $("model") as HTMLInputElement ).value = (s as { llmModel?: string }).llmModel ?? "";
  ( $("baseUrl") as HTMLInputElement ).value =
    (s as { openaiBaseUrl?: string }).openaiBaseUrl ?? DEFAULT_SETTINGS.openaiBaseUrl;
}

async function save(): Promise<void> {
  const settings = {
    llmProvider: ($("provider") as HTMLSelectElement).value as "gemini" | "openai_compatible",
    llmApiKey: ( $("apiKey") as HTMLInputElement ).value.trim(),
    llmModel: ( $("model") as HTMLInputElement ).value.trim(),
    openaiBaseUrl:
      ( $("baseUrl") as HTMLInputElement ).value.trim() || DEFAULT_SETTINGS.openaiBaseUrl,
  };
  await chrome.storage.sync.set({ [STORAGE_KEY]: settings });
  const st = $("status");
  st.textContent = "Saved.";
  setTimeout(() => {
    st.textContent = "";
  }, 2000);
}

void load();
$("save").addEventListener("click", () => void save());
