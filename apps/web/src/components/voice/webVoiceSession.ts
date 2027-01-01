import { resolveProviderInstanceDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { defaultProviderLabel } from "@t3tools/client-runtime/voice/context";
import {
  connectVoiceThreads,
  createVoiceThreadActions,
  createVoiceThreadSubscriber,
  selectVoiceEnvironment,
} from "@t3tools/client-runtime/voice/host";
import { VoiceSession } from "@t3tools/client-runtime/voice/session";
import type { VoiceActions, VoiceCallToken } from "@t3tools/client-runtime/voice/types";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { VoiceAgentError } from "@t3tools/contracts/voice";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import type { AnyRouter } from "@tanstack/react-router";

import { useComposerDraftStore } from "../../composerDraftStore";
import { getClientSettings } from "../../hooks/useSettings";
import { resolveNewThreadModelDefaults } from "../../lib/chatThreadActions";
import { readT3ProjectFile } from "../../lib/t3ProjectFileDefaults";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentPresentations, environmentSummaries } from "../../state/presentation";
import { environmentProjects } from "../../state/projects";
import { environmentServerConfigsAtom } from "../../state/server";
import {
  environmentThreadDetails,
  environmentThreadShells,
  threadEnvironment,
} from "../../state/threads";
import { voiceCallCandidatesAtom, voiceEnvironment } from "../../state/voice";
import { buildThreadRouteParams } from "../../threadRoutes";
import { createWebVoiceTransport } from "./webVoiceTransport";

function unwrap<A>(result: AtomCommandResult<A, unknown>): A {
  if (result._tag === "Success") return result.value;
  if (isAtomCommandInterrupted(result)) throw new Error("the request was cancelled");
  const error = squashAtomCommandFailure(result);
  throw error instanceof Error ? error : new Error(String(error));
}

/** Mints the call token on the primary environment if it holds the ElevenLabs key, else the first connected one that does. */
async function createCallToken(): Promise<VoiceCallToken> {
  const environmentId = selectVoiceEnvironment(appAtomRegistry.get(voiceCallCandidatesAtom));
  if (environmentId === null) {
    throw new VoiceAgentError({
      reason: "notConfigured",
      detail: "Add an ElevenLabs API key in Settings › Voice.",
    });
  }
  const result = await runAtomCommand(appAtomRegistry, voiceEnvironment.createCallToken, {
    environmentId,
    input: {},
  });
  return { token: unwrap(result).token, environmentId };
}

/** The model New thread would pick in the project: its default, else the composer's last pick. */
const newThreadModel: VoiceActions["newThreadModel"] = async (project) => {
  // Environment reads wait for a connection; an offline project would hang the tool call.
  if (
    !appAtomRegistry
      .get(environmentSummaries.connectedEnvironmentIdsAtom)
      .includes(project.environmentId)
  ) {
    return null;
  }
  const serverConfig = appAtomRegistry.get(environmentServerConfigsAtom).get(project.environmentId);
  const settings = serverConfig?.settings ?? DEFAULT_SERVER_SETTINGS;
  const projectFile =
    project.workspaceRoot === ""
      ? null
      : await readT3ProjectFile(project.environmentId, project.workspaceRoot);
  const projectSettings = resolveProjectSettings(settings, project.id, project, projectFile);
  const { stickyActiveProvider, stickyModelSelectionByProvider } = useComposerDraftStore.getState();
  return resolveNewThreadModelDefaults({
    projectDefault: projectSettings.settings.defaultModelSelection ?? null,
    composerPick: stickyActiveProvider
      ? (stickyModelSelectionByProvider[stickyActiveProvider] ?? null)
      : null,
    providers: serverConfig?.providers ?? [],
    settings,
    projectId: project.id,
    now: Date.now(),
  }).selection;
};

/** The one voice session of this window, wired to the app's threads, commands and router. */
export function createWebVoiceSession(router: AnyRouter): {
  readonly session: VoiceSession;
  /** Feeds the session every listed thread until the returned function is called. */
  readonly connect: () => () => void;
} {
  const session = new VoiceSession({
    transport: createWebVoiceTransport(),
    createCallToken,
    actions: {
      ...createVoiceThreadActions({
        registry: appAtomRegistry,
        commands: threadEnvironment,
        callMcpTool: voiceEnvironment.callMcpTool,
      }),
      openThread: (ref) =>
        router.navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) }),
      newThreadModel,
    },
    subscribeThread: createVoiceThreadSubscriber(
      appAtomRegistry,
      environmentThreadDetails.threadAtom,
    ),
    childRequests: (ref) => appAtomRegistry.get(environmentThreadShells.childThreadInputsAtom(ref)),
    speakMode: getClientSettings().t3BudSpeaks,
    animal: () => getClientSettings().t3BudAnimal,
    providerLabel: (thread) => {
      const provider = appAtomRegistry
        .get(environmentServerConfigsAtom)
        .get(thread.environmentId)
        ?.providers.find((candidate) => candidate.instanceId === thread.providerInstanceId);
      return provider ? resolveProviderInstanceDisplayName(provider) : defaultProviderLabel(thread);
    },
    environmentLabel: (environmentId) =>
      appAtomRegistry.get(environmentPresentations.presentationAtom(environmentId))?.entry.target
        .label ?? null,
    reportError: (message, cause) => console.warn(`[t3bud] ${message}`, cause),
  });
  return {
    session,
    connect: () =>
      connectVoiceThreads(session, {
        registry: appAtomRegistry,
        threadsAtom: environmentThreadShells.navigationThreadShellsAtom,
        projectsAtom: environmentProjects.projectsAtom,
      }),
  };
}
