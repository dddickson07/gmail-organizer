import * as gmail from "../gmail/client";
import * as sheets from "../sheets/client";
import * as calendar from "../calendar/client";
import { classifyInboxThreads } from "../classify";
import { proposeeMeetingTimes } from "../calendar/proposer";
import { listPendingProposals } from "../storage/proposals";
import { proposeSyncToSheet, executeSyncToSheet } from "../sheets/recruiter-sync";
import type { ExtensionSettings } from "../shared/types";
import {
  isReadTool,
  type PendingWriteAction,
  type ToolCallBase,
} from "../shared/types";
import { geminiComplete } from "../llm/gemini";
import { openAiCompatibleComplete } from "../llm/openaiCompatible";

type Msg = { role: "user" | "assistant"; content: string };

export const SYSTEM_PROMPT = `You are Workspace AI Agent. You help with Gmail and Google Sheets using tools.

OUTPUT FORMAT (critical): Reply with ONE JSON object only. No markdown fences.
Shape:
{"assistant_message":"Short user-facing text","tool_calls":[]}

tool_calls items: {"name":"TOOL_NAME","arguments":{...}}

READ-ONLY tools (safe; the extension runs these immediately):
- gmail_list_threads — arguments: { "query": string optional Gmail search, "maxResults": number optional default 10 }
- gmail_get_thread — arguments: { "threadId": string }
- gmail_list_labels — arguments: {}
- classify_threads — arguments: { "query": string optional Gmail search, "maxResults": number optional default 10 } — returns JSON array of detected intents, meeting times, attendees
- propose_meeting — arguments: { "threadId": string } — generates meeting time proposals for a thread (does NOT create event; user must confirm)
- list_proposals — arguments: {} — returns all pending meeting proposals awaiting user confirmation
- sync_to_sheet — arguments: { "threadId": string, "spreadsheetId": string optional } — for recruiting-related emails, proposes a sheet update (does NOT write yet; user must confirm)

WRITE tools (require user confirmation in the UI — explain impact in assistant_message):
- gmail_modify_labels — { "threadId": string, "addLabelIds": string[] optional, "removeLabelIds": string[] optional }
- gmail_trash_thread — { "threadId": string }
- gmail_create_draft — { "threadId": string optional, "to": string optional, "subject": string optional, "body": string }
- gmail_send_draft — { "draftId": string } — sends an existing draft (irreversible once confirmed)
- sheets_append_rows — { "spreadsheetId": string, "range": string e.g. "Sheet1!A1", "values": string[][] rows }

Rules:
- Use label IDs from gmail_list_labels (not display names) for gmail_modify_labels.
- Prefer gmail_create_draft over sending mail directly.
- For job/application tracking, gather thread IDs via gmail_list_threads then propose sheets_append_rows with structured columns.
- If you need reads before writes, put read tool_calls in the same response as writes ONLY if you also want confirmation for writes in this turn; the extension runs reads first, then shows write previews.
- Never claim a write succeeded until the user confirms.`;

function parseAgentJson(text: string): {
  assistant_message: string;
  tool_calls: ToolCallBase[];
} {
  let raw = text.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
  if (fence) raw = fence[1].trim();
  const parsed = JSON.parse(raw) as {
    assistant_message?: string;
    tool_calls?: ToolCallBase[];
  };
  return {
    assistant_message: parsed.assistant_message ?? "",
    tool_calls: Array.isArray(parsed.tool_calls) ? parsed.tool_calls : [],
  };
}

async function llmComplete(
  settings: ExtensionSettings,
  system: string,
  messages: Msg[]
): Promise<string> {
  if (settings.llmProvider === "gemini") {
    return geminiComplete(settings, system, messages);
  }
  return openAiCompatibleComplete(settings, system, messages);
}

async function getGoogleToken(interactive: boolean): Promise<string> {
  return new Promise((resolve, reject) => {
    chrome.identity.getAuthToken({ interactive }, (token) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (!token) {
        reject(new Error("No Google OAuth token."));
        return;
      }
      resolve(token);
    });
  });
}

