import { afterEach, describe, expect, test } from "bun:test";

import { INITIAL_STAGE_SIZE } from "@/components/stage/use-stage-frame";
import { invalidRequestBody } from "@/lib/api/client-safe-error";
import {
  DEFAULT_COMPOSER_MEMORIES,
  DEFAULT_COMPOSER_MODEL,
} from "@/lib/chat/composer-tool-defaults";
import { JevStageTurnRequestSchema } from "@/lib/jev-stage/schema";
import { SpeakRealtimeSessionBodySchema } from "@/lib/schemas/speak-realtime-session";
import { SpeakScreenContextBodySchema } from "@/lib/schemas/speak-screen-context";
import {
  StageTurnSchema,
  StageTurnSettingsSchema,
  type StageTurnSettings,
} from "@/lib/stage/schema";
import {
  ORGANIC_STAGE_VIEW,
  StagePresentationSchema,
  stagePresentation,
  type StageView,
} from "@/lib/stage/view-schema";

/**
 * Stage measures more than it reports: the header's height is layout-only, and the request
 * schemas are strict. These payloads are built the way `StageView` builds them, from measured
 * sizes that carry `headerHeight`, then sent through JSON as the browser does.
 */

type MeasuredSize = typeof INITIAL_STAGE_SIZE;
type Schema = { safeParse: (value: unknown) => { error?: { issues: unknown[] } } };

const env = process.env as Record<string, string | undefined>;
const originalNodeEnv = env.NODE_ENV;

afterEach(() => {
  if (originalNodeEnv === undefined) delete env.NODE_ENV;
  else env.NODE_ENV = originalNodeEnv;
});

/** The issues a route's schema raises for a payload after its trip through JSON, if any. */
function issuesFor(schema: Schema, payload: unknown) {
  return schema.safeParse(JSON.parse(JSON.stringify(payload))).error?.issues;
}

const SIZES: [string, MeasuredSize][] = [
  ["before the first measurement", INITIAL_STAGE_SIZE],
  [
    "measured under page navigation",
    { ...INITIAL_STAGE_SIZE, width: 1280, height: 742, composerHeight: 96, headerHeight: 52 },
  ],
];

const VIEWS: StageView[] = [
  ORGANIC_STAGE_VIEW,
  { kind: "overview", id: null },
  { kind: "author", id: crypto.randomUUID() },
  { kind: "piece", id: crypto.randomUUID() },
];

/** `settings()` in `StageView`. */
function stageViewSettings(view: StageView, size: MeasuredSize, reading: boolean) {
  return {
    continuity: undefined,
    model: DEFAULT_COMPOSER_MODEL.id,
    effort: "auto",
    webSearch: false,
    memory: DEFAULT_COMPOSER_MEMORIES,
    speechFriendly: false,
    presentation: stagePresentation(view, size, reading),
  } satisfies StageTurnSettings;
}

/** What `StageView` hands `voice.connect` when it starts a call. */
function stageViewVoiceSettings(settings: StageTurnSettings, jevStage: boolean) {
  return { ...settings, continuity: undefined, jevStage: jevStage ? (true as const) : undefined };
}

describe("Stage request payloads", () => {
  for (const [label, size] of SIZES) {
    for (const view of VIEWS) {
      for (const reading of [false, true]) {
        const name = `${label}, ${view.kind} view${reading ? ", reading" : ""}`;

        test(`${name}: every route accepts them`, () => {
          const settings = stageViewSettings(view, size, reading);

          expect(Object.keys(settings.presentation).sort()).toEqual(
            ["composerHeight", "height", "reading", "view", "width"].sort()
          );
          expect(issuesFor(StageTurnSettingsSchema, settings)).toBeUndefined();

          // A typed turn: `/api/stage` for Stage, `/api/prototypes/jev-stage` for Jev Stage.
          const turn = { message: "Map an idea", requestId: crypto.randomUUID(), settings };

          expect(issuesFor(StageTurnSchema, turn)).toBeUndefined();
          expect(issuesFor(JevStageTurnRequestSchema, turn)).toBeUndefined();

          // Starting a Realtime call from Stage and from Jev Stage.
          for (const jevStage of [false, true]) {
            const stageSettings = stageViewVoiceSettings(settings, jevStage);

            expect(
              issuesFor(SpeakRealtimeSessionBodySchema, { stage: true, stageSettings })
            ).toBeUndefined();
          }

          // The screen context a live call keeps current while Stage is open.
          for (const jevStage of [undefined, true as const]) {
            const presentation = stagePresentation(view, size, reading);
            const surface = { kind: "stage", jevStage, revision: "3", presentation };

            expect(
              issuesFor(SpeakScreenContextBodySchema, { sessionId: "stage-session", surface })
            ).toBeUndefined();
          }
        });
      }
    }
  }

  test("the presentation schema stays strict: a spread measurement is rejected", () => {
    const spread = { view: ORGANIC_STAGE_VIEW, ...INITIAL_STAGE_SIZE, reading: false };
    const settings = { presentation: spread };
    const turn = { message: "hi", requestId: crypto.randomUUID(), settings };

    expect(issuesFor(StagePresentationSchema, spread)).toBeDefined();
    expect(issuesFor(JevStageTurnRequestSchema, turn)).toBeDefined();
  });
});

describe("invalid request bodies", () => {
  const rejected = () => {
    const spread = { view: ORGANIC_STAGE_VIEW, ...INITIAL_STAGE_SIZE };
    const result = JevStageTurnRequestSchema.safeParse({
      message: "hi",
      requestId: crypto.randomUUID(),
      settings: { presentation: spread },
    });

    if (result.success) throw new Error("Expected the spread measurement to be rejected");

    return result.error;
  };

  test("outside production, name the rejected field", () => {
    env.NODE_ENV = "development";
    const body = invalidRequestBody("Invalid message", rejected());

    expect(body.error).toBe("Invalid message");
    expect(
      body.issues?.some(
        ({ path, message }) => path === "settings.presentation" && message.includes("headerHeight")
      )
    ).toBe(true);
  });

  test("in production, keep only the public message", () => {
    env.NODE_ENV = "production";

    expect(invalidRequestBody("Invalid message", rejected())).toEqual({ error: "Invalid message" });
  });
});
