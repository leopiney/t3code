import { describe, expect, it } from "@effect/vitest";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { AuthSessionId, EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as McpSchema from "effect/ai/McpSchema";

import type * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import type * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as VoiceMcpTools from "./VoiceMcpTools.ts";

const session = (
  scopes: EnvironmentAuth.AuthenticatedSession["scopes"],
): EnvironmentAuth.AuthenticatedSession => ({
  sessionId: AuthSessionId.make("session-voice"),
  subject: "user",
  method: "browser-session-cookie",
  scopes,
});

const layer = (seen: Array<McpInvocationContext.McpInvocationScope>, maxRuntimeMode?: "auto") =>
  VoiceMcpTools.layer.pipe(
    Layer.provide(
      Layer.succeed(McpHttpServer.McpInProcessTools, {
        tools: [],
        call: (scope) =>
          Effect.sync(() => {
            seen.push(scope);
            return new McpSchema.CallToolResult({
              content: [{ type: "text", text: "listed" }],
            });
          }),
      }),
    ),
    Layer.provide(
      Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
        getEnvironmentId: Effect.succeed(EnvironmentId.make("environment-voice")),
      }),
    ),
    Layer.provide(
      ServerSettings.ServerSettingsService.layerTest(
        {},
        maxRuntimeMode === undefined
          ? undefined
          : { organization: "Acme", lockedSettings: [], limits: { maxRuntimeMode } },
      ),
    ),
  );

describe("VoiceMcpTools", () => {
  it.effect.each([
    [
      "an operating session acts with full access",
      [AuthOrchestrationOperateScope],
      undefined,
      "full-access",
      undefined,
    ],
    [
      "a read-only session stays read-only",
      [AuthOrchestrationReadScope],
      undefined,
      "read-only",
      undefined,
    ],
    [
      "an administrator's ceiling caps the session",
      [AuthOrchestrationOperateScope],
      "auto",
      "full-access",
      "auto",
    ],
  ] as const)("%s", ([, scopes, ceiling, access, narrowedTo]) => {
    const seen: Array<McpInvocationContext.McpInvocationScope> = [];
    return Effect.gen(function* () {
      const tools = yield* VoiceMcpTools.VoiceMcpTools;
      const result = yield* tools.call(session(scopes), { name: "t3_thread_list", arguments: {} });

      expect(result).toEqual({ text: "listed", isError: false });
      expect(seen[0]?.thread).toBeUndefined();
      expect(seen[0]?.client?.access).toBe(access);
      expect(seen[0]?.client?.narrowedTo?.runtimeMode).toBe(narrowedTo);
    }).pipe(Effect.provide(layer(seen, ceiling)));
  });
});