async function executeReadTool(
  token: string,
  call: ToolCallBase,
  settings: ExtensionSettings
): Promise<string> {
  const args = call.arguments ?? {};
  switch (call.name) {
    case "gmail_list_threads": {
      const query = typeof args.query === "string" ? args.query : undefined;
      const max =
        typeof args.maxResults === "number"
          ? args.maxResults
          : typeof args.maxResults === "string"
            ? parseInt(args.maxResults, 10)
            : 10;
      const data = await gmail.listThreads(token, query, max);
      return JSON.stringify(data, null, 2);
    }
    case "gmail_get_thread": {
      const threadId = String(args.threadId ?? "");
      if (!threadId) throw new Error("gmail_get_thread: threadId required");
      const data = await gmail.getThread(token, threadId, "metadata");
      return JSON.stringify(data, null, 2);
    }
    case "gmail_list_labels": {
      const data = await gmail.listLabels(token);
      return JSON.stringify(data, null, 2);
    }
    case "classify_threads": {
      const query = typeof args.query === "string" ? args.query : undefined;
      const max =
        typeof args.maxResults === "number"
          ? args.maxResults
          : typeof args.maxResults === "string"
            ? parseInt(args.maxResults, 10)
            : 10;
      const classifications = await classifyInboxThreads(token, settings, query, max);
      return JSON.stringify(classifications, null, 2);
    }
    case "propose_meeting": {
      const threadId = String(args.threadId ?? "");
      if (!threadId) throw new Error("propose_meeting: threadId required");
      const proposals = await proposeeMeetingTimes(token, threadId, settings);
      return JSON.stringify(proposals, null, 2);
    }
    case "list_proposals": {
      const proposals = await listPendingProposals();
      return JSON.stringify(proposals, null, 2);
    }
    case "sync_to_sheet": {
      const threadId = String(args.threadId ?? "");
      if (!threadId) throw new Error("sync_to_sheet: threadId required");

      // Get spreadsheet ID from env or args
      const spreadsheetId =
        args.spreadsheetId || process.env.RECRUITING_SHEET_ID || "";
      const sheetName = process.env.RECRUITING_SHEET_NAME || "Recruiting";

      if (!spreadsheetId) {
        throw new Error(
          "sync_to_sheet: RECRUITING_SHEET_ID not configured. Set env var or pass spreadsheetId argument."
        );
      }

      // Fetch and classify the thread
      const thread = await gmail.getThread(token, threadId, "full");
      if (!thread) throw new Error(`Thread ${threadId} not found`);

      // Extract plaintext from thread
      const plaintext = thread.plaintext || "";
      const classification = await classifyInboxThreads(
        token,
        settings,
        `threadId:${threadId}`,
        1
      );
      if (!classification || classification.length === 0) {
        throw new Error(`Failed to classify thread ${threadId}`);
      }

      // Propose sync
      const proposal = await proposeSyncToSheet(token, classification[0], {
        spreadsheetId,
        sheetName,
      });

      if (!proposal) {
        return JSON.stringify({
          message: "Thread is not recruiting-related; no sheet update needed.",
        });
      }

      // Return proposal as JSON for user confirmation
      return JSON.stringify(proposal, null, 2);
    }
    default:
      throw new Error(`Unknown read tool: ${call.name}`);
  }
}

