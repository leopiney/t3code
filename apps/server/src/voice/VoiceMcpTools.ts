import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import {
  VOICE_MCP_TOOLS,
  type VoiceCallMcpToolInput,
  type VoiceCallMcpToolResult,
  type VoiceMcpToolName,
} from "@t3tools/contracts/voice";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import type * as McpSchema from "effect/ai/McpSchema";

import type * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as ServerSettings from "../serverSettings.ts";
import type { VoiceClientTool, VoiceToolParameter } from "./voiceAgentDefinition.ts";

/** Parameters the voice agent never passes: the client routes by environment and has no files. */
const DROPPED_PARAMETERS = new Set([
  "environmentId",
  "clientRequestId",
  "attachments",
  "modelSelection",
  "delegatedFrom",
]);

const PARAMETER_DESCRIPTIONS: Record<string, string> = {
  threadId:
    "Handle of the thread (t1, t2...) as the snapshot shows it, or a thread id from a tool result. Omit for the open thread.",
  projectId: "The project's name as the snapshot shows it, or a project id from t3_project_list.",
};

/** Voice results are spoken summaries; past this the agent only needs to know there is more. */
const MAX_RESULT_CHARS = 6_000;

/** Words from a parameter name, for parameters the MCP schema leaves undescribed. */
const nameWords = (name: string) => name.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();

/**
 * One MCP JSON schema property in the subset ElevenLabs client tools accept: a literal, an
 * array or an object, each described. Unions keep their first branch; open shapes are dropped.
 */
const toParameter = (name: string, schema: unknown): VoiceToolParameter | undefined => {
  if (!Predicate.isObject(schema)) return undefined;
  if (Array.isArray(schema.anyOf)) {
    const [first] = schema.anyOf;
    return toParameter(name, { ...first, description: schema.description });
  }
  const description =
    PARAMETER_DESCRIPTIONS[name] ??
    (typeof schema.description === "string" ? schema.description : nameWords(name));
  switch (schema.type) {
    case "string":
    case "integer":
    case "number":
    case "boolean":
      return {
        type: schema.type,
        description,
        ...(Array.isArray(schema.enum) && schema.type === "string"
          ? { enum: schema.enum.filter(Predicate.isString) }
          : {}),
      };
    case "array": {
      const items = toParameter(name, schema.items);
      return items === undefined ? undefined : { type: "array", description, items };
    }
    case "object": {
      const object = toObject(schema);
      return object === undefined ? undefined : { ...object, description };
    }
    default:
      return undefined;
  }
};

const toObject = (schema: { readonly [key: string]: unknown }, optional?: ReadonlySet<string>) => {
  if (!Predicate.isObject(schema.properties)) return undefined;
  const properties: Record<string, VoiceToolParameter> = {};
  for (const [name, property] of Object.entries(schema.properties)) {
    if (DROPPED_PARAMETERS.has(name)) continue;
    const parameter = toParameter(name, property);
    if (parameter !== undefined) properties[name] = parameter;
  }
  const required = (Array.isArray(schema.required) ? schema.required : []).filter(
    (name): name is string =>
      Predicate.isString(name) && name in properties && optional?.has(name) !== true,
  );
  return { type: "object" as const, required, properties };
};

/** An MCP tool as an ElevenLabs client tool of the same name. */
export const voiceClientToolFromMcp = (tool: McpSchema.Tool): VoiceClientTool => {
  const config = VOICE_MCP_TOOLS[tool.name as VoiceMcpToolName];
  // Thread tools default to the open thread on the client.
  const parameters = toObject(
    Predicate.isObject(tool.inputSchema) ? tool.inputSchema : {},
    config?.thread ? new Set(["threadId"]) : undefined,
  ) ?? { type: "object", required: [], properties: {} };
  return {
    type: "client",
    name: tool.name,
    description: tool.description ?? tool.name,
    parameters,
    expects_response: true,
    response_timeout_secs: config?.write ? 30 : 15,
    execution_mode: "immediate",
  };
};

const resultText = (result: McpSchema.CallToolResult): string => {
  const text = result.content
    .map((part) => (part.type === "text" ? part.text : ""))
    .filter((part) => part !== "")
    .join("\n");
  const body =
    text !== "" || result.structuredContent === undefined
      ? text
      : JSON.stringify(result.structuredContent);
  return body.length <= MAX_RESULT_CHARS
    ? body
    : `${body.slice(0, MAX_RESULT_CHARS)}\n[cut off: ask for less, with a lower limit]`;
};

/** The voice agent's side of the T3 MCP server: the tools it gets, and its calls to them. */
export class VoiceMcpTools extends Context.Service<
  VoiceMcpTools,
  {
    /** `VOICE_MCP_TOOLS` as the server advertises them, shaped for the ElevenLabs agent. */
    readonly definitions: ReadonlyArray<VoiceClientTool>;
    /** Calls one tool as a client of this environment acting for the WebSocket session. */
    readonly call: (
      session: EnvironmentAuth.AuthenticatedSession,
      input: VoiceCallMcpToolInput,
    ) => Effect.Effect<VoiceCallMcpToolResult>;
  }
>()("t3/voice/VoiceMcpTools") {}

const make = Effect.gen(function* () {
  const mcp = yield* McpHttpServer.McpInProcessTools;
  const environmentId = yield* (yield* ServerEnvironment.ServerEnvironmentIdentity)
    .getEnvironmentId;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const runtimeModeCeiling = serverSettings.managedPolicy?.limits?.maxRuntimeMode;

  const definitions = mcp.tools
    .filter((tool) => tool.name in VOICE_MCP_TOOLS)
    .map(voiceClientToolFromMcp);

  const call = Effect.fn("VoiceMcpTools.call")(function* (
    session: EnvironmentAuth.AuthenticatedSession,
    input: VoiceCallMcpToolInput,
  ) {
    const scope: McpInvocationContext.McpInvocationScope = {
      environmentId,
      capabilities: new Set<McpInvocationContext.McpCapability>([
        "orchestration",
        "worktree",
        "pull-requests",
      ]),
      issuedAt: yield* Clock.currentTimeMillis,
      requestNamespace: `voice:${session.sessionId}`,
      thread: undefined,
      // This session can already start turns in any mode over the WebSocket; MCP gets the same.
      client: {
        sessionId: session.sessionId,
        label: "T3Bud",
        access: session.scopes.includes(AuthOrchestrationOperateScope)
          ? "full-access"
          : "read-only",
      },
      linkedEnvironments: false,
    };
    return yield* mcp
      .call(McpInvocationContext.withRuntimeModeCeiling(scope, runtimeModeCeiling), input)
      .pipe(
        Effect.map((result): VoiceCallMcpToolResult => ({
          text: resultText(result),
          isError: result.isError === true,
        })),
        Effect.catch((error) =>
          Effect.succeed({
            text: Predicate.hasProperty(error, "message") ? String(error.message) : String(error),
            isError: true,
          }),
        ),
      );
  });

  return VoiceMcpTools.of({ definitions, call });
});

export const layer = Layer.effect(VoiceMcpTools, make);
