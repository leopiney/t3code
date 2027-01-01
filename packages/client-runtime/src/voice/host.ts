import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { VoiceCallMcpToolInput, VoiceCallMcpToolResult } from "@t3tools/contracts/voice";
import type * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import type {
  RespondToThreadApprovalInput,
  RespondToThreadUserInputInput,
  ThreadCommandInput,
} from "../operations/commands.ts";
import type {
  EnvironmentProject,
  EnvironmentThread,
  EnvironmentThreadShell,
} from "../state/models.ts";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
  type AtomCommand,
} from "../state/runtime.ts";
import type { VoiceActions, VoiceThreadSubscriber, VoiceThreadsInput } from "./types.ts";

type EnvironmentCommand<Input, A = unknown> = AtomCommand<
  { readonly environmentId: EnvironmentId; readonly input: Input },
  A,
  unknown
>;

/** The thread commands both clients build with `createThreadEnvironmentAtoms`. */
export interface VoiceThreadCommands {
  readonly respondToApproval: EnvironmentCommand<RespondToThreadApprovalInput>;
  readonly respondToUserInput: EnvironmentCommand<RespondToThreadUserInputInput>;
  readonly readProjection: EnvironmentCommand<ThreadCommandInput, OrchestrationV2ThreadProjection>;
}

async function runCommand<Input, A>(
  registry: AtomRegistry.AtomRegistry,
  command: EnvironmentCommand<Input, A>,
  environmentId: EnvironmentId,
  input: Input,
): Promise<A> {
  const result = await runAtomCommand(registry, command, { environmentId, input });
  if (result._tag === "Success") return result.value;
  if (isAtomCommandInterrupted(result)) throw new Error("the request was cancelled");
  const error = squashAtomCommandFailure(result);
  throw error instanceof Error ? error : new Error(String(error));
}

/**
 * The actions that work the same on every client. The host adds `openThread` (its navigation)
 * and `newThreadModel` (its new-thread defaults) to make `VoiceActions`. Pass the clients'
 * `voiceEnvironment.callMcpTool` as `callMcpTool`.
 */
export function createVoiceThreadActions(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly commands: VoiceThreadCommands;
  readonly callMcpTool: EnvironmentCommand<VoiceCallMcpToolInput, VoiceCallMcpToolResult>;
}): Omit<VoiceActions, "openThread" | "newThreadModel"> {
  const { registry, commands } = input;
  return {
    callMcpTool: (environmentId, call) =>
      runCommand(registry, input.callMcpTool, environmentId, call),
    respondToApproval: async (ref, requestId, decision) => {
      await runCommand(registry, commands.respondToApproval, ref.environmentId, {
        threadId: ref.threadId,
        requestId,
        decision,
      });
    },
    respondToUserInput: async (ref, requestId, answers) => {
      await runCommand(registry, commands.respondToUserInput, ref.environmentId, {
        threadId: ref.threadId,
        requestId,
        answers,
      });
    },
    readThread: (ref) =>
      runCommand(registry, commands.readProjection, ref.environmentId, { threadId: ref.threadId }),
  };
}

/** Streams a thread's projection from the clients' `environmentThreadDetails.threadAtom`. */
export function createVoiceThreadSubscriber(
  registry: AtomRegistry.AtomRegistry,
  threadAtom: (ref: ScopedThreadRef) => Atom.Atom<EnvironmentThread | null>,
): VoiceThreadSubscriber {
  return (ref, listener) =>
    registry.subscribe(threadAtom(ref), (thread) => listener(thread?.projection ?? null), {
      immediate: true,
    });
}

/**
 * Feeds the session every listed thread and project until the returned function is called.
 * Pass the clients' `navigationThreadShellsAtom` and `projectsAtom`.
 */
export function connectVoiceThreads(
  session: { readonly setThreads: (input: VoiceThreadsInput) => void },
  input: {
    readonly registry: AtomRegistry.AtomRegistry;
    readonly threadsAtom: Atom.Atom<ReadonlyArray<EnvironmentThreadShell>>;
    readonly projectsAtom: Atom.Atom<ReadonlyArray<EnvironmentProject>>;
  },
): () => void {
  const { registry, threadsAtom, projectsAtom } = input;
  const push = () =>
    session.setThreads({
      threads: registry.get(threadsAtom),
      projects: registry.get(projectsAtom),
    });
  const stopThreads = registry.subscribe(threadsAtom, push);
  const stopProjects = registry.subscribe(projectsAtom, push);
  push();
  return () => {
    stopThreads();
    stopProjects();
  };
}

export interface VoiceEnvironmentCandidate {
  readonly environmentId: EnvironmentId;
  readonly primary: boolean;
  /** Its server settings hold an ElevenLabs API key (clients see the redacted value). */
  readonly hasKey: boolean;
  /** This client may mint a call token there: `voiceEnvironment.createCallToken.permissionAtom`. */
  readonly canCall: boolean;
}

/**
 * The primary environment when it holds a key, else the first connected one that does, among
 * those this client may call from. When none may, the same order without the permission, so
 * the call fails with the server's missing-scope error rather than a missing-key one.
 */
export function selectVoiceEnvironment(
  candidates: ReadonlyArray<VoiceEnvironmentCandidate>,
): EnvironmentId | null {
  const keyed = candidates.filter((candidate) => candidate.hasKey);
  const pick = (from: ReadonlyArray<VoiceEnvironmentCandidate>) =>
    from.find((candidate) => candidate.primary) ?? from[0];
  return (
    (pick(keyed.filter((candidate) => candidate.canCall)) ?? pick(keyed))?.environmentId ?? null
  );
}
