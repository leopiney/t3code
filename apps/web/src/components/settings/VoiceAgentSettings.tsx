import { useAtomValue } from "@effect/atom-react";
import { Radio as RadioPrimitive } from "@base-ui/react/radio";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  DEFAULT_T3BUD_BACKGROUND,
  DEFAULT_T3BUD_SIZE,
  MAX_T3BUD_SIZE,
  MIN_T3BUD_SIZE,
  T3BUD_BACKGROUND_PRESETS,
  T3BudAnimal,
  T3BudBackground,
  VoiceAgentSpeakMode,
} from "@t3tools/contracts/voice";
import * as Schema from "effect/Schema";
import { msg, T, useGT, useMessages, Var, type Msg } from "gt-react";
import { ExternalLinkIcon } from "lucide-react";
import { useState, type CSSProperties } from "react";

import {
  updateClientSettings,
  useClientSettings,
  useEnvironmentSettings,
} from "../../hooks/useSettings";
import type { EnvironmentPresentation } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { voiceEnvironment } from "../../state/voice";
import { Button, InlineButton } from "../ui/button";
import { RadioGroup } from "../ui/radio-group";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import {
  selectT3BudAnimal,
  selectT3BudBackground,
  selectT3BudEnabled,
  selectT3BudSize,
  selectT3BudSpeaks,
  t3BudAssetUrl,
} from "../voice/t3BudCall";
import { SecretInput } from "./SecretInput";
import { useSettingsScope } from "./SettingsScopeContext";
import { ThemeColorPicker } from "./ThemeColorPicker";
import { useSearchableSetting } from "./settingsSearch";
import {
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";

const isT3BudBackground = Schema.is(T3BudBackground);

const ELEVENLABS_API_KEYS_URL = "https://elevenlabs.io/app/developers/api-keys";

const ANIMAL_LABELS: Record<T3BudAnimal, string | Msg> = {
  wolf: msg`Wolf`,
  frog: msg`Frog`,
  capybara: msg`Capybara`,
  axolotl: msg`Axolotl`,
};

const SPEAK_MODE_LABELS: Record<VoiceAgentSpeakMode, string | Msg> = {
  all: msg`Finished work and what needs you`,
  needs: msg`Only what needs you`,
  none: msg`Nothing`,
};

type SetupState =
  | { readonly status: "idle" }
  | { readonly status: "running" }
  | { readonly status: "done" | "failed"; readonly message: string };

export function VoiceAgentSettingsPanel() {
  const gt = useGT();
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const { environment, scope } = useSettingsScope();
  const t3BudEnabled = useClientSettings(selectT3BudEnabled);
  const speakMode = useClientSettings(selectT3BudSpeaks);
  const animal = useClientSettings(selectT3BudAnimal);
  const size = useClientSettings(selectT3BudSize);
  const background = useClientSettings(selectT3BudBackground);
  const sizeRatio = (size - MIN_T3BUD_SIZE) / (MAX_T3BUD_SIZE - MIN_T3BUD_SIZE);
  const sizeSliderStyle = {
    "--settings-slider-progress": `${sizeRatio * 100}%`,
    "--settings-slider-fill-offset": `${0.5 - sizeRatio}rem`,
  } as CSSProperties;

  return (
    <SettingsPageContainer>
      <SettingsSection id="elevenlabs" title="ElevenLabs">
        {environment === null ? (
          <SettingsRow
            {...searchableSetting("voice-elevenlabs-key")}
            description={
              scope.kind === "unavailable"
                ? scope.message
                : scope.kind === "environment"
                  ? gt`Reconnect ${{ name: scope.label }} to change its ElevenLabs API key.`
                  : gt`Connect an environment to keep the ElevenLabs API key on it.`
            }
          />
        ) : environment.serverConfig?.environment.capabilities.voiceAgent === true ? (
          <ElevenLabsSettings key={environment.environmentId} environment={environment} />
        ) : (
          <SettingsRow
            {...searchableSetting("voice-elevenlabs-key")}
            description={gt`Update ${{ name: environment.label }} to keep an ElevenLabs API key on it.`}
          />
        )}
      </SettingsSection>

      <SettingsSection id="t3bud" title={gt`T3Bud`}>
        <SettingsRow
          {...searchableSetting("t3bud-enabled")}
          description={gt`A voice buddy in the corner of every screen on this device. Call it to hear what your threads need and tell them what to do.`}
          control={
            <Switch
              checked={t3BudEnabled}
              onCheckedChange={(checked) =>
                void updateClientSettings({ t3BudEnabled: Boolean(checked) })
              }
              aria-label={gt`Show T3Bud`}
            />
          }
        />
        <SettingsRow
          {...searchableSetting("t3bud-animal")}
          description={gt`The animal T3Bud appears as on this device. It plays the same one on calls.`}
        >
          <T3BudAnimalPicker
            value={animal}
            background={background}
            onValueChange={(next) => void updateClientSettings({ t3BudAnimal: next })}
          />
        </SettingsRow>
        <SettingsRow
          {...searchableSetting("t3bud-size")}
          description={gt`How wide T3Bud's circle is on this device. The animal grows and shrinks with it.`}
          resetAction={
            size !== DEFAULT_T3BUD_SIZE ? (
              <SettingResetButton
                ariaLabel={gt`Reset T3Bud size to default`}
                onClick={() => void updateClientSettings({ t3BudSize: DEFAULT_T3BUD_SIZE })}
              />
            ) : null
          }
          control={
            <div className="flex w-full items-center gap-3 sm:w-52">
              <output
                className="min-w-12 rounded-md bg-muted px-2 py-1 text-center font-mono text-xs font-medium tabular-nums text-foreground"
                htmlFor="t3bud-size-slider"
              >
                {size}px
              </output>
              <input
                aria-label={gt`T3Bud size`}
                className="settings-slider min-w-0 flex-1"
                id="t3bud-size-slider"
                max={MAX_T3BUD_SIZE}
                min={MIN_T3BUD_SIZE}
                onChange={(event) => {
                  const t3BudSize = Number(event.currentTarget.value);
                  if (
                    Number.isInteger(t3BudSize) &&
                    t3BudSize >= MIN_T3BUD_SIZE &&
                    t3BudSize <= MAX_T3BUD_SIZE
                  ) {
                    void updateClientSettings({ t3BudSize });
                  }
                }}
                step={4}
                style={sizeSliderStyle}
                type="range"
                value={size}
              />
            </div>
          }
        />
        <SettingsRow
          {...searchableSetting("t3bud-background")}
          description={gt`The color of T3Bud's circle on this device.`}
          resetAction={
            background !== DEFAULT_T3BUD_BACKGROUND ? (
              <SettingResetButton
                ariaLabel={gt`Reset T3Bud background to default`}
                onClick={() =>
                  void updateClientSettings({ t3BudBackground: DEFAULT_T3BUD_BACKGROUND })
                }
              />
            ) : null
          }
          control={
            <T3BudBackgroundPicker
              value={background}
              onValueChange={(next) => void updateClientSettings({ t3BudBackground: next })}
            />
          }
        />
        <SettingsRow
          {...searchableSetting("t3bud-speaks")}
          description={gt`What T3Bud says on a call without a question from you. Approvals, questions, failures and usage limits need you. Everything else still reaches it quietly, so you can ask.`}
          control={
            <Select
              value={speakMode}
              onValueChange={(value) => {
                const mode = VoiceAgentSpeakMode.literals.find((candidate) => candidate === value);
                if (mode) void updateClientSettings({ t3BudSpeaks: mode });
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-full sm:w-64"
                aria-label={gt`Speak updates aloud`}
              >
                <SelectValue>
                  {(value: VoiceAgentSpeakMode) => m(SPEAK_MODE_LABELS[value])}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {VoiceAgentSpeakMode.literals.map((mode) => (
                  <SelectItem hideIndicator key={mode} value={mode}>
                    {m(SPEAK_MODE_LABELS[mode])}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />
      </SettingsSection>
    </SettingsPageContainer>
  );
}

/** Every animal as its icon; the chosen one is ringed and the rest dim until hovered. */
function T3BudAnimalPicker({
  value,
  background,
  onValueChange,
}: {
  readonly value: T3BudAnimal;
  readonly background: T3BudBackground;
  readonly onValueChange: (animal: T3BudAnimal) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <RadioGroup
      aria-label={gt`T3Bud's animal`}
      value={value}
      onValueChange={(next) => {
        const animal = T3BudAnimal.literals.find((candidate) => candidate === next);
        if (animal) onValueChange(animal);
      }}
      className="mt-3 mb-2 grid max-w-md grid-cols-4"
    >
      {T3BudAnimal.literals.map((option) => (
        <RadioPrimitive.Root
          key={option}
          value={option}
          className="flex cursor-pointer flex-col items-center gap-1.5 rounded-lg p-2 text-muted-foreground opacity-50 outline-none transition-opacity hover:opacity-80 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-checked:bg-primary/8 data-checked:text-foreground data-checked:opacity-100 data-checked:ring-2 data-checked:ring-inset data-checked:ring-primary dark:data-checked:bg-primary/15"
        >
          <img
            src={t3BudAssetUrl(option, "png")}
            alt=""
            draggable={false}
            width={56}
            height={56}
            className="size-14 rounded-full bg-t3bud"
            style={{ backgroundColor: background }}
          />
          <span className="text-xs font-medium">{m(ANIMAL_LABELS[option])}</span>
        </RadioPrimitive.Root>
      ))}
    </RadioGroup>
  );
}

/** The preset swatches, then a picker for any other color. */
function T3BudBackgroundPicker({
  value,
  onValueChange,
}: {
  readonly value: T3BudBackground;
  readonly onValueChange: (color: T3BudBackground) => void;
}) {
  const gt = useGT();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <RadioGroup
        aria-label={gt`T3Bud's background color`}
        value={value.toLowerCase()}
        onValueChange={(next) => {
          if (isT3BudBackground(next)) onValueChange(next);
        }}
        className="flex-row flex-wrap"
      >
        {T3BUD_BACKGROUND_PRESETS.map((preset) => (
          <RadioPrimitive.Root
            key={preset.color}
            value={preset.color}
            aria-label={gt`${{ name: preset.label }}`}
            className="size-6 cursor-pointer rounded-full border border-foreground/30 outline-none transition-transform hover:scale-105 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-checked:ring-2 data-checked:ring-inset data-checked:ring-primary"
            style={{ backgroundColor: preset.color }}
          />
        ))}
      </RadioGroup>
      <ThemeColorPicker
        label={gt`T3Bud background`}
        spectrum
        value={value}
        onChange={(next) => {
          if (isT3BudBackground(next)) onValueChange(next.toLowerCase());
        }}
      />
    </div>
  );
}

function ElevenLabsSettings({ environment }: { readonly environment: EnvironmentPresentation }) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const { environmentId } = environment;
  // Clients see the redaction marker for a stored key and "" without one.
  const hasKey =
    useEnvironmentSettings(environmentId, (settings) => settings.voiceAgent.elevenLabsApiKey) !==
    "";
  const canSetUp = useAtomValue(voiceEnvironment.syncAgent.permissionAtom(environmentId));
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "save the ElevenLabs API key",
  });
  const syncAgent = useAtomCommand(voiceEnvironment.syncAgent, { reportFailure: false });
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [setup, setSetup] = useState<SetupState>({ status: "idle" });

  const saveKey = async (elevenLabsApiKey: string) => {
    setSaving(true);
    const result = await updateSettings({
      environmentId,
      input: { patch: { voiceAgent: { elevenLabsApiKey } } },
    });
    setSaving(false);
    if (result._tag !== "Success") return;
    setDraft("");
    setSetup({ status: "idle" });
  };

  const setUpAgent = async () => {
    setSetup({ status: "running" });
    const result = await syncAgent({ environmentId, input: {} });
    if (result._tag === "Success") {
      setSetup({
        status: "done",
        message: gt`${{ name: result.value.agentName }} is ready to call.`,
      });
      return;
    }
    const error = isAtomCommandInterrupted(result) ? null : squashAtomCommandFailure(result);
    setSetup({
      status: "failed",
      message:
        error instanceof Error && error.message.trim() !== ""
          ? error.message
          : gt`Setting up the voice agent failed.`,
    });
  };

  return (
    <>
      <SettingsRow
        {...searchableSetting("voice-elevenlabs-key")}
        serverScoped
        settingKeys={["voiceAgent"]}
        description={
          <>
            <T>
              Kept on <Var>{environment.label}</Var>. Calls go through a connected environment that
              has a key and lets this device call, the primary one first. Give the key access to
              ElevenLabs Agents.{" "}
            </T>
            <InlineButton
              tone="muted"
              render={
                <a href={ELEVENLABS_API_KEYS_URL} target="_blank" rel="noreferrer noopener" />
              }
            >
              <T>Create a key</T>
              <ExternalLinkIcon aria-hidden className="size-3" />
            </InlineButton>
          </>
        }
        status={hasKey ? gt`Set.` : gt`Not set.`}
        control={
          <form
            className="flex w-full items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (draft.trim() !== "") void saveKey(draft.trim());
            }}
          >
            <SecretInput
              size="sm"
              className="w-full sm:w-56"
              configured={hasKey}
              value={draft}
              disabled={saving}
              onChange={(event) => setDraft(event.target.value)}
              aria-label={gt`ElevenLabs API key`}
            />
            <Button type="submit" size="xs" disabled={saving || draft.trim() === ""}>
              {hasKey ? gt`Replace` : gt`Save`}
            </Button>
            {hasKey ? (
              <Button
                size="xs"
                variant="outline"
                disabled={saving}
                onClick={() => void saveKey("")}
              >
                <T>Remove</T>
              </Button>
            ) : null}
          </form>
        }
      />
      <SettingsRow
        {...searchableSetting("voice-agent-setup")}
        description={gt`The first call creates T3Bud in your ElevenLabs account and keeps it up to date. Set it up now to check the key.`}
        status={
          setup.status === "done" ? (
            setup.message
          ) : setup.status === "failed" ? (
            <span role="alert" className="text-destructive-foreground">
              {setup.message}
            </span>
          ) : null
        }
        control={
          <Button
            size="xs"
            variant="outline"
            disabled={!hasKey || !canSetUp || setup.status === "running"}
            onClick={() => void setUpAgent()}
          >
            {setup.status === "running" ? gt`Setting up…` : gt`Set up voice agent`}
          </Button>
        }
      />
    </>
  );
}