function toPendingWrite(call: ToolCallBase): PendingWriteAction {
  const id = crypto.randomUUID();
  const args = call.arguments ?? {};
  switch (call.name) {
    case "gmail_modify_labels": {
      const threadId = String(args.threadId ?? "");
      const addLabelIds = Array.isArray(args.addLabelIds)
        ? args.addLabelIds.map(String)
        : undefined;
      const removeLabelIds = Array.isArray(args.removeLabelIds)
        ? args.removeLabelIds.map(String)
        : undefined;
      return {
        id,
        kind: "gmail_modify_labels",
        preview: `Modify labels on thread ${threadId}\nAdd: ${(addLabelIds ?? []).join(", ") || "(none)"}\nRemove: ${(removeLabelIds ?? []).join(", ") || "(none)"}`,
        payload: { threadId, addLabelIds, removeLabelIds },
      };
    }
    case "gmail_trash_thread": {
      const threadId = String(args.threadId ?? "");
      return {
        id,
        kind: "gmail_trash_thread",
        preview: `Move thread ${threadId} to Trash (recoverable from Trash).`,
        payload: { threadId },
      };
    }
    case "gmail_create_draft": {
      const body = String(args.body ?? "");
      const to = args.to != null ? String(args.to) : undefined;
      const subject = args.subject != null ? String(args.subject) : undefined;
      const threadId =
        args.threadId != null ? String(args.threadId) : undefined;
      return {
        id,
        kind: "gmail_create_draft",
        preview: `Create draft\nTo: ${to ?? ""}\nSubject: ${subject ?? ""}\n---\n${body.slice(0, 2000)}${body.length > 2000 ? "…" : ""}`,
        payload: { threadId, to, subject, body },
      };
    }
    case "gmail_send_draft": {
      const draftId = String(args.draftId ?? "");
      return {
        id,
        kind: "gmail_send_draft",
        preview: `SEND draft ${draftId} — email will be delivered to recipients.`,
        payload: { draftId },
      };
    }
    case "sheets_append_rows": {
      const spreadsheetId = String(args.spreadsheetId ?? "");
      const range = String(args.range ?? "Sheet1!A1");
      const values = Array.isArray(args.values) ? (args.values as unknown[]).map((row) => (Array.isArray(row) ? row.map(String) : [String(row)])) : [];
      return {
        id,
        kind: "sheets_append_rows",
        preview: `Append ${values.length} row(s) to spreadsheet ${spreadsheetId} at ${range}\n${JSON.stringify(values, null, 2)}`,
        payload: { spreadsheetId, range, values },
      };
    }
    case "sync_to_sheet": {
      const threadId = String(args.threadId ?? "");
      const spreadsheetId = String(args.spreadsheetId ?? "");
      const action = args.action ?? "append";
      const row = args.row ?? {};
      const rowIndex = args.rowIndex;

      const preview = `${action === "update" ? "Update" : "Append"} recruiting record for ${row.candidateName || "Unknown"} (${row.companyRole || "Unknown"})`;

      return {
        id,
        kind: "sync_to_sheet",
        preview,
        payload: {
          threadId,
          spreadsheetId,
          action: action as "append" | "update",
          row: {
            candidateName: String(row.candidateName ?? ""),
            companyRole: String(row.companyRole ?? ""),
            status: String(row.status ?? ""),
            lastEmailDate: String(row.lastEmailDate ?? ""),
            threadId: String(row.threadId ?? ""),
            notes: String(row.notes ?? ""),
          },
          rowIndex: typeof rowIndex === "number" ? rowIndex : undefined,
        },
      };
    }
    default:
      throw new Error(`Unknown write tool: ${call.name}`);
  }
}

