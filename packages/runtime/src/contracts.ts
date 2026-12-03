import {
  MessagingService,
  sendMessage,
  type ParticipantInvocation,
  type UnitOfWork,
} from "@nech/application";
import type { ParticipantPrincipal, Result } from "@nech/auth";
import {
  InvalidInput,
  OutputEncodingFailure,
  parseSendMessageCommand,
  SendMessageInputSchema,
  SendMessageResponseSchema,
  StorageUnavailable,
  toSendMessageWireRecord,
  type PostedMessage,
  type PostMessageFailure,
  type SendMessage,
  type SendMessageInput,
  type SendMessageResponse,
} from "@nech/domain";
import { Cause, Effect, Exit, Schema } from "effect";
import {
  isRecord,
  redactSecrets,
  UNEXPECTED_EXCESS_PROPERTY_MESSAGE,
} from "./redaction";
import type { NechProcessRuntime, RunInvocationOptions } from "./runtime";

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

function extractPathSegment(
  segment: PropertyKey | { readonly key: PropertyKey },
): string {
  if (typeof segment === "object" && segment !== null && "key" in segment) {
    return String(segment.key);
  }
  return String(segment);
}

function sanitizeIssue(issue: StandardSchemaIssue): StandardSchemaIssue {
  if (issue.message === UNEXPECTED_EXCESS_PROPERTY_MESSAGE) {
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

export function formatSanitizedIssue(issue: StandardSchemaIssue): string {
  const clean = sanitizeIssue(issue);
  if (clean.path === undefined || clean.path.length === 0) {
    return clean.message;
  }
  return `${clean.path.map(extractPathSegment).join(".")}: ${clean.message}`;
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
  const outputJsonCodec = Schema.toCodecJson(outputSchema);
  const encodeJsonOutput = Schema.encodeUnknownEffect(outputJsonCodec);
  const decodeJsonOutput = Schema.decodeUnknownEffect(outputJsonCodec);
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
            const issues = checked.issues.map(formatSanitizedIssue);
            return Effect.fail(
              new InvalidInput({
                reason: issues[0] ?? "invalid request payload",
                issues,
              }),
            );
          }
          return Effect.succeed(checked.value);
        }),
      ),
    encodeOutput: (value: Output) =>
      encodeJsonOutput(value, { onExcessProperty: "error" }).pipe(
        Effect.flatMap((encoded) =>
          decodeJsonOutput(encoded, { onExcessProperty: "error" }),
        ),
        Effect.mapError(
          () =>
            new OutputEncodingFailure({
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

export async function runPostMessage(
  runtime: NechProcessRuntime,
  principal: ParticipantPrincipal,
  rawInput: unknown,
  options?: RunInvocationOptions,
): Promise<Result<SendMessageResponse, PostMessageFailure>> {
  const program = decodeSend(rawInput).pipe(
    Effect.flatMap((command) =>
      Effect.gen(function* () {
        const messaging = yield* MessagingService;
        return yield* messaging.send(command);
      }),
    ),
    Effect.flatMap(encodePosted),
  );
  const exit = await runtime.runWithPrincipal(principal, program, options);
  if (Exit.isSuccess(exit)) {
    return { ok: true, value: exit.value };
  }
  const failure = Cause.findFail(exit.cause);
  if (failure._tag === "Success") {
    return { ok: false, error: failure.success.error };
  }
  return {
    ok: false,
    error: new StorageUnavailable({
      reason: "message execution interrupted or failed",
    }),
  };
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

function renderJsonSchemaType(schema: unknown, indent: string): string {
  if (!isRecord(schema)) return "unknown";
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return schema.enum.map((item) => JSON.stringify(item)).join(" | ");
  }
  switch (schema.type) {
    case "string":
      return "string";
    case "integer":
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "null":
      return "null";
    case "array":
      return `readonly (${renderJsonSchemaType(schema.items, indent)})[]`;
    case "object": {
      if (!isRecord(schema.properties)) {
        return "Readonly<Record<string, unknown>>";
      }
      const requiredSet = new Set(
        Array.isArray(schema.required)
          ? schema.required.filter((k): k is string => typeof k === "string")
          : [],
      );
      const nextIndent = `${indent}  `;
      const lines: string[] = ["{"];
      for (const propName of Object.keys(schema.properties).sort()) {
        const optional = requiredSet.has(propName) ? "" : "?";
        const propType = renderJsonSchemaType(
          schema.properties[propName],
          nextIndent,
        );
        lines.push(
          `${nextIndent}readonly ${propName}${optional}: ${propType};`,
        );
      }
      lines.push(`${indent}}`);
      return lines.join("\n");
    }
    default:
      return "unknown";
  }
}

function renderNamedInterface(name: string, schema: JsonSchemaObject): string {
  const body = renderJsonSchemaType(schema, "");
  return `export interface ${name} ${body}`;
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

  const blocksProp = isRecord(sendMessageContract.inputJsonSchema.properties)
    ? sendMessageContract.inputJsonSchema.properties.blocks
    : undefined;
  const blockItemSchema =
    isRecord(blocksProp) && isRecord(blocksProp.items)
      ? blocksProp.items
      : { type: "object", properties: {} };

  const textBlockInterface = renderNamedInterface(
    "TextBlockDto",
    blockItemSchema,
  );
  const sendInputInterface = renderNamedInterface(
    "SendMessageInputDto",
    sendMessageContract.inputJsonSchema,
  );
  const sendResponseInterface = renderNamedInterface(
    "SendMessageResponseDto",
    sendMessageContract.outputJsonSchema,
  );

  return [
    textBlockInterface,
    "",
    sendInputInterface,
    "",
    sendResponseInterface,
    "",
    "export const API_ERROR_CODES = [",
    '  "INVALID_INPUT",',
    '  "UNAUTHENTICATED",',
    '  "FORBIDDEN",',
    '  "CONVERSATION_UNAVAILABLE",',
    '  "IDEMPOTENCY_CONFLICT",',
    '  "STORAGE_UNAVAILABLE",',
    '  "INTERNAL_ERROR",',
    "] as const;",
    "",
    "export type ApiErrorCode = (typeof API_ERROR_CODES)[number];",
    "",
    "export function isApiErrorCode(value: unknown): value is ApiErrorCode {",
    "  return (",
    '    typeof value === "string" &&',
    "    API_ERROR_CODES.some((code) => code === value)",
    "  );",
    "}",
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
