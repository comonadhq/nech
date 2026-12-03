import {
  sendMessage,
  type ParticipantInvocation,
  type UnitOfWork,
} from "@nech/application";
import {
  InvalidInput,
  OutputEncodingFailure,
  parseSendMessageCommand,
  SendMessageInputSchema,
  SendMessageResponseSchema,
  toSendMessageWireRecord,
  type PostedMessage,
  type PostMessageFailure,
  type SendMessage,
  type SendMessageInput,
  type SendMessageResponse,
} from "@nech/domain";
import { Effect, Schema } from "effect";
import { redactSecrets } from "./redaction";

export type JsonSchemaObject = Readonly<Record<string, unknown>>;

export interface StandardSchemaIssue {
  readonly message: string;
  readonly path?:
    readonly (PropertyKey | { readonly key: PropertyKey })[] | undefined;
}

export type StandardSchemaResult<T> =
  | { readonly value: T; readonly issues?: undefined }
  | { readonly issues: readonly StandardSchemaIssue[] };

export interface StandardSchemaV1<Input, Output> {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (
      value: unknown,
    ) => StandardSchemaResult<Output> | Promise<StandardSchemaResult<Output>>;
    readonly types?:
      | {
          readonly input: Input;
          readonly output: Output;
        }
      | undefined;
  };
}

export interface ContractBridge<Input, Output> {
  readonly name: string;
  readonly inputStandardSchema: StandardSchemaV1<Input, Input>;
  readonly outputStandardSchema: StandardSchemaV1<Output, Output>;
  readonly inputJsonSchema: JsonSchemaObject;
  readonly outputJsonSchema: JsonSchemaObject;
  readonly decodeInput: (raw: unknown) => Effect.Effect<Input, InvalidInput>;
  readonly encodeOutput: (
    value: Output,
  ) => Effect.Effect<Output, OutputEncodingFailure>;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractPathSegment(
  segment: PropertyKey | { readonly key: PropertyKey },
): string {
  if (typeof segment === "object" && segment !== null && "key" in segment) {
    return String(segment.key);
  }
  return String(segment);
}

function sanitizeIssue(issue: StandardSchemaIssue): StandardSchemaIssue {
  if (issue.message === "Expected no excess property") {
    return { message: "Unexpected excess property" };
  }
  const safePath =
    issue.path === undefined
      ? undefined
      : issue.path.map((segment) => extractPathSegment(segment));
  const safeMessage = redactSecrets(issue.message);
  return safePath === undefined
    ? { message: safeMessage }
    : { path: safePath, message: safeMessage };
}

function formatSanitizedIssues(
  issues: readonly StandardSchemaIssue[],
): readonly string[] {
  return issues.map((raw) => {
    const clean = sanitizeIssue(raw);
    if (clean.path === undefined || clean.path.length === 0) {
      return clean.message;
    }
    return `${clean.path.map(extractPathSegment).join(".")}: ${clean.message}`;
  });
}

function wrapSanitizedStandardSchema<T>(
  inner: StandardSchemaV1<T, T>,
): StandardSchemaV1<T, T> {
  return {
    "~standard": {
      version: 1,
      vendor: inner["~standard"].vendor,
      validate: async (value: unknown): Promise<StandardSchemaResult<T>> => {
        const result = await inner["~standard"].validate(value);
        if (result.issues === undefined) {
          return result;
        }
        return {
          issues: result.issues.map(sanitizeIssue),
        };
      },
    },
  };
}

function toPublishedJsonSchema(
  schema: Schema.Top,
  title: string,
): JsonSchemaObject {
  const doc = Schema.toJsonSchemaDocument(schema, {
    onExcessProperty: "error",
  });
  const base: Record<string, unknown> = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title,
    ...doc.schema,
  };
  if (Object.keys(doc.definitions).length > 0) {
    base.$defs = doc.definitions;
  }
  return Object.freeze(base);
}

