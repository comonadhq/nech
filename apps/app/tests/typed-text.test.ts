import { describe, expect, test } from "bun:test";
import {
  createDecisionStore,
  hasTextToKeep,
} from "../src/components/home/decision-store";
import {
  EMPTY_MEMORY_HEAD,
  takeTypedTags,
} from "../src/components/memory/memory-model";
import { EMPTY_ASK } from "../src/components/people/profile-draft";
import {
  buildQuestionMessage,
  findQuestionFormProblem,
  type QuestionDraft,
} from "../src/lib/new-question";
import { startNewWork } from "../src/lib/new-work-state";
import { addTypedTags, EMPTY_TAG_LIST } from "../src/lib/tag-list";

const REFUSED =
  "Nech cannot save c++. Use only the letters a to z, digits and hyphens, and 64 characters at most.";

const QUESTION: QuestionDraft = {
  conversationId: "chat",
  participantId: "bob",
  question: "Which bank?",
  purpose: "The invoice",
  domains: EMPTY_TAG_LIST,
  sourcesRequested: true,
  followUpAllowed: false,
  mayKeepAnswer: false,
};

describe("[control:typed-tag-counts] a typed topic with no Enter", () => {
  test("the limit is the reason only when a good topic has no place", () => {
    const seven = Array.from({ length: 7 }, (_, place) => `topic-${place}`);
    expect(addTypedTags({ tags: seven, typed: "taxes, c++" }, 8)).toEqual({
      tags: [...seven, "taxes"],
      rest: "c++",
      problem: REFUSED,
    });
    expect(addTypedTags({ tags: seven, typed: "taxes, rent" }, 8)).toEqual({
      tags: [...seven, "taxes"],
      rest: "rent",
      problem: "Nech keeps 8 here at most. Remove one before you add rent.",
    });
  });

  test("[control:typed-tag-no-change] a word that adds nothing gives back the same tags", () => {
    const tags = ["rent", "offers"];
    for (const typed of ["", "c++", " Offers, rent "])
      expect(addTypedTags({ tags, typed }, 8).tags).toBe(tags);
    expect(addTypedTags({ tags, typed: "law" }, 2).tags).toBe(tags);
    expect(addTypedTags({ tags, typed: "law" }, 8).tags).toEqual([
      ...tags,
      "law",
    ]);
  });

  test("it is saved with a memory, and one that is not possible stops the save", () => {
    const draft = { ...EMPTY_MEMORY_HEAD, title: "Rent", tags: ["flat"] };
    const { typed: _, ...head } = draft;
    expect(
      takeTypedTags({
        ...draft,
        typed: { tags: "Late payment", knowledgeDomains: "law" },
      }),
    ).toEqual({
      head: {
        ...head,
        tags: ["flat", "late-payment"],
        knowledgeDomains: ["law"],
      },
      problem: null,
    });
    expect(
      takeTypedTags({
        ...draft,
        typed: { tags: "", knowledgeDomains: "c++" },
      }).problem,
    ).toBe("Change the word in Knowledge domains first.");
  });

  test("[control:question-keeps-fact] a question says if its answer may stay as a fact", () => {
    const sent = (mayKeepAnswer: boolean) =>
      buildQuestionMessage({ ...QUESTION, mayKeepAnswer }, false).payload;
    expect(sent(true)).toMatchObject({ persistencePreference: "thread" });
    expect(sent(false)).toMatchObject({ persistencePreference: "none" });
  });

  test("it goes out with a question, to a person directly or into a chat", () => {
    const draft = {
      ...QUESTION,
      domains: { tags: ["banks"], typed: "car insurance" },
    };
    const facts = {
      recipientParticipantId: "bob",
      question: "Which bank?",
      purpose: "The invoice",
      domains: ["banks", "car-insurance"],
      sourcesRequested: true,
      followUpAllowed: false,
      persistencePreference: "none",
    };
    expect(buildQuestionMessage(draft, true)).toEqual({
      directMessageWith: "bob",
      payload: facts,
    });
    expect(buildQuestionMessage(draft, false)).toEqual({
      directMessageWith: null,
      payload: { ...facts, conversationId: "chat" },
    });
    expect(findQuestionFormProblem(draft, false)).toBeNull();
    expect(
      findQuestionFormProblem({ ...draft, conversationId: "" }, false),
    ).toBe("Select a conversation first.");
    expect(
      findQuestionFormProblem(
        { ...draft, domains: { tags: [], typed: "c++" } },
        true,
      ),
    ).toBe("Change the word in Domains first. Then send your question.");
  });
});

describe("[control:text-before-reload] the browser asks before a text is lost", () => {
  test.each([
    ["nothing is typed", "", QUESTION.domains, false],
    ["only spaces are typed", "  ", QUESTION.domains, false],
    ["a question is typed", "Which bank?", QUESTION.domains, true],
    ["only a topic is typed", "", { tags: [], typed: "ban" }, true],
  ] as const)("%s", (_case, question, domains, isKept) => {
    const store = createDecisionStore();
    store.newQuestions.write(
      "question anybody",
      startNewWork({ ...QUESTION, question, purpose: "", domains }),
    );
    expect(hasTextToKeep(store)).toBe(isKept);
  });

  test("a question in the pane of a person counts until it is sent", () => {
    const store = createDecisionStore();
    store.profiles.write("ask bob", { ...EMPTY_ASK, text: "Which van?" });
    expect(hasTextToKeep(store)).toBe(true);
    store.profiles.write("ask bob", EMPTY_ASK);
    expect(hasTextToKeep(store)).toBe(false);
  });
});
