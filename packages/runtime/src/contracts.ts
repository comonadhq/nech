import {
  sendMessage,
  type ParticipantInvocation,
  type UnitOfWork,
} from "@nech/application";
import type { ParticipantPrincipal, Result } from "@nech/auth";
import {
  HumanWorkspacesResponseSchema,
  InvalidInput,
  OutputEncodingFailure,
  parseSendMessageCommand,
  parseWorkspaceShellQuery,
  SendMessageInputSchema,
  SendMessageResponseSchema,
  toSendMessageWireRecord,
  toWorkspaceShellWireRecord,
  WorkspaceShellInputSchema,
  WorkspaceShellResponseSchema,
  type HumanWorkspacesResponse,
  type LoadWorkspaceShellFailure,
  type LoadWorkspaceShellQuery,
  type PostedMessage,
  type PostMessageFailure,
  type SendMessage,
  type SendMessageInput,
  type SendMessageResponse,
  type WorkspaceShellInput,
  type WorkspaceShellResponse,
  type WorkspaceShellSnapshot,
} from "@nech/domain";
import { Effect, Schema } from "effect";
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

export const workspaceShellContract: ContractBridge<
  WorkspaceShellInput,
  WorkspaceShellResponse
> = createContractBridge(
  "workspaces.shell",
  WorkspaceShellInputSchema,
  WorkspaceShellResponseSchema,
  {
    input: "WorkspaceShellInput",
    output: "WorkspaceShellResponse",
  },
);

const EmptyInputSchema = Schema.Struct({});

export const humanWorkspacesContract: ContractBridge<
  Readonly<Record<string, never>>,
  HumanWorkspacesResponse
> = createContractBridge(
  "me.workspaces",
  EmptyInputSchema,
  HumanWorkspacesResponseSchema,
  {
    input: "HumanWorkspacesInput",
    output: "HumanWorkspacesResponse",
  },
);

export function decodeWorkspaceShellInput(
  raw: unknown,
): Effect.Effect<LoadWorkspaceShellQuery, InvalidInput> {
  return workspaceShellContract.decodeInput(raw).pipe(
    Effect.flatMap((input) =>
      parseWorkspaceShellQuery(input).pipe(
        Effect.mapError(
          () =>
            new InvalidInput({
              reason: "invalid workspace shell query",
              issues: ["invalid workspace shell query"],
            }),
        ),
      ),
    ),
  );
}

export function encodeWorkspaceShell(
  snapshot: WorkspaceShellSnapshot,
): Effect.Effect<WorkspaceShellResponse, OutputEncodingFailure> {
  for (const message of snapshot.messages) {
    if (Number.isNaN(message.postedAt.getTime())) {
      return Effect.fail(
        new OutputEncodingFailure({
          reason: "workspace shell message contains invalid timestamp",
        }),
      );
    }
  }
  return workspaceShellContract.encodeOutput(
    toWorkspaceShellWireRecord(snapshot),
  );
}

export async function runLoadWorkspaceShell(
  runtime: NechProcessRuntime,
  principal: ParticipantPrincipal,
  rawInput: unknown,
  options?: RunInvocationOptions,
): Promise<Result<WorkspaceShellResponse, LoadWorkspaceShellFailure>> {
  return runtime.runLoadWorkspaceShell(principal, rawInput, options);
}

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
  return runtime.runPostMessage(principal, rawInput, options);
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

function renderJsonSchemaType(
  schema: unknown,
  indent: string,
  defs: Readonly<Record<string, unknown>> = {},
): string {
  if (!isRecord(schema)) return "unknown";
  if (typeof schema.$ref === "string" && schema.$ref.startsWith("#/$defs/")) {
    const defName = schema.$ref.slice("#/$defs/".length);
    if (defName in defs) {
      return renderJsonSchemaType(defs[defName], indent, defs);
    }
  }
  if ("const" in schema) {
    return JSON.stringify(schema.const);
  }
  if (Array.isArray(schema.anyOf) && schema.anyOf.length > 0) {
    return schema.anyOf
      .map((branch) => renderJsonSchemaType(branch, indent, defs))
      .join(" | ");
  }
  if (Array.isArray(schema.oneOf) && schema.oneOf.length > 0) {
    return schema.oneOf
      .map((branch) => renderJsonSchemaType(branch, indent, defs))
      .join(" | ");
  }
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
      return `readonly (${renderJsonSchemaType(schema.items, indent, defs)})[]`;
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
          defs,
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
  const defs = isRecord(schema.$defs) ? schema.$defs : {};
  const body = renderJsonSchemaType(schema, "", defs);
  return `export interface ${name} ${body}`;
}