export function createContractBridge<Input, Output>(
  name: string,
  inputSchema: Schema.Codec<Input, Input, never, never>,
  outputSchema: Schema.Codec<Output, Output, never, never>,
  titles: { readonly input: string; readonly output: string },
): ContractBridge<Input, Output> {
  const rawInputStd = Schema.toStandardSchemaV1(inputSchema, {
    parseOptions: { onExcessProperty: "error" },
  });
  const rawOutputStd = Schema.toStandardSchemaV1(outputSchema, {
    parseOptions: { onExcessProperty: "error" },
  });
  const inputStandardSchema = wrapSanitizedStandardSchema<Input>(rawInputStd);
  const outputStandardSchema =
    wrapSanitizedStandardSchema<Output>(rawOutputStd);
  const inputJsonCodec = Schema.toCodecJson(inputSchema);
  const outputJsonCodec = Schema.toCodecJson(outputSchema);
  const decodeJsonInput = Schema.decodeUnknownEffect(inputJsonCodec);
  const encodeJsonOutput = Schema.encodeUnknownEffect(outputJsonCodec);
  const inputJsonSchema = toPublishedJsonSchema(inputSchema, titles.input);
  const outputJsonSchema = toPublishedJsonSchema(outputSchema, titles.output);

  return {
    name,
    inputStandardSchema,
    outputStandardSchema,
    inputJsonSchema,
    outputJsonSchema,
    decodeInput: (raw: unknown) =>
      Effect.promise(async () =>
        inputStandardSchema["~standard"].validate(raw),
      ).pipe(
        Effect.flatMap((checked) => {
          if (checked.issues !== undefined) {
            const issues = formatSanitizedIssues(checked.issues);
            return Effect.fail(
              new InvalidInput({
                reason: issues[0] ?? "invalid request payload",
                issues,
              }),
            );
          }
          return decodeJsonInput(checked.value, {
            onExcessProperty: "error",
          }).pipe(
            Effect.mapError(
              () =>
                new InvalidInput({
                  reason: "invalid JSON contract payload",
                  issues: ["invalid JSON contract payload"],
                }),
            ),
          );
        }),
      ),
    encodeOutput: (value: Output) =>
      encodeJsonOutput(value, { onExcessProperty: "error" }).pipe(
        Effect.flatMap((encoded) =>
          Effect.promise(async () =>
            outputStandardSchema["~standard"].validate(encoded),
          ).pipe(
            Effect.flatMap((checked) =>
              checked.issues === undefined
                ? Effect.succeed(checked.value)
                : Effect.fail(
                    new OutputEncodingFailure({
                      reason:
                        formatSanitizedIssues(checked.issues)[0] ??
                        "invalid encoded response",
                    }),
                  ),
            ),
          ),
        ),
        Effect.mapError((error) =>
          error instanceof OutputEncodingFailure
            ? error
            : new OutputEncodingFailure({
                reason: "failed to encode contract output",
              }),
        ),
      ),
  };
}

export const sendMessageContract: ContractBridge<
  SendMessageInput,
  SendMessageResponse
> = createContractBridge(
  "messages.send",
  SendMessageInputSchema,
  SendMessageResponseSchema,
  {
    input: "SendMessageInput",
    output: "SendMessageResponse",
  },
);

export function decodeSend(
  raw: unknown,
): Effect.Effect<SendMessage, InvalidInput> {
  return sendMessageContract.decodeInput(raw).pipe(
    Effect.flatMap((input) =>
      parseSendMessageCommand(input).pipe(
        Effect.mapError(
          () =>
            new InvalidInput({
              reason: "invalid send message command",
              issues: ["invalid send message command"],
            }),
        ),
      ),
    ),
  );
}

export function encodePosted(
  posted: PostedMessage,
): Effect.Effect<SendMessageResponse, OutputEncodingFailure> {
  if (
    Number.isNaN(posted.postedAt.getTime()) ||
    !Number.isSafeInteger(posted.inboxCount) ||
    posted.inboxCount < 0
  ) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "posted message contains unencodable metadata",
      }),
    );
  }
  return sendMessageContract.encodeOutput(toSendMessageWireRecord(posted));
}

export function postMessage(
  raw: unknown,
): Effect.Effect<
  SendMessageResponse,
  PostMessageFailure,
  ParticipantInvocation | UnitOfWork
> {
  return decodeSend(raw).pipe(
    Effect.flatMap(sendMessage),
    Effect.flatMap(encodePosted),
  );
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(",")}]`;
  }
  if (isRecord(value)) {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function renderContractsGeneratedSource(): string {
  const inputSchemaJson = JSON.stringify(
    JSON.parse(stableJson(sendMessageContract.inputJsonSchema)),
    null,
    2,
  );
  const outputSchemaJson = JSON.stringify(
    JSON.parse(stableJson(sendMessageContract.outputJsonSchema)),
    null,
    2,
  );

  return [
    "export interface TextBlockDto {",
    '  readonly type: "text";',
    "  readonly text: string;",
    "}",
    "",
    "export interface SendMessageInputDto {",
    "  readonly conversationId: string;",
    "  readonly idempotencyKey: string;",
    "  readonly blocks: readonly TextBlockDto[];",
    "}",
    "",
    "export interface SendMessageResponseDto {",
    "  readonly id: string;",
    "  readonly conversationId: string;",
    "  readonly sequence: string;",
    "  readonly postedAt: string;",
    "  readonly inboxCount: number;",
    "  readonly replayed: boolean;",
    "}",
    "",
    "export type ApiErrorCode =",
    '  | "INVALID_INPUT"',
    '  | "UNAUTHENTICATED"',
    '  | "FORBIDDEN"',
    '  | "CONVERSATION_UNAVAILABLE"',
    '  | "IDEMPOTENCY_CONFLICT"',
    '  | "STORAGE_UNAVAILABLE"',
    '  | "INTERNAL_ERROR";',
    "",
    "export interface ApiErrorDto {",
    "  readonly code: ApiErrorCode;",
    "  readonly message: string;",
    "}",
    "",
    'export type DoorName = "trpc" | "rest" | "mcp";',
    "",
    `export const SEND_MESSAGE_INPUT_JSON_SCHEMA = ${inputSchemaJson} as const;`,
    "",
    `export const SEND_MESSAGE_RESPONSE_JSON_SCHEMA = ${outputSchemaJson} as const;`,
    "",
  ].join("\n");
}
