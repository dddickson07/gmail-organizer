import type { ExtensionSettings } from "../shared/types";

type Msg = { role: "user" | "assistant"; content: string };

export async function openAiCompatibleComplete(
  settings: ExtensionSettings,
  system: string,
  messages: Msg[]
): Promise<string> {
  const key = settings.llmApiKey.trim();
  if (!key) throw new Error("API key missing (set in extension options).");

  const base = (settings.openaiBaseUrl || "https://api.openai.com/v1").replace(/\/$/, "");
  const model = settings.llmModel.trim() || "llama-3.3-70b-versatile";

  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      messages: [{ role: "system", content: system }, ...messages.map((m) => ({ role: m.role, content: m.content }))],
      temperature: 0.3,
      max_tokens: 8192,
    }),
  });

  if (!res.ok) {
    const t = await res.text();
    throw new Error(`Chat API ${res.status}: ${t.slice(0, 500)}`);
  }

  const data = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const text = data.choices?.[0]?.message?.content ?? "";
  return text.trim();
}
