import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { msg, type Msg } from "gt-react-native";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentPresentations } from "./presentation";
import { environmentSession } from "./session";

export const voiceEnvironment = {
  createCallToken: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:voice:create-call-token",
    tag: WS_METHODS.voiceCreateCallToken,
  }),
  syncAgent: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:voice:sync-agent",
    tag: WS_METHODS.voiceSyncAgent,
  }),
  callMcpTool: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:voice:call-mcp-tool",
    tag: WS_METHODS.voiceCallMcpTool,
  }),
};

/**
 * Connected environments as voice call candidates. Keep it mounted while a call can start:
 * a cold permission read is false.
 */
export const voiceCallCandidatesAtom = Atom.make((get) =>
  [...get(environmentPresentations.presentationsAtom)].flatMap(([environmentId, presentation]) => {
    if (presentation.connection.phase !== "connected") return [];
    return [
      {
        environmentId,
        label: presentation.entry.target.label,
        // Mobile has no local environment to prefer.
        primary: false,
        hasKey: (presentation.serverConfig?.settings.voiceAgent.elevenLabsApiKey ?? "") !== "",
        canCall: get(voiceEnvironment.createCallToken.permissionAtom(environmentId)),
        sessionLoaded: AsyncResult.isSuccess(
          get(environmentSession.sessionStateAtom(environmentId)),
        ),
      },
    ];
  }),
).pipe(Atom.withLabel("mobile-voice-call-candidates"));

/** Why this device can't place a call, or null when it can or the sessions are still loading. */
export const voiceCallBlockerAtom = Atom.make((get): string | Msg | null => {
  const candidates = get(voiceCallCandidatesAtom);
  if (candidates.length === 0) return msg`Connect to an environment to call T3Bud.`;
  const keyed = candidates.filter((candidate) => candidate.hasKey);
  const [first] = keyed;
  if (first === undefined) return msg`Add an ElevenLabs API key in Settings › Voice.`;
  if (keyed.some((candidate) => candidate.canCall || !candidate.sessionLoaded)) return null;
  return keyed.length === 1
    ? msg`This session can't start calls on ${{ name: first.label }}.`
    : msg`This session can't start calls on the environments with an ElevenLabs key.`;
}).pipe(Atom.withLabel("mobile-voice-call-blocker"));