export async function runChatTurn(
  settings: ExtensionSettings,
  priorMessages: Msg[],
  userText: string
): Promise<{ assistantMessage: string; pendingWrites?: PendingWriteAction[] }> {
  const token = await getGoogleToken(true);
  const messages: Msg[] = [
    ...priorMessages,
    { role: "user", content: userText },
  ];

  for (let step = 0; step < 8; step++) {
    const raw = await llmComplete(settings, SYSTEM_PROMPT, messages);
    let parsed: { assistant_message: string; tool_calls: ToolCallBase[] };
    try {
      parsed = parseAgentJson(raw);
    } catch {
      return { assistantMessage: raw };
    }

    const { assistant_message, tool_calls } = parsed;
    if (!tool_calls.length) {
      return { assistantMessage: assistant_message || "Done." };
    }

    const reads = tool_calls.filter((t) => isReadTool(t.name));
    const writes = tool_calls.filter((t) => !isReadTool(t.name));

    const readChunks: string[] = [];
    for (const r of reads) {
      try {
        const out = await executeReadTool(token, r, settings);
        readChunks.push(`${r.name} => ${out}`);
      } catch (e) {
        readChunks.push(
          `${r.name} => ERROR: ${e instanceof Error ? e.message : String(e)}`
        );
      }
    }

    if (writes.length) {
      const pending: PendingWriteAction[] = [];
      for (const w of writes) {
        try {
          pending.push(toPendingWrite(w));
        } catch (e) {
          readChunks.push(
            `${w.name} => INVALID: ${e instanceof Error ? e.message : String(e)}`
          );
        }
      }
      const extra =
        readChunks.length > 0
          ? `\n\n— Read results —\n${readChunks.join("\n\n")}`
          : "";
      return {
        assistantMessage: (assistant_message || "Please confirm actions below.") + extra,
        pendingWrites: pending.length ? pending : undefined,
      };
    }

    messages.push({ role: "assistant", content: raw });
    messages.push({
      role: "user",
      content: `Tool results:\n${readChunks.join("\n\n")}`,
    });
  }

  return { assistantMessage: "Stopped: too many agent steps." };
}

export async function executePendingWrites(
  actions: PendingWriteAction[]
): Promise<string[]> {
  const token = await getGoogleToken(true);
  const results: string[] = [];
  for (const a of actions) {
    try {
      switch (a.kind) {
        case "gmail_modify_labels":
          await gmail.modifyThreadLabels(
            token,
            a.payload.threadId,
            a.payload.addLabelIds,
            a.payload.removeLabelIds
          );
          results.push(`gmail_modify_labels ${a.payload.threadId}: ok`);
          break;
        case "gmail_trash_thread":
          await gmail.trashThread(token, a.payload.threadId);
          results.push(`gmail_trash_thread ${a.payload.threadId}: ok`);
          break;
        case "gmail_create_draft": {
          const raw = gmail.buildRawRfc822(
            a.payload.to,
            a.payload.subject,
            a.payload.body
          );
          const message: { raw: string; threadId?: string } = { raw };
          if (a.payload.threadId) message.threadId = a.payload.threadId;
          const draft = await gmail.createDraft(token, { message });
          results.push(`gmail_create_draft: created ${draft.id}`);
          break;
        }
        case "gmail_send_draft":
          await gmail.sendDraft(token, a.payload.draftId);
          results.push(`gmail_send_draft ${a.payload.draftId}: sent`);
          break;
        case "sheets_append_rows":
          await sheets.appendRows(
            token,
            a.payload.spreadsheetId,
            a.payload.range,
            a.payload.values
          );
          results.push(
            `sheets_append_rows ${a.payload.spreadsheetId}: ok`
          );
          break;
        case "sync_to_sheet": {
          const sheetName = process.env.RECRUITING_SHEET_NAME || "Recruiting";
          const proposal = {
            action: a.payload.action,
            row: a.payload.row,
            rowIndex: a.payload.rowIndex,
          };
          const action = await executeSyncToSheet(token, proposal, {
            spreadsheetId: a.payload.spreadsheetId,
            sheetName,
          });
          results.push(
            `sync_to_sheet ${a.payload.row.candidateName} (${a.payload.threadId}): ${action}`
          );

          // Log to sync log
          try {
            const { addSyncLogEntry } = await import(
              "../storage/sync-log"
            );
            await addSyncLogEntry({
              id: crypto.randomUUID(),
              timestamp: new Date().toISOString(),
              threadId: a.payload.threadId,
              subject: a.payload.row.companyRole,
              action,
              rowIndex: a.payload.rowIndex,
              notes: a.payload.row.notes,
            });
          } catch (e) {
            console.warn("Failed to log sync operation:", e);
          }
          break;
        }
        default:
          results.push(`unknown action kind`);
      }
    } catch (e) {
      results.push(
        `ERROR ${a.kind}: ${e instanceof Error ? e.message : String(e)}`
      );
    }
  }
  return results;
}