function extractPropertySchema(
  schema: JsonSchemaObject,
  key: string,
): JsonSchemaObject {
  const props = isRecord(schema.properties) ? schema.properties : undefined;
  const candidate = props?.[key];
  return isRecord(candidate) ? candidate : { type: "object", properties: {} };
}

function extractArrayItemSchema(
  schema: JsonSchemaObject,
  key: string,
): JsonSchemaObject {
  const prop = extractPropertySchema(schema, key);
  return isRecord(prop.items) ? prop.items : { type: "object", properties: {} };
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
  const shellInputSchemaJson = JSON.stringify(
    JSON.parse(stableJson(workspaceShellContract.inputJsonSchema)),
    null,
    2,
  );
  const shellOutputSchemaJson = JSON.stringify(
    JSON.parse(stableJson(workspaceShellContract.outputJsonSchema)),
    null,
    2,
  );
  const humanWorkspacesOutputSchemaJson = JSON.stringify(
    JSON.parse(stableJson(humanWorkspacesContract.outputJsonSchema)),
    null,
    2,
  );

  const blockItemSchema = extractArrayItemSchema(
    sendMessageContract.inputJsonSchema,
    "blocks",
  );
  const humanWorkspaceItemSchema = extractArrayItemSchema(
    humanWorkspacesContract.outputJsonSchema,
    "workspaces",
  );
  const shellWorkspaceSchema = extractPropertySchema(
    workspaceShellContract.outputJsonSchema,
    "workspace",
  );
  const shellViewerSchema = extractPropertySchema(
    workspaceShellContract.outputJsonSchema,
    "viewer",
  );
  const shellChannelItemSchema = extractArrayItemSchema(
    workspaceShellContract.outputJsonSchema,
    "channels",
  );
  const shellMessageItemSchema = extractArrayItemSchema(
    workspaceShellContract.outputJsonSchema,
    "messages",
  );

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
  const humanWorkspaceMembershipInterface = renderNamedInterface(
    "HumanWorkspaceMembershipDto",
    humanWorkspaceItemSchema,
  );
  const humanWorkspacesResponseInterface = renderNamedInterface(
    "HumanWorkspacesResponseDto",
    humanWorkspacesContract.outputJsonSchema,
  );
  const workspaceShellInputInterface = renderNamedInterface(
    "WorkspaceShellInputDto",
    workspaceShellContract.inputJsonSchema,
  );
  const workspaceShellWorkspaceInterface = renderNamedInterface(
    "WorkspaceShellWorkspaceDto",
    shellWorkspaceSchema,
  );
  const workspaceShellViewerInterface = renderNamedInterface(
    "WorkspaceShellViewerDto",
    shellViewerSchema,
  );
  const workspaceShellChannelInterface = renderNamedInterface(
    "WorkspaceShellChannelDto",
    shellChannelItemSchema,
  );
  const workspaceShellMessageInterface = renderNamedInterface(
    "WorkspaceShellMessageDto",
    shellMessageItemSchema,
  );
  const workspaceShellResponseInterface = renderNamedInterface(
    "WorkspaceShellResponseDto",
    workspaceShellContract.outputJsonSchema,
  );

  return [
    textBlockInterface,
    "",
    sendInputInterface,
    "",
    sendResponseInterface,
    "",
    humanWorkspaceMembershipInterface,
    "",
    humanWorkspacesResponseInterface,
    "",
    workspaceShellInputInterface,
    "",
    workspaceShellWorkspaceInterface,
    "",
    workspaceShellViewerInterface,
    "",
    workspaceShellChannelInterface,
    "",
    workspaceShellMessageInterface,
    "",
    workspaceShellResponseInterface,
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
    `export const WORKSPACE_SHELL_INPUT_JSON_SCHEMA = ${shellInputSchemaJson} as const;`,
    "",
    `export const WORKSPACE_SHELL_RESPONSE_JSON_SCHEMA = ${shellOutputSchemaJson} as const;`,
    "",
    `export const HUMAN_WORKSPACES_RESPONSE_JSON_SCHEMA = ${humanWorkspacesOutputSchemaJson} as const;`,
    "",
  ].join("\n");
}
