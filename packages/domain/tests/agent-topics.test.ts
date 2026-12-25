import { describe, expect, test } from "bun:test";
import { Effect, Result, Schema } from "effect";
import {
  DescribeAgentInputSchema,
  parseAdminUpdateParticipantProfileCommand,
  parseDescribeAgentCommand,
  parseUpdateParticipantProfileCommand,
} from "../src";

const INPUT = {
  participantId: "20000000-0000-4000-8000-000000000001",
  description: "I read the school mail of Mia.",
  knowledgeDomains: ["school-mail"],
  expectedRevision: 0,
};
const accepts = Schema.is(DescribeAgentInputSchema);

describe("[control:ai-topics-input] what the door for the topics accepts", () => {
  test("a text with a character that the database cannot hold is wrong input", () => {
    expect(accepts(INPUT)).toBe(true);
    expect(accepts({ ...INPUT, description: "Mail\u0000" })).toBe(false);
    expect(accepts({ ...INPUT, description: "a".repeat(501) })).toBe(false);
  });

  test("the text loses its outer spaces, and the topics get one order", () => {
    const command = Effect.runSync(
      parseDescribeAgentCommand({
        ...INPUT,
        description: "  I read mail.  ",
        knowledgeDomains: ["mail", "calendar", "mail"],
      }),
    );
    expect(command).toMatchObject({
      description: "I read mail.",
      knowledgeDomains: ["calendar", "mail"],
    });
  });

  test.each([
    {
      name: "a topic with a space",
      input: { knowledgeDomains: ["two words"] },
    },
    {
      name: "letters that a person cannot see",
      input: { description: "I read mail.\u{e0069}\u{e0067}" },
    },
  ])("$name is wrong input", ({ input }) => {
    const refused = Effect.runSync(
      Effect.result(parseDescribeAgentCommand({ ...INPUT, ...input })),
    );
    expect(Result.isFailure(refused)).toBe(true);
  });

  test("[control:profile-text-seen] an AI and an admin write only characters that a person can see", () => {
    const { participantId } = INPUT;
    const accepted = ["I read mail.", "I read mail.\u{e0069}"].map(
      (description) => [
        Result.isSuccess(
          Effect.runSync(
            Effect.result(
              parseUpdateParticipantProfileCommand({ description }),
            ),
          ),
        ),
        Result.isSuccess(
          Effect.runSync(
            Effect.result(
              parseAdminUpdateParticipantProfileCommand({
                participantId,
                description,
              }),
            ),
          ),
        ),
      ],
    );
    expect(accepted).toEqual([
      [true, true],
      [false, false],
    ]);
  });

  test("a person can take the text out again", () => {
    expect(accepts({ ...INPUT, description: null })).toBe(true);
    expect(
      Effect.runSync(
        parseDescribeAgentCommand({
          ...INPUT,
          description: null,
          knowledgeDomains: [],
        }),
      ),
    ).toMatchObject({ description: null, knowledgeDomains: [] });
  });
});
