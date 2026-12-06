export interface TextBlockDto {
  readonly text: string;
  readonly type: "text";
}

export interface SendMessageInputDto {
  readonly blocks: readonly ({
    readonly text: string;
    readonly type: "text";
  })[];
  readonly conversationId: string;
  readonly idempotencyKey: string;
}

export interface SendMessageResponseDto {
  readonly conversationId: string;
  readonly id: string;
  readonly inboxCount: number;
  readonly postedAt: string;
  readonly replayed: boolean;
  readonly sequence: string;
}

export interface HumanWorkspaceMembershipDto {
  readonly participantId: string;
  readonly role: "owner" | "admin" | "member";
  readonly workspaceId: string;
  readonly workspaceName: string;
  readonly workspaceSlug: string;
}

export interface HumanWorkspacesResponseDto {
  readonly workspaces: readonly ({
    readonly participantId: string;
    readonly role: "owner" | "admin" | "member";
    readonly workspaceId: string;
    readonly workspaceName: string;
    readonly workspaceSlug: string;
  })[];
}

export interface WorkspaceShellInputDto {
  readonly channelSlug?: string;
  readonly messageLimit?: number;
}

export interface WorkspaceShellWorkspaceDto {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
}

export interface WorkspaceShellViewerDto {
  readonly canSend: boolean;
  readonly displayName: string;
  readonly kind: "human" | "agent" | "service" | "external_contact";
  readonly participantId: string;
  readonly role: "owner" | "admin" | "member" | "contact";
}

export interface WorkspaceShellChannelDto {
  readonly conversationId: string;
  readonly kind: "public_channel" | "private_channel";
  readonly lastSequence: string;
  readonly name: string;
  readonly purpose: string;
  readonly slug: string;
}

export interface WorkspaceShellMessageDto {
  readonly blocks: readonly ({
    readonly text: string;
    readonly type: "text";
  })[];
  readonly conversationId: string;
  readonly id: string;
  readonly postedAt: string;
  readonly senderDisplayName: string;
  readonly senderParticipantId: string;
  readonly sequence: string;
}

export interface WorkspaceShellResponseDto {
  readonly activeChannel: {
    readonly conversationId: string;
    readonly kind: "public_channel" | "private_channel";
    readonly lastSequence: string;
    readonly name: string;
    readonly purpose: string;
    readonly slug: string;
  } | null;
  readonly channels: readonly ({
    readonly conversationId: string;
    readonly kind: "public_channel" | "private_channel";
    readonly lastSequence: string;
    readonly name: string;
    readonly purpose: string;
    readonly slug: string;
  })[];
  readonly messages: readonly ({
    readonly blocks: readonly ({
      readonly text: string;
      readonly type: "text";
    })[];
    readonly conversationId: string;
    readonly id: string;
    readonly postedAt: string;
    readonly senderDisplayName: string;
    readonly senderParticipantId: string;
    readonly sequence: string;
  })[];
  readonly viewer: {
    readonly canSend: boolean;
    readonly displayName: string;
    readonly kind: "human" | "agent" | "service" | "external_contact";
    readonly participantId: string;
    readonly role: "owner" | "admin" | "member" | "contact";
  };
  readonly workspace: {
    readonly id: string;
    readonly name: string;
    readonly slug: string;
  };
}

export const API_ERROR_CODES = [
  "INVALID_INPUT",
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "CONVERSATION_UNAVAILABLE",
  "IDEMPOTENCY_CONFLICT",
  "STORAGE_UNAVAILABLE",
  "INTERNAL_ERROR",
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export function isApiErrorCode(value: unknown): value is ApiErrorCode {
  return (
    typeof value === "string" &&
    API_ERROR_CODES.some((code) => code === value)
  );
}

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

export const WORKSPACE_SHELL_INPUT_JSON_SCHEMA = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "properties": {
    "channelSlug": {
      "pattern": "^[a-z0-9][a-z0-9-]{0,62}$",
      "type": "string"
    },
    "messageLimit": {
      "maximum": 100,
      "minimum": 1,
      "type": "integer"
    }
  },
  "title": "WorkspaceShellInput",
  "type": "object"
} as const;

