import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

/**
 * The voice agent's own client tools: what only the call can do (its update queue, the user's
 * screen, answering what the user heard). Everything else goes through `VOICE_MCP_TOOLS`.
 */
export const VOICE_AGENT_TOOL_NAMES = {
  answerRequest: "t3_answer_request",
  nextUpdate: "t3_next_update",
  openThread: "t3_open_thread",
} as const;
export type VoiceAgentToolName =
  (typeof VOICE_AGENT_TOOL_NAMES)[keyof typeof VOICE_AGENT_TOOL_NAMES];

/**
 * The T3 MCP tools the voice agent calls, through `voice.callMcpTool` on the environment that
 * owns the thread or project. `write` tools wait for the user to have spoken. `thread` tools take
 * `threadId`, which may be a snapshot handle and defaults to the open thread.
 */
export const VOICE_MCP_TOOLS = {
  t3_project_list: { write: false, thread: false },
  t3_project_read: { write: false, thread: false },
  t3_thread_list: { write: false, thread: false },
  t3_thread_search: { write: false, thread: false },
  t3_thread_read: { write: false, thread: true },
  t3_thread_configure: { write: false, thread: true },
  t3_worktree_list: { write: false, thread: true },
  t3_thread_launch: { write: true, thread: false },
  t3_thread_send: { write: true, thread: true },
  t3_thread_interrupt: { write: true, thread: true },
  t3_thread_update: { write: true, thread: true },
  t3_thread_organize: { write: true, thread: true },
} as const satisfies Record<string, { readonly write: boolean; readonly thread: boolean }>;
export type VoiceMcpToolName = keyof typeof VOICE_MCP_TOOLS;
export const VoiceMcpToolName = Schema.Literals(
  Object.keys(VOICE_MCP_TOOLS) as [VoiceMcpToolName, ...Array<VoiceMcpToolName>],
);

export const VoiceCallMcpToolInput = Schema.Struct({
  name: VoiceMcpToolName,
  arguments: Schema.Record(Schema.String, Schema.Unknown),
});
export type VoiceCallMcpToolInput = typeof VoiceCallMcpToolInput.Type;

/** The tool's text content, as the voice agent reads it. */
export const VoiceCallMcpToolResult = Schema.Struct({
  text: Schema.String,
  isError: Schema.Boolean,
});
export type VoiceCallMcpToolResult = typeof VoiceCallMcpToolResult.Type;

/** What T3Bud says aloud without being asked: everything, only what needs the user, or nothing. */
export const VoiceAgentSpeakMode = Schema.Literals(["all", "needs", "none"]);
export type VoiceAgentSpeakMode = typeof VoiceAgentSpeakMode.Type;

/** The animal T3Bud appears as. The agent plays the same one. */
export const T3BudAnimal = Schema.Literals(["wolf", "frog", "capybara", "axolotl"]);
export type T3BudAnimal = typeof T3BudAnimal.Type;

/** T3Bud's circle diameter in CSS px; the animal fills it. */
export const MIN_T3BUD_SIZE = 40;
export const MAX_T3BUD_SIZE = 512;
export const T3BudSize = Schema.Int.check(
  Schema.isBetween({ minimum: MIN_T3BUD_SIZE, maximum: MAX_T3BUD_SIZE }),
);
export type T3BudSize = typeof T3BudSize.Type;
export const DEFAULT_T3BUD_SIZE: T3BudSize = 64;

/** The color behind T3Bud, as `#rrggbb`. The animal is drawn transparent over it. */
export const T3BudBackground = Schema.String.check(Schema.isPattern(/^#[0-9a-f]{6}$/i));
export type T3BudBackground = typeof T3BudBackground.Type;
export const DEFAULT_T3BUD_BACKGROUND: T3BudBackground = "#1a1a44";
export const T3BUD_BACKGROUND_PRESETS: ReadonlyArray<{
  readonly color: T3BudBackground;
  readonly label: string;
}> = [
  { color: DEFAULT_T3BUD_BACKGROUND, label: "Night" },
  { color: "#27272a", label: "Graphite" },
  { color: "#1f4d3a", label: "Forest" },
  { color: "#4b2361", label: "Plum" },
  { color: "#8a3a1e", label: "Ember" },
  { color: "#9cc9e8", label: "Sky" },
];

export const VoiceCreateCallTokenResult = Schema.Struct({
  token: TrimmedNonEmptyString,
  agentId: TrimmedNonEmptyString,
});
export type VoiceCreateCallTokenResult = typeof VoiceCreateCallTokenResult.Type;

export const VoiceSyncAgentResult = Schema.Struct({
  agentId: TrimmedNonEmptyString,
  agentName: TrimmedNonEmptyString,
});
export type VoiceSyncAgentResult = typeof VoiceSyncAgentResult.Type;

export class VoiceAgentError extends Schema.TaggedError<VoiceAgentError>()("VoiceAgentError", {
  reason: Schema.Literals(["notConfigured", "invalidKey", "elevenLabs", "network"]),
  detail: TrimmedNonEmptyString,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}
