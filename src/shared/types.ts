export type LlmProvider = "gemini" | "openai_compatible";

export interface ExtensionSettings {
  llmProvider: LlmProvider;
  llmApiKey: string;
  llmModel: string;
  openaiBaseUrl: string;
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  llmProvider: "gemini",
  llmApiKey: "",
  llmModel: "gemini-2.0-flash",
  openaiBaseUrl: "https://api.groq.com/openai/v1",
};

export type WriteToolName =
  | "gmail_modify_labels"
  | "gmail_trash_thread"
  | "gmail_create_draft"
  | "gmail_send_draft"
  | "sheets_append_rows"
  | "sync_to_sheet";

export interface ToolCallBase {
  name: WriteToolName | string;
  arguments: Record<string, unknown>;
}

export type PendingWriteAction =
  | {
      id: string;
      kind: "gmail_modify_labels";
      preview: string;
      payload: {
        threadId: string;
        addLabelIds?: string[];
        removeLabelIds?: string[];
      };
    }
  | {
      id: string;
      kind: "gmail_trash_thread";
      preview: string;
      payload: { threadId: string };
    }
  | {
      id: string;
      kind: "gmail_create_draft";
      preview: string;
      payload: {
        threadId?: string;
        to?: string;
        subject?: string;
        body: string;
      };
    }
  | {
      id: string;
      kind: "gmail_send_draft";
      preview: string;
      payload: { draftId: string };
    }
  | {
      id: string;
      kind: "sheets_append_rows";
      preview: string;
      payload: {
        spreadsheetId: string;
        range: string;
        values: string[][];
      };
    }
  | {
      id: string;
      kind: "sync_to_sheet";
      preview: string;
      payload: {
        threadId: string;
        spreadsheetId: string;
        action: "append" | "update";
        row: {
          candidateName: string;
          companyRole: string;
          status: string;
          lastEmailDate: string;
          threadId: string;
          notes: string;
        };
        rowIndex?: number;
      };
    };

const READ_TOOLS = new Set([
  "gmail_list_threads",
  "gmail_get_thread",
  "gmail_list_labels",
  "classify_threads",
  "propose_meeting",
  "list_proposals",
  "sync_to_sheet",
]);

export function isReadTool(name: string): boolean {
  return READ_TOOLS.has(name);
}

export function isWriteTool(name: string): boolean {
  return !READ_TOOLS.has(name);
}
