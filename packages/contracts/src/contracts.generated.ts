export interface TextBlockDto {
  readonly type: "text";
  readonly text: string;
}

export interface SendMessageInputDto {
  readonly conversationId: string;
  readonly idempotencyKey: string;
  readonly blocks: readonly TextBlockDto[];
}

export interface SendMessageResponseDto {
  readonly id: string;
  readonly conversationId: string;
  readonly sequence: string;
  readonly postedAt: string;
  readonly inboxCount: number;
  readonly replayed: boolean;
}

export type ApiErrorCode =
  | "INVALID_INPUT"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "CONVERSATION_UNAVAILABLE"
  | "IDEMPOTENCY_CONFLICT"
  | "STORAGE_UNAVAILABLE"
  | "INTERNAL_ERROR";

export interface ApiErrorDto {
  readonly code: ApiErrorCode;
  readonly message: string;
}

export type DoorName = "trpc" | "rest" | "mcp";

export const SEND_MESSAGE_INPUT_JSON_SCHEMA = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "properties": {
    "blocks": {
      "items": {
        "additionalProperties": false,
        "properties": {
          "text": {
            "maxLength": 16000,
            "minLength": 1,
            "type": "string"
          },
          "type": {
            "enum": [
              "text"
            ],
            "type": "string"
          }
        },
        "required": [
          "type",
          "text"
        ],
        "type": "object"
      },
      "maxItems": 64,
      "minItems": 1,
      "type": "array"
    },
    "conversationId": {
      "format": "uuid",
      "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
      "type": "string"
    },
    "idempotencyKey": {
      "maxLength": 256,
      "minLength": 1,
      "pattern": "^\\s*\\S[\\s\\S]*$",
      "type": "string"
    }
  },
  "required": [
    "conversationId",
    "idempotencyKey",
    "blocks"
  ],
  "title": "SendMessageInput",
  "type": "object"
} as const;

export const SEND_MESSAGE_RESPONSE_JSON_SCHEMA = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "properties": {
    "conversationId": {
      "format": "uuid",
      "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
      "type": "string"
    },
    "id": {
      "format": "uuid",
      "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
      "type": "string"
    },
    "inboxCount": {
      "maximum": 9007199254740991,
      "minimum": 0,
      "type": "integer"
    },
    "postedAt": {
      "format": "date-time",
      "type": "string"
    },
    "replayed": {
      "type": "boolean"
    },
    "sequence": {
      "pattern": "^[1-9][0-9]*$",
      "type": "string"
    }
  },
  "required": [
    "id",
    "conversationId",
    "sequence",
    "postedAt",
    "inboxCount",
    "replayed"
  ],
  "title": "SendMessageResponse",
  "type": "object"
} as const;
