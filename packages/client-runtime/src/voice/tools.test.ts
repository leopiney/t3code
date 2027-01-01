import { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { VOICE_AGENT_TOOL_NAMES } from "@t3tools/contracts/voice";
import { type OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { describe, expect, it, vi } from "vite-plus/test";

import { scopedThreadKey } from "../environment/scoped.ts";
import type { EnvironmentThreadShell } from "../state/models.ts";
import { buildVoiceThreadRows, VoiceHandles } from "./context.ts";
import { createVoiceTools, VoiceHeardRequests } from "./tools.ts";
import type { VoiceActions } from "./types.ts";
import {
  approvalFields,
  approvalProjection,
  environmentId,
  project,
  projection,
  questionProjection,
  shell,
  T0,
  workingFields,
} from "./voice.testkit.ts";

const keyOf = (thread: EnvironmentThreadShell) =>
  scopedThreadKey({ environmentId, threadId: thread.id });

const remoteEnvironmentId = EnvironmentId.make("environment-remote");
const model = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6.1-sol" };

function harness(
  thread: EnvironmentThreadShell,
  options: {
    readonly open?: boolean;
    readonly read?: OrchestrationV2ThreadProjection;
    readonly children?: ReadonlyArray<EnvironmentThreadShell>;
    /** False: the agent has not been told of the fixtures' requests. */
    readonly heard?: boolean;
    /** False: the app spoke last, so the user has not asked for anything yet. */
    readonly userSpokeLast?: boolean;
  } = {},
) {
  const projects = [
    project("project-v2", "shop"),
    { ...project("project-api", "api"), environmentId: remoteEnvironmentId },
  ];
  const rows = buildVoiceThreadRows({ threads: [thread], projects });
  const handles = new VoiceHandles();
  handles.of(keyOf(thread));
  const heard = new VoiceHeardRequests();
  if (options.heard !== false) {
    // The user heard of the fixtures' requests and answered.
    heard.mark(RuntimeRequestId.make("approval-request"));
    heard.mark(RuntimeRequestId.make("question-request"));
    heard.userSpoke();
  }
  const actions = {
    callMcpTool: vi.fn<VoiceActions["callMcpTool"]>(async () => ({ text: "done", isError: false })),
    respondToApproval: vi.fn<VoiceActions["respondToApproval"]>(async () => {}),
    respondToUserInput: vi.fn<VoiceActions["respondToUserInput"]>(async () => {}),
    readThread: vi.fn<VoiceActions["readThread"]>(async () => options.read ?? projection()),
    openThread: vi.fn<VoiceActions["openThread"]>(),
    newThreadModel: vi.fn<VoiceActions["newThreadModel"]>(async () => model),
  };
  const tools = createVoiceTools({
    rows: () => rows,
    projects: () => projects,
    handles,
    openThreadKey: () => (options.open === false ? null : keyOf(thread)),
    environmentId: () => environmentId,
    actions,
    childRequests: () => options.children ?? [],
    heard,
    userSpokeLast: () => options.userSpokeLast ?? true,
    nextUpdate: () => "No updates are waiting.",
    record: () => {},
    now: () => T0,
  });
  return { tools, actions, heard };
}

describe("T3 MCP tools", () => {
  it.each([
    ["a handle", { threadId: "t1" }],
    ["its id", { threadId: "cart" }],
    ["nothing, for the open thread", {}],
  ])("a thread tool given %s calls the thread's environment with its id", async (_, target) => {
    const thread = shell("cart");
    const { tools, actions } = harness(thread);

    expect(await tools.t3_thread_send({ ...target, message: "Fix the lint too" })).toBe("done");
    expect(actions.callMcpTool).toHaveBeenCalledWith(environmentId, {
      name: "t3_thread_send",
      arguments: { threadId: thread.id, message: "Fix the lint too" },
    });
  });

  it("a launch names its project by id, on that project's environment, with New thread's model", async () => {
    const { tools, actions } = harness(shell("cart"));
    const workspaceStrategy = { type: "worktree", baseRef: "origin/main", startFromOrigin: true };

    await tools.t3_thread_launch({ projectId: "api", title: "Dark mode", workspaceStrategy });

    expect(actions.callMcpTool).toHaveBeenCalledWith(remoteEnvironmentId, {
      name: "t3_thread_launch",
      // New thread's model rides along: MCP only knows the project's saved default.
      arguments: {
        projectId: "project-api",
        title: "Dark mode",
        workspaceStrategy,
        modelSelection: model,
      },
    });
  });

  it("an id the snapshot doesn't list yet passes through to the call's environment", async () => {
    const { tools, actions } = harness(shell("cart"));

    await tools.t3_thread_read({ threadId: "just-launched" });

    expect(actions.callMcpTool).toHaveBeenCalledWith(environmentId, {
      name: "t3_thread_read",
      arguments: { threadId: "just-launched" },
    });
  });

  it("a write waits for the user to ask; a read does not", async () => {
    const { tools, actions } = harness(shell("cart"), { userSpokeLast: false });

    expect(await tools.t3_thread_interrupt({ threadId: "t1" })).toMatch(/^The user has not spoken/);
    expect(actions.callMcpTool).not.toHaveBeenCalled();
    expect(await tools.t3_thread_list({})).toBe("done");
  });

  it("reports an unknown handle, a missing open thread and a failed call", async () => {
    const { tools, actions } = harness(shell("cart"), { open: false });

    expect(await tools.t3_thread_send({ threadId: "t9", message: "Go" })).toBe(
      "There is no thread t9. Use a handle from the latest snapshot.",
    );
    expect(await tools.t3_thread_send({ message: "Go" })).toBe(
      "No thread is open in the app. Pass thread with the handle of the one you mean.",
    );
    expect(actions.callMcpTool).not.toHaveBeenCalled();
    actions.callMcpTool.mockResolvedValueOnce({ text: "Thread not found.", isError: true });
    expect(await tools.t3_thread_send({ threadId: "t1", message: "Go" })).toBe(
      'That failed: "Thread not found."',
    );
  });
});

describe("t3_answer_request", () => {
  const waiting = () =>
    harness(shell("stripe", workingFields("stripe", T0 - 60_000)), {
      read: approvalProjection("pnpm db:migrate"),
    });

  it.each([
    [
      "approve_once",
      "accept",
      'Approved once the request to run a command: "pnpm db:migrate". Codex in t1 carries on.',
    ],
    [
      "decline",
      "decline",
      'Declined the request to run a command: "pnpm db:migrate". Codex in t1 gets told no.',
    ],
  ] as const)("answers %s with %s", async (decision, sent, reply) => {
    const { tools, actions } = waiting();

    expect(await tools[VOICE_AGENT_TOOL_NAMES.answerRequest]({ decision })).toBe(reply);
    expect(actions.respondToApproval).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: ThreadId.make("stripe") }),
      RuntimeRequestId.make("approval-request"),
      sent,
    );
  });

  it.each(["approve_always", "acceptForSession", "accept"])(
    "refuses the broader decision %s",
    async (decision) => {
      const { tools, actions } = waiting();

      expect(await tools[VOICE_AGENT_TOOL_NAMES.answerRequest]({ decision })).toBe(
        "By voice you can only approve once or decline. For anything broader the user has to answer in the app.",
      );
      expect(actions.respondToApproval).not.toHaveBeenCalled();
    },
  );

  it("asks for a decision and says what the approval wants", async () => {
    const { tools } = waiting();

    expect(await tools[VOICE_AGENT_TOOL_NAMES.answerRequest]({})).toBe(
      't1 waits for approval to run a command: "pnpm db:migrate". Pass decision: approve_once or decline.',
    );
  });

  it("answers only the approval the user heard about, once they speak after hearing it", async () => {
    const { tools, actions, heard } = waiting();
    // The described request was answered elsewhere and the agent asked for another.
    actions.readThread.mockResolvedValue(approvalProjection("git push --force", "approval-b"));
    const approve = () => tools[VOICE_AGENT_TOOL_NAMES.answerRequest]({ decision: "approve_once" });

    expect(await approve()).toBe(
      't1 waits for approval to run a command: "git push --force", which the user has not heard about. Ask them about it, then call again.',
    );
    // The refusal told the agent, not the user: a retry without their word is refused too.
    expect(await approve()).toMatch(/^The user has not spoken since this request/);
    expect(actions.respondToApproval).not.toHaveBeenCalled();

    heard.userSpoke();
    expect(await approve()).toBe(
      'Approved once the request to run a command: "git push --force". Codex in t1 carries on.',
    );
    expect(actions.respondToApproval).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: ThreadId.make("stripe") }),
      RuntimeRequestId.make("approval-b"),
      "accept",
    );
  });

  it("answers a hidden subagent's approval on the subagent", async () => {
    const parent: EnvironmentThreadShell = {
      ...shell("parent", workingFields("parent", T0 - 60_000)),
      pendingSubagentRequest: "approval",
    };
    const child = shell("child", approvalFields("child", T0));
    const { tools, actions } = harness(parent, { children: [child] });
    actions.readThread.mockImplementation(async (ref) =>
      ref.threadId === child.id ? approvalProjection("pnpm db:migrate") : projection(),
    );

    expect(await tools[VOICE_AGENT_TOOL_NAMES.answerRequest]({ decision: "approve_once" })).toBe(
      'Approved once the request to run a command: "pnpm db:migrate". t1\'s subagent "child" carries on.',
    );
    expect(actions.respondToApproval).toHaveBeenCalledWith(
      { environmentId, threadId: child.id },
      RuntimeRequestId.make("approval-request"),
      "accept",
    );
  });

  it.each([
    [
      {},
      { answer: "MySQL" },
      '"MySQL" is not an option for "Which database should it use?". Options: "Postgres", "SQLite".',
      null,
    ],
    [
      {},
      { answers: ["Postgres", "SQLite"] },
      '"Which database should it use?" takes one answer. Options: "Postgres", "SQLite".',
      null,
    ],
    [{}, { answer: "postgres" }, "Answered. Codex in t1 carries on.", { database: "postgres" }],
    [
      { multiSelect: true },
      { answers: ["Postgres", "SQLite"] },
      "Answered. Codex in t1 carries on.",
      { database: ["postgres", "SQLite"] },
    ],
    [
      { multiSelect: true },
      { answer: "Postgres, SQLite" },
      "Answered. Codex in t1 carries on.",
      { database: ["postgres", "SQLite"] },
    ],
  ] as const)(
    "answers a question %j given %j with the options it offers",
    async (question, parameters, reply, answers) => {
      const { tools, actions } = harness(shell("db", workingFields("db", T0 - 60_000)), {
        read: questionProjection(question),
      });

      expect(await tools[VOICE_AGENT_TOOL_NAMES.answerRequest](parameters)).toBe(reply);
      if (answers === null) {
        expect(actions.respondToUserInput).not.toHaveBeenCalled();
      } else {
        expect(actions.respondToUserInput).toHaveBeenCalledWith(
          expect.objectContaining({ threadId: ThreadId.make("db") }),
          RuntimeRequestId.make("question-request"),
          answers,
        );
      }
    },
  );

  it("answers a question only once the user speaks after the agent heard it", async () => {
    const { tools, actions, heard } = harness(shell("db", workingFields("db", T0 - 60_000)), {
      read: questionProjection(),
      heard: false,
    });
    const answer = () => tools[VOICE_AGENT_TOOL_NAMES.answerRequest]({ answer: "Postgres" });

    expect(await answer()).toMatch(/which the user has not heard\. Ask them/);
    expect(await answer()).toMatch(/^The user has not spoken since this request/);
    expect(actions.respondToUserInput).not.toHaveBeenCalled();

    heard.userSpoke();
    expect(await answer()).toBe("Answered. Codex in t1 carries on.");
  });
});
