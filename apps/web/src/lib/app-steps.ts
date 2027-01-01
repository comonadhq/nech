import {
  AGENT_PRESET_SLUGS,
  describeCheckedOn,
  listAiApps,
  NECH_MCP_URL,
  type AiApp,
  type AiAppByItself,
  type AiAppSources,
  type AiAppSlug,
  type AiAppStep,
  type ConnectableAiApp,
} from "@nech/contracts";
import type { AgentGuideStep } from "./agent-guides";

export const AI_APPS = listAiApps(NECH_MCP_URL);
const NECH_APP_URL = "https://app.nech.ai";

function stepCode(step: AiAppStep): AgentGuideStep["codeSample"] {
  switch (step.kind) {
    case "text":
      return undefined;
    case "address":
      return { label: "Address", language: "text", code: NECH_MCP_URL };
    case "say":
      return { label: "Sentence", language: "text", code: step.sentence };
    default: {
      const unreachable: never = step;
      return unreachable;
    }
  }
}

function toGuideStep(step: AiAppStep): AgentGuideStep {
  const [first = "", ...rest] = step.text.split(/(?<=[.?]) /);
  return {
    title: first.replace(/[.:]$/, ""),
    body: rest.join(" "),
    codeSample: stepCode(step),
  };
}

function byItselfSteps(
  name: string,
  { plan, steps, ...sources }: AiAppByItself,
): readonly AgentGuideStep[] {
  const count = steps.findIndex(({ kind }) => kind === "say") + 1;
  const untilSentence = steps.slice(0, count);
  return [
    {
      title: `Let ${name} look into Nech by itself`,
      body: [
        plan,
        sourceText(sources),
        ...untilSentence.map(({ text }) => text),
      ].join(" "),
      codeSample: untilSentence.map(stepCode).at(-1),
    },
    ...steps.slice(count).map(toGuideStep),
  ];
}

function openLink({ open }: ConnectableAiApp): string {
  return `[${open.label}](${open.url}).`;
}

export function sourceText(sources: AiAppSources): string {
  const pages = sources.pages.map(({ name, url }) => `[${name}](${url})`);
  return `Read on ${describeCheckedOn(sources)}: ${pages.join(", ")}.`;
}

export function describeApp(app: AiApp): string {
  if (!app.connects) {
    const address = app.needsAddress ? ` \`${NECH_MCP_URL}\`` : "";
    return `${app.reason} ${app.otherWay}${address}`;
  }
  const guide = AGENT_PRESET_SLUGS.find((slug) => slug === app.slug);
  if (guide === undefined) throw new Error(`${app.slug} has no guide`);
  return `${app.device} ${app.plan} [See the steps for ${app.name}](/docs/agents/${guide}).`;
}

export function isEverydayApp(slug: string): boolean {
  return AI_APPS.some((app) => app.connects && app.slug === slug);
}

export function connectableApp(slug: AiAppSlug): ConnectableAiApp {
  const app = AI_APPS.find((item) => item.slug === slug);
  if (app === undefined || !app.connects) {
    throw new Error(`${slug} has no steps`);
  }
  return app;
}

export function buildAppSteps(slug: AiAppSlug): readonly AgentGuideStep[] {
  const app = connectableApp(slug);
  return [
    {
      title: "Open Nech and press “Add your AI”",
      body: `Select ${app.name} and keep this window open. Nech then asks your AI one question, and you read the answer there. [Open Nech](${NECH_APP_URL}).`,
    },
    {
      title: app.open.label,
      body: `${app.device} ${app.plan} ${openLink(app)} ${sourceText(app)}`,
    },
    ...app.steps.map(toGuideStep),
    ...byItselfSteps(app.name, app.byItself),
  ];
}
