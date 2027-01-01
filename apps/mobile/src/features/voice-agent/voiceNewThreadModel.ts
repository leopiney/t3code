import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  T3_PROJECT_FILE_NAME,
  type ResolvedServerSettings,
  type T3ProjectFile,
} from "@t3tools/contracts/t3ProjectFile";
import { type ModelSelection } from "@t3tools/contracts/modelSelection";
import { type ServerConfig } from "@t3tools/contracts/server";
import {
  resolveProjectSettings,
  type ResolvedProjectSettings,
} from "@t3tools/shared/projectSettings";
import { parseT3ProjectFile } from "@t3tools/shared/t3ProjectFile";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";

import {
  buildModelOptions,
  resolveDefaultableModelSelection,
  resolveNewTaskModelSelection,
} from "../../lib/modelOptions";
import { appAtomRegistry } from "../../state/atom-registry";
import { projectEnvironment } from "../../state/projects";
import { serverEnvironment } from "../../state/server";
import { stickyComposerModelSelectionAtom } from "../../state/use-composer-drafts";

type Project = EnvironmentProject;
type ProjectSettings = ResolvedProjectSettings<ResolvedServerSettings>;

/** The project's t3.json, or null when it is missing or this session can't read files. */
async function readProjectFile(project: Project): Promise<T3ProjectFile | null> {
  if (project.workspaceRoot === "") return null;
  const result = await executeAtomQuery(
    appAtomRegistry,
    projectEnvironment.readFile({
      environmentId: project.environmentId,
      input: { cwd: project.workspaceRoot, relativePath: T3_PROJECT_FILE_NAME, allowMissing: true },
    }),
    { reportFailure: false },
  );
  if (result._tag !== "Success") return null;
  const file = result.value;
  return file.exists === false || file.truncated ? null : parseT3ProjectFile(file.contents);
}

/** The new-task model: the project's default, else the last one picked, past usage limits. */
function newTaskModel(config: ServerConfig, project: Project, settings: ProjectSettings) {
  const projectDefault = resolveDefaultableModelSelection(
    config,
    settings.settings.defaultModelSelection,
    project.id,
  );
  const sticky = resolveDefaultableModelSelection(
    config,
    appAtomRegistry.get(stickyComposerModelSelectionAtom),
    project.id,
  );
  return resolveNewThreadModelSelection({
    defaultSelection: resolveNewTaskModelSelection({
      draftSelection: null,
      projectDefaultSelection: projectDefault,
      stickySelection: sticky,
      modelOptions: buildModelOptions(config, projectDefault ?? sticky, undefined, project.id),
    }),
    explicitSelection: projectDefault ? null : sticky,
    fallbackSelection: config.settings.fallbackModelSelection ?? null,
    providers: config.providers,
    settings: config.settings,
    projectId: project.id,
    now: Date.now(),
  }).selection;
}

/** The model a new task in the project starts with, or null when no provider is ready. */
export async function voiceNewThreadModel(project: Project): Promise<ModelSelection | null> {
  const config = appAtomRegistry.get(serverEnvironment.configValueAtom(project.environmentId));
  if (config === null) return null;
  const settings = resolveProjectSettings(
    config.settings,
    project.id,
    project,
    await readProjectFile(project),
  );
  return newTaskModel(config, project, settings);
}
