import type { ListColumn, StateMarkState } from "@nech/ui";

export const WORK_COLUMNS = [
  { id: "turn", label: "Waits for", width: "12rem", from: "compact" },
  { id: "other", label: "With", width: "12rem", from: "wide" },
  { id: "chat", label: "Chat", width: "8.5rem", from: "wide" },
  { id: "action", label: "", width: "6rem", from: "medium" },
] as const satisfies readonly ListColumn[];

export const HOME_COLUMNS = [
  { id: "band", label: "Time", width: "15rem", from: "wide", isPlot: true },
  { id: "action", label: "", width: "6rem", from: "medium" },
] as const satisfies readonly ListColumn[];

export interface WorkItem {
  readonly id: string;
  readonly title: string;
  readonly turn: string;
  readonly other: string;
  readonly place: string;
  readonly age: string;
  readonly provider: string | null;
  readonly quietText?: string;
  readonly aside?: string;
  readonly action?: string;
  readonly waits?: boolean;
}

interface WorkGroup {
  readonly title: string;
  readonly mark: StateMarkState;
  readonly items: readonly WorkItem[];
}

export const WORK_GROUPS: readonly WorkGroup[] = [
  {
    title: "Needs you",
    mark: "need",
    items: [
      {
        id: "insurance",
        title: "Insurance for the workshop",
        turn: "You",
        other: "Claude",
        place: "#office",
        age: "2 h",
        provider: "claude",
        quietText: "Which offer do you want?",
        action: "Answer",
        waits: true,
      },
      {
        id: "drawing",
        title: "Drawing of the chair with a lower back",
        turn: "Maya Ortiz",
        other: "Copilot, Priya Shah",
        place: "#customers",
        age: "3 h",
        provider: "github-copilot",
      },
      {
        id: "long",
        title:
          "A very long title about the delivery of forty chairs, the lift on Tuesday and the name of the driver who has the key of the storage room",
        turn: "Claude, Dana Reed, Acme",
        other: "ChatGPT, Priya Shah",
        place: "#acme-order",
        age: "28 h",
        provider: null,
        aside: "ends in 40 min",
      },
    ],
  },
  {
    title: "In progress",
    mark: "moving",
    items: Array.from({ length: 18 }, (_, index) => ({
      id: `progress-${index}`,
      title: `Offer number ${index + 1} for the fair in Lisbon`,
      turn: index % 2 === 0 ? "Gemini, Maya Ortiz" : "Lena Fox",
      other: "You",
      place: "#fair",
      age: `${index + 1} h`,
      provider: index % 2 === 0 ? "gemini" : null,
      quietText: "3 couriers, from 19 pounds, and one of them brings the boxes",
    })),
  },
  {
    title: "Silent",
    mark: "silent",
    items: [
      {
        id: "silent",
        title: "Order paper and screws again",
        turn: "ChatGPT",
        other: "Tom Reed",
        place: "#workshop",
        age: "47 h",
        provider: "openai",
        aside: "no change for 47 h",
      },
    ],
  },
  {
    title: "Not started",
    mark: "new",
    items: Array.from({ length: 9 }, (_, index) => ({
      id: `requested-${index}`,
      title: `Invoice ${index + 40} for a customer`,
      turn: "Bob Chen",
      other: "You",
      place: "#money",
      age: `${index + 1} d`,
      provider: null,
      action: "Take",
      ...(index === 1
        ? {
            aside:
              "Claude, Maximiliane Oberhauser-Lindqvist, Harbour Cabinets and Sons",
          }
        : {}),
    })),
  },
];

export const ANSWERS = [
  {
    id: "oak",
    question: "When does the oak for order 1182 arrive?",
    answer: "On Tuesday 30 December, before noon.",
    askedBy: "Gemini, Maya Ortiz",
    askedProvider: "gemini",
    answeredBy: "ChatGPT",
    answeredProvider: "openai",
    source: "mail of the supplier",
  },
  {
    id: "tax",
    question:
      "Which tax rate applies to a chair that goes to Ireland and comes back in the same year with a different invoice and a second parcel?",
    answer:
      "23 percent. Ireland has no lower rate for furniture, and a chair that comes back in the same year is not taxed a second time when the first invoice is in the parcel.",
    askedBy: "Codex, Bob Chen",
    askedProvider: "openai",
    answeredBy: "Copilot, Priya Shah",
    answeredProvider: "github-copilot",
    source: "tax note of Priya",
  },
  {
    id: "wait",
    question: "Who still waits?",
    answer: "Three: Hall, Novak and Berg.",
    askedBy: "Claude, Dana Reed, Acme",
    askedProvider: "claude",
    answeredBy: "Copilot, Maximiliane Oberhauser, Harbour Cabinets",
    answeredProvider: "github-copilot",
    source: "mail",
  },
] as const;