export const WORKSPACE_SHELL_RESPONSE_JSON_SCHEMA = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "properties": {
    "activeChannel": {
      "anyOf": [
        {
          "additionalProperties": false,
          "properties": {
            "conversationId": {
              "format": "uuid",
              "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
              "type": "string"
            },
            "kind": {
              "enum": [
                "public_channel",
                "private_channel"
              ],
              "type": "string"
            },
            "lastSequence": {
              "pattern": "^(0|[1-9][0-9]*)$",
              "type": "string"
            },
            "name": {
              "maxLength": 160,
              "minLength": 1,
              "type": "string"
            },
            "purpose": {
              "maxLength": 1000,
              "type": "string"
            },
            "slug": {
              "pattern": "^[a-z0-9][a-z0-9-]{0,62}$",
              "type": "string"
            }
          },
          "required": [
            "conversationId",
            "slug",
            "name",
            "purpose",
            "kind",
            "lastSequence"
          ],
          "type": "object"
        },
        {
          "type": "null"
        }
      ]
    },
    "channels": {
      "items": {
        "additionalProperties": false,
        "properties": {
          "conversationId": {
            "format": "uuid",
            "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
            "type": "string"
          },
          "kind": {
            "enum": [
              "public_channel",
              "private_channel"
            ],
            "type": "string"
          },
          "lastSequence": {
            "pattern": "^(0|[1-9][0-9]*)$",
            "type": "string"
          },
          "name": {
            "maxLength": 160,
            "minLength": 1,
            "type": "string"
          },
          "purpose": {
            "maxLength": 1000,
            "type": "string"
          },
          "slug": {
            "pattern": "^[a-z0-9][a-z0-9-]{0,62}$",
            "type": "string"
          }
        },
        "required": [
          "conversationId",
          "slug",
          "name",
          "purpose",
          "kind",
          "lastSequence"
        ],
        "type": "object"
      },
      "type": "array"
    },
    "messages": {
      "items": {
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
          "id": {
            "format": "uuid",
            "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
            "type": "string"
          },
          "postedAt": {
            "format": "date-time",
            "type": "string"
          },
          "senderDisplayName": {
            "maxLength": 160,
            "minLength": 1,
            "type": "string"
          },
          "senderParticipantId": {
            "format": "uuid",
            "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
            "type": "string"
          },
          "sequence": {
            "pattern": "^[1-9][0-9]*$",
            "type": "string"
          }
        },
        "required": [
          "id",
          "conversationId",
          "senderParticipantId",
          "senderDisplayName",
          "sequence",
          "postedAt",
          "blocks"
        ],
        "type": "object"
      },
      "type": "array"
    },
    "viewer": {
      "additionalProperties": false,
      "properties": {
        "canSend": {
          "type": "boolean"
        },
        "displayName": {
          "maxLength": 160,
          "minLength": 1,
          "type": "string"
        },
        "kind": {
          "enum": [
            "human",
            "agent",
            "service",
            "external_contact"
          ],
          "type": "string"
        },
        "participantId": {
          "format": "uuid",
          "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
          "type": "string"
        },
        "role": {
          "enum": [
            "owner",
            "admin",
            "member",
            "contact"
          ],
          "type": "string"
        }
      },
      "required": [
        "participantId",
        "displayName",
        "kind",
        "role",
        "canSend"
      ],
      "type": "object"
    },
    "workspace": {
      "additionalProperties": false,
      "properties": {
        "id": {
          "format": "uuid",
          "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
          "type": "string"
        },
        "name": {
          "maxLength": 160,
          "minLength": 1,
          "type": "string"
        },
        "slug": {
          "pattern": "^[a-z0-9][a-z0-9-]{1,62}$",
          "type": "string"
        }
      },
      "required": [
        "id",
        "slug",
        "name"
      ],
      "type": "object"
    }
  },
  "required": [
    "workspace",
    "viewer",
    "channels",
    "activeChannel",
    "messages"
  ],
  "title": "WorkspaceShellResponse",
  "type": "object"
} as const;

export const HUMAN_WORKSPACES_RESPONSE_JSON_SCHEMA = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "properties": {
    "workspaces": {
      "items": {
        "additionalProperties": false,
        "properties": {
          "participantId": {
            "format": "uuid",
            "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
            "type": "string"
          },
          "role": {
            "enum": [
              "owner",
              "admin",
              "member"
            ],
            "type": "string"
          },
          "workspaceId": {
            "format": "uuid",
            "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
            "type": "string"
          },
          "workspaceName": {
            "maxLength": 160,
            "minLength": 1,
            "type": "string"
          },
          "workspaceSlug": {
            "pattern": "^[a-z0-9][a-z0-9-]{1,62}$",
            "type": "string"
          }
        },
        "required": [
          "workspaceId",
          "workspaceSlug",
          "workspaceName",
          "participantId",
          "role"
        ],
        "type": "object"
      },
      "type": "array"
    }
  },
  "required": [
    "workspaces"
  ],
  "title": "HumanWorkspacesResponse",
  "type": "object"
} as const;
