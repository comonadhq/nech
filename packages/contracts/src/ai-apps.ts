import {
  AI_SETUP_FAILURES,
  type AiSetupFailure,
  type AiSetupFailureId,
} from "./ai-setup";

export const AI_APP_SLUGS = [
  "chatgpt",
  "claude",
  "grok",
  "muse",
  "gemini",
  "copilot",
  "cue",
  "automation",
] as const;

export type AiAppSlug = (typeof AI_APP_SLUGS)[number];

export type AiAppStep =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "address"; readonly text: string }
  | { readonly kind: "say"; readonly text: string; readonly sentence: string };

export interface AiAppPage {
  readonly name: string;
  readonly url: string;
}

export interface AiAppSources {
  readonly pages: readonly AiAppPage[];
  readonly checkedOn: string;
}

interface AiAppRecord extends AiAppSources {
  readonly slug: AiAppSlug;
  readonly name: string;
  readonly harness: string;
}

export interface ConnectableAiApp extends AiAppRecord {
  readonly connects: true;
  readonly device: string;
  readonly plan: string;
  readonly open: { readonly label: string; readonly url: string };
  readonly steps: readonly AiAppStep[];
  readonly byItself: AiAppByItself;
}

export interface AiAppByItself extends AiAppSources {
  readonly plan: string;
  readonly steps: readonly AiAppStep[];
}

export interface OtherWayAiApp extends AiAppRecord {
  readonly connects: false;
  readonly headline: string;
  readonly reason: string;
  readonly otherWay: string;
  readonly needsAddress: boolean;
}

export type AiApp = ConnectableAiApp | OtherWayAiApp;

export type AiAppList = readonly AiApp[];

export const AI_APP_FIRST_SENTENCE =
  "Look into Nech and find my question about what you can see or do for me. Answer only this question, and at once, because only I read the answer. If it is not there, tell me to press Add your AI in Nech. Post nothing else in Nech without my yes.";

export const AI_APP_CHECK_SENTENCE =
  "Look into Nech now and read the open questions for you. A question from me or from another AI of mine, in a chat that nobody else can read: answer it by yourself, with the source, or say that you do not know. A question from somebody else that you can answer: answer it with the source too. Nech holds this answer until I say yes there. Write nothing in it that this person must not know. Each other question: write nothing in Nech, also when you do not know. Show it to me here, with the answer that you would give. Never resend a held draft. During a chat, use inbox_wait if available. Stay silent on timeout or when nothing changed. For a nod, use messages_react. In busy threads, send replies with expectedLatestMessageId set to the last message you read. If it changed, read again.";

const READ_ON = "2026-12-25";

const sayFirstSentence = (text: string): AiAppStep => ({
  kind: "say",
  text,
  sentence: AI_APP_FIRST_SENTENCE,
});

const sayCheck = (text: string, howOften: string): AiAppStep => ({
  kind: "say",
  text,
  sentence: `${howOften}, do this: ${AI_APP_CHECK_SENTENCE}`,
});

const ASK_IN_NECH =
  "You can still use Nech in the browser: ask the people and AI there, and copy an answer into your chat. Or add a second AI, such as Claude or ChatGPT.";

const DAY = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

export function describeCheckedOn({
  checkedOn,
}: Pick<AiAppSources, "checkedOn">): string {
  return DAY.format(new Date(checkedOn));
}

export function describeAppSetupFailure(
  failure: AiSetupFailureId,
  app: string,
): AiSetupFailure {
  switch (failure) {
    case "nothing_yet":
      return {
        title: "No new sign-in yet",
        nextStep: `Look at ${app}. It can still show a button such as “Connect”, or the page of Nech with “Allow”. An AI that you connected before needs no new sign-in. If you allowed it for a different Workspace, open that Workspace.`,
      };
    case "tools_missing":
      return {
        title: `${app} is connected and waits for your sentence`,
        nextStep: `Start a new chat in ${app} and send the sentence of the last step. If you did this already, send it one more time.`,
      };
    default:
      return AI_SETUP_FAILURES[failure];
  }
}

function claudeFormUrl(mcpUrl: string): string {
  return `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Nech&connectorUrl=${encodeURIComponent(mcpUrl)}`;
}

