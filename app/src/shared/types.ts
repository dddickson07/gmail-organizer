/**
 * Shared types for the Sync Electron app.
 */

export type LlmProvider = "gemini" | "openai_compatible";

export interface AppSettings {
  llmProvider: LlmProvider;
  llmApiKey: string;
  llmModel: string;
  openaiBaseUrl: string;
  /** Default meeting duration when proposing slots (minutes). Defaults to 30. */
  defaultMeetingDurationMinutes?: number;
}

export const DEFAULT_SETTINGS: AppSettings = {
  llmProvider: "gemini",
  llmApiKey: "",
  llmModel: "gemini-2.0-flash",
  openaiBaseUrl: "https://api.openai.com/v1",
  defaultMeetingDurationMinutes: 30,
};

/** Backward-compatible alias for code that still references ExtensionSettings. */
export type ExtensionSettings = AppSettings;
