import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { selectVoiceEnvironment, type VoiceEnvironmentCandidate } from "./host.ts";

const primary = EnvironmentId.make("primary");
const remote = EnvironmentId.make("remote");

describe("selectVoiceEnvironment", () => {
  const candidate = (
    environmentId: EnvironmentId,
    fields: Partial<VoiceEnvironmentCandidate>,
  ): VoiceEnvironmentCandidate => ({
    environmentId,
    primary: environmentId === primary,
    hasKey: true,
    canCall: true,
    ...fields,
  });

  it.each([
    ["prefers the primary", [candidate(remote, {}), candidate(primary, {})], primary],
    [
      "falls back to another keyed environment",
      [candidate(primary, { hasKey: false }), candidate(remote, {})],
      remote,
    ],
    [
      "skips a read-only primary for one that may call",
      [candidate(primary, { canCall: false }), candidate(remote, {})],
      remote,
    ],
    [
      "still picks a keyed one when none may call, so the server names the missing scope",
      [candidate(primary, { canCall: false }), candidate(remote, { canCall: false })],
      primary,
    ],
    ["finds none without a key", [candidate(primary, { hasKey: false })], null],
  ] as const)("%s", (_, candidates, selected) => {
    expect(selectVoiceEnvironment(candidates)).toBe(selected);
  });
});