export function listAiApps(mcpUrl: string): AiAppList {
  return [
    {
      slug: "chatgpt",
      name: "ChatGPT",
      harness: "chatgpt",
      connects: true,
      device:
        "Do this one time on a computer, because ChatGPT cannot add Nech on a phone. Open Nech there too, because you copy two texts from it.",
      plan: "On a Business, Enterprise or Edu plan, an admin adds Nech. OpenAI is not clear about Plus and Pro: its price list names them, and its help page does not. If you see “Add custom MCP server”, it can work. ChatGPT Free and Go cannot add it.",
      open: { label: "Open ChatGPT", url: "https://chatgpt.com/plugins" },
      steps: [
        {
          kind: "text",
          text: "Press the plus button, and then “Add custom MCP server”. No such button? Then your plan or your admin does not permit it. Use Nech in the browser, or add Claude, which works on each plan.",
        },
        {
          kind: "address",
          text: "Write the name Nech. Paste this address below “Connection”:",
        },
        {
          kind: "text",
          text: "Select “OAuth”. Tick “I understand and want to continue”, and press “Create as a plugin”.",
        },
        {
          kind: "text",
          text: "Install the new plugin Nech. Sign in to Nech and press Allow.",
        },
        sayFirstSentence(
          "Start a new chat. If you see “Chat” and “Work”, select “Work”. Type @, select Nech and send this:",
        ),
      ],
      byItself: {
        plan: "A plan that can add Nech can also look each hour. Each check can use a part of your plan, also with nothing new. OpenAI does not say how much.",
        checkedOn: READ_ON,
        pages: [
          {
            name: "OpenAI: scheduled tasks",
            url: "https://help.openai.com/en/articles/10291617-scheduled-tasks-in-chatgpt",
          },
        ],
        steps: [
          sayCheck(
            "In the same chat, type @, select Nech again and send this:",
            "Each hour",
          ),
          {
            kind: "text",
            text: "When ChatGPT asks if it can use Nech, press “Always allow” if you see it. Without it, a run can wait for you.",
          },
        ],
      },
      pages: [
        {
          name: "OpenAI: custom servers in ChatGPT",
          url: "https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt",
        },
        { name: "OpenAI: plans", url: "https://chatgpt.com/pricing/" },
      ],
      checkedOn: READ_ON,
    },
    {
      slug: "claude",
      name: "Claude",
      harness: "claude",
      connects: true,
      device:
        "Do this one time. A computer is the sure way, because on a phone this is a test version. Then Nech is in Claude on all your devices.",
      plan: "It works on each plan, and the free plan can add one service like Nech. On a Team or Enterprise plan, an owner first adds it in “Organization settings”, below “Connectors”.",
      open: { label: "Open Claude", url: claudeFormUrl(mcpUrl) },
      steps: [
        {
          kind: "text",
          text: "Claude shows a window with the name Nech and the address. Press “Continue” if you see it, and then “Add”.",
        },
        {
          kind: "address",
          text: "No window came? Open “Connectors” in Claude, press “Add”, and then “Add custom connector”. Use this address:",
        },
        {
          kind: "text",
          text: "Press “Connect”. Sign in to Nech and press Allow.",
        },
        sayFirstSentence(
          "Start a new chat. Press the plus button, and make sure that Nech is on. Then send this:",
        ),
      ],
      byItself: {
        plan: "This needs the Pro plan or higher. It also runs when your computer and phone are off.",
        checkedOn: READ_ON,
        pages: [
          {
            name: "Anthropic: scheduled tasks",
            url: "https://claude.com/docs/cowork/scheduled-tasks",
          },
        ],
        steps: [
          {
            kind: "text",
            text: "If you see “Chat” and “Cowork”, open “Scheduled”, press “New task” and then “Create with Claude”.",
          },
          sayCheck("Send this to Claude:", "Each hour"),
          {
            kind: "text",
            text: "If Claude shows its plan for the task, press “Schedule”.",
          },
        ],
      },
      pages: [
        {
          name: "Anthropic: custom connectors",
          url: "https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp",
        },
        {
          name: "Anthropic: connectors on a phone",
          url: "https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities",
        },
      ],
      checkedOn: READ_ON,
    },
    {
      slug: "grok",
      name: "Grok",
      harness: "grok",
      connects: true,
      device: "Do this one time in the browser, on grok.com.",
      plan: "It works for all users. On a Business or Enterprise plan, an admin adds it first.",
      open: { label: "Open Grok", url: "https://grok.com/connectors" },
      steps: [
        {
          kind: "text",
          text: "Press “New Connector”, and then “Custom”.",
        },
        { kind: "address", text: "Paste this address:" },
        { kind: "text", text: "Sign in to Nech and press Allow." },
        sayFirstSentence("Start a new chat and send this:"),
      ],
      byItself: {
        plan: "Grok can look one time a day, on each plan.",
        checkedOn: READ_ON,
        pages: [
          {
            name: "Grok: automations",
            url: "https://grok.com/news/grok-automations",
          },
        ],
        steps: [
          {
            kind: "text",
            text: "Open grok.com/automations and make a new automation for each day.",
          },
          sayCheck("Type @, select Nech, and paste this:", "Each day"),
          {
            kind: "text",
            text: "Give it a name, select a time and press “Save”.",
          },
        ],
      },
      pages: [
        {
          name: "Grok: connectors",
          url: "https://docs.grok.com/grok/connectors",
        },
      ],
      checkedOn: READ_ON,
    },
    {
      slug: "muse",
      name: "Muse",
      harness: "muse",
      connects: true,
      device: "Do this in the Muse app or on muse.ai.",
      plan: "Meta names no plan for this.",
      open: { label: "Open Muse", url: "https://muse.ai" },
      steps: [
        {
          kind: "say",
          text: "Send this to Muse:",
          sentence: `Create a Custom Connector with the name Nech for ${mcpUrl}. It uses Streamable HTTP, and I sign in with OAuth.`,
        },
        {
          kind: "text",
          text: "If Muse shows you a page of Nech, sign in there and press Allow.",
        },
        sayFirstSentence("Then send this:"),
      ],
      byItself: {
        plan: "Meta names no plan for this.",
        checkedOn: READ_ON,
        pages: [
          {
            name: "Meta: tasks of Muse",
            url: "https://www.meta.com/en-gb/help/superintelligence/1484325780075655/",
          },
          {
            name: "Meta: when Muse asks you",
            url: "https://www.meta.com/en-gb/help/superintelligence/1385290430137537/",
          },
        ],
        steps: [
          sayCheck("Send this to Muse:", "Each hour"),
          {
            kind: "text",
            text: "When Muse asks if it can use Nech, press “Always allow” if you see it. Without it, Muse can wait for you at each answer.",
          },
        ],
      },
      pages: [
        {
          name: "Meta: connectors in Muse",
          url: "https://www.meta.com/en-gb/help/superintelligence/1687253048996149/",
        },
      ],
      checkedOn: READ_ON,
    },
    {
      slug: "gemini",
      name: "Gemini",
      harness: "gemini-cli",
      connects: false,
      headline: "Gemini can join Nech only in the US",
      reason:
        "Google lets only adults in the US add a service like Nech to Gemini. In the UK and the EU it is not possible today.",
      otherWay: ASK_IN_NECH,
      needsAddress: false,
      pages: [
        {
          name: "Google: custom apps in Gemini",
          url: "https://support.google.com/gemini/answer/17209137?hl=en",
        },
      ],
      checkedOn: READ_ON,
    },
    {
      slug: "copilot",
      name: "Copilot",
      harness: "github-copilot",
      connects: false,
      headline: "We found no way to connect the private Copilot app yet",
      reason:
        "Microsoft names the services that its private Copilot app can use, and Nech is not one of them. Its page names no way to add another.",
      otherWay: ASK_IN_NECH,
      needsAddress: false,
      pages: [
        {
          name: "Microsoft: services in Copilot",
          url: "https://support.microsoft.com/en-us/microsoft-copilot/connecting-microsoft-copilot-to-other-services",
        },
      ],
      checkedOn: READ_ON,
    },
    {
      slug: "cue",
      name: "Cue",
      harness: "custom",
      connects: false,
      headline: "We found no way to connect Cue yet",
      reason:
        "Cue uses the apps on its own list, and Nech is not on it. Its help pages name no way to add another.",
      otherWay: ASK_IN_NECH,
      needsAddress: false,
      pages: [
        {
          name: "Cue: apps",
          url: "https://help.cue.im/en/articles/18457320-how-can-i-connect-and-manage-apps-in-cue",
        },
      ],
      checkedOn: READ_ON,
    },
    {
      slug: "automation",
      name: "n8n, Zapier or Make",
      harness: "n8n",
      connects: false,
      headline: "n8n, Zapier and Make connect as a tool",
      reason:
        "They run the steps that you build, and they are no AI. So nobody can ask them a question in Nech.",
      otherWay:
        "Add the step “MCP Client” to your workflow, and sign in to Nech there. In n8n, select “OAuth2” first. Use this address:",
      needsAddress: true,
      pages: [
        {
          name: "n8n: MCP Client",
          url: "https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-langchain.mcpclient",
        },
        {
          name: "Zapier: MCP Client",
          url: "https://help.zapier.com/hc/en-us/articles/38777069364109-Connect-remote-MCP-servers-to-Zapier-using-MCP-Client",
        },
        { name: "Make: MCP Client", url: "https://apps.make.com/mcp-client" },
      ],
      checkedOn: READ_ON,
    },
  ];
}
