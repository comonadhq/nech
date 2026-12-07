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

export interface CreateWorkspaceInputDto {
  readonly displayName?: string;
  readonly idempotencyKey?: string;
  readonly name: string;
  readonly slug: string;
}

export interface CreateWorkspaceResponseDto {
  readonly defaultConversationId: string;
  readonly participantId: string;
  readonly replayed: boolean;
  readonly workspaceId: string;
  readonly workspaceName: string;
  readonly workspaceSlug: string;
}

export interface PreviewWorkspaceInviteInputDto {
  readonly token: string;
}

export interface PreviewWorkspaceInviteResponseDto {
  readonly expiresAt: string;
  readonly role: "admin" | "member";
  readonly workspaceName: string;
  readonly workspaceSlug: string;
}

export interface RedeemWorkspaceInviteInputDto {
  readonly displayName?: string;
  readonly token: string;
}

export interface RedeemWorkspaceInviteResponseDto {
  readonly defaultConversationId: string | null;
  readonly participantId: string;
  readonly role: "admin" | "member";
  readonly workspaceId: string;
  readonly workspaceName: string;
  readonly workspaceSlug: string;
}

export interface WorkspaceInviteSummaryDto {
  readonly createdAt: string;
  readonly createdByParticipantId: string;
  readonly expiresAt: string;
  readonly id: string;
  readonly redeemedAt: string | null;
  readonly redeemedByParticipantId: string | null;
  readonly revokedAt: string | null;
  readonly role: "admin" | "member";
  readonly status: "active" | "redeemed" | "revoked" | "expired" | "issuer_invalid";
}

export interface IssueWorkspaceInviteInputDto {
  readonly expiresInHours?: number;
  readonly role?: "admin" | "member";
}

export interface IssueWorkspaceInviteResponseDto {
  readonly invite: {
    readonly createdAt: string;
    readonly createdByParticipantId: string;
    readonly expiresAt: string;
    readonly id: string;
    readonly redeemedAt: string | null;
    readonly redeemedByParticipantId: string | null;
    readonly revokedAt: string | null;
    readonly role: "admin" | "member";
    readonly status: "active" | "redeemed" | "revoked" | "expired" | "issuer_invalid";
  };
  readonly rawToken: string;
}

export interface ListWorkspaceInvitesResponseDto {
  readonly invites: readonly ({
    readonly createdAt: string;
    readonly createdByParticipantId: string;
    readonly expiresAt: string;
    readonly id: string;
    readonly redeemedAt: string | null;
    readonly redeemedByParticipantId: string | null;
    readonly revokedAt: string | null;
    readonly role: "admin" | "member";
    readonly status: "active" | "redeemed" | "revoked" | "expired" | "issuer_invalid";
  })[];
}

export interface RevokeWorkspaceInviteInputDto {
  readonly inviteId: string;
}

export interface RevokeWorkspaceInviteResponseDto {
  readonly invite: {
    readonly createdAt: string;
    readonly createdByParticipantId: string;
    readonly expiresAt: string;
    readonly id: string;
    readonly redeemedAt: string | null;
    readonly redeemedByParticipantId: string | null;
    readonly revokedAt: string | null;
    readonly role: "admin" | "member";
    readonly status: "active" | "redeemed" | "revoked" | "expired" | "issuer_invalid";
  };
}

export interface ConversationMembershipResponseDto {
  readonly archivedAt: string | null;
  readonly conversationId: string;
  readonly instructionVersion: number;
  readonly kind: "public_channel" | "private_channel" | "dm" | "group_dm";
  readonly memberParticipantIds: readonly (string)[];
  readonly name: string | null;
  readonly purpose: string | null;
  readonly slug: string | null;
}

export interface CreateChannelInputDto {
  readonly initialInstructions?: string;
  readonly kind?: "public_channel" | "private_channel";
  readonly memberParticipantIds?: readonly (string)[];
  readonly name: string;
  readonly purpose?: string;
  readonly slug: string;
}

export interface UpdateChannelInputDto {
  readonly conversationId: string;
  readonly name?: string;
  readonly purpose?: string;
  readonly slug?: string;
}

export interface ArchiveChannelInputDto {
  readonly conversationId: string;
}

export interface JoinChannelInputDto {
  readonly conversationId: string;
}

export interface LeaveConversationInputDto {
  readonly conversationId: string;
}

export interface LeaveConversationResponseDto {
  readonly conversationId: string;
  readonly left: true;
}

export interface AddConversationMemberInputDto {
  readonly conversationId: string;
  readonly participantId: string;
  readonly role?: "owner" | "member";
}

export interface RemoveConversationMemberInputDto {
  readonly conversationId: string;
  readonly participantId: string;
}

export interface UpdateChannelMemberRoleInputDto {
  readonly conversationId: string;
  readonly participantId: string;
  readonly role: "owner" | "member";
}

export interface ChannelInstructionVersionDto {
  readonly authorDisplayName: string;
  readonly authorParticipantId: string;
  readonly body: string;
  readonly conversationId: string;
  readonly createdAt: string;
  readonly id: string;
  readonly version: number;
}

export interface GetChannelInstructionsInputDto {
  readonly conversationId: string;
}

export interface GetChannelInstructionsResponseDto {
  readonly conversationId: string;
  readonly latest: {
    readonly authorDisplayName: string;
    readonly authorParticipantId: string;
    readonly body: string;
    readonly conversationId: string;
    readonly createdAt: string;
    readonly id: string;
    readonly version: number;
  } | null;
  readonly versions: readonly ({
    readonly authorDisplayName: string;
    readonly authorParticipantId: string;
    readonly body: string;
    readonly conversationId: string;
    readonly createdAt: string;
    readonly id: string;
    readonly version: number;
  })[];
}

export interface PublishChannelInstructionsInputDto {
  readonly body: string;
  readonly conversationId: string;
}

export interface PublishChannelInstructionsResponseDto {
  readonly instruction: {
    readonly authorDisplayName: string;
    readonly authorParticipantId: string;
    readonly body: string;
    readonly conversationId: string;
    readonly createdAt: string;
    readonly id: string;
    readonly version: number;
  };
}

export interface CreateDirectMessageInputDto {
  readonly participantIds: readonly (string)[];
}

export interface WorkspaceShellInputDto {
  readonly channelSlug?: string;
  readonly conversationId?: string;
  readonly messageLimit?: number;
}

export interface WorkspaceShellWorkspaceDto {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
}

export interface WorkspaceShellViewerDto {
  readonly canCreateChannel: boolean;
  readonly canCreateDm: boolean;
  readonly canManageWorkspace: boolean;
  readonly canSend: boolean;
  readonly displayName: string;
  readonly kind: "human" | "agent" | "service" | "external_contact";
  readonly participantId: string;
  readonly role: "owner" | "admin" | "member" | "contact";
}

export interface WorkspaceShellChannelDto {
  readonly archivedAt: string | null;
  readonly conversationId: string;
  readonly instructionVersion: number;
  readonly kind: "public_channel" | "private_channel";
  readonly lastSequence: string;
  readonly name: string;
  readonly purpose: string;
  readonly slug: string;
  readonly viewerRole: "owner" | "member" | "guest";
}

export interface WorkspaceShellDiscoverableChannelDto {
  readonly canJoin: boolean;
  readonly conversationId: string;
  readonly isMember: boolean;
  readonly name: string;
  readonly purpose: string;
  readonly slug: string;
}

export interface WorkspaceShellDirectMessageDto {
  readonly conversationId: string;
  readonly kind: "dm" | "group_dm";
  readonly lastSequence: string;
  readonly participants: readonly ({
    readonly displayName: string;
    readonly kind: "human" | "agent" | "service" | "external_contact";
    readonly participantId: string;
  })[];
}

export interface WorkspaceShellParticipantDto {
  readonly displayName: string;
  readonly kind: "human" | "agent" | "service" | "external_contact";
  readonly participantId: string;
  readonly role: "owner" | "admin" | "member" | "contact";
}

export type WorkspaceShellActiveConversationDto = {
  readonly channel: {
    readonly archivedAt: string | null;
    readonly conversationId: string;
    readonly instructionVersion: number;
    readonly kind: "public_channel" | "private_channel";
    readonly lastSequence: string;
    readonly name: string;
    readonly purpose: string;
    readonly slug: string;
    readonly viewerRole: "owner" | "member" | "guest";
  };
  readonly instructions: {
    readonly conversationId: string;
    readonly latest: {
      readonly authorDisplayName: string;
      readonly authorParticipantId: string;
      readonly body: string;
      readonly conversationId: string;
      readonly createdAt: string;
      readonly id: string;
      readonly version: number;
    } | null;
    readonly versions: readonly ({
      readonly authorDisplayName: string;
      readonly authorParticipantId: string;
      readonly body: string;
      readonly conversationId: string;
      readonly createdAt: string;
      readonly id: string;
      readonly version: number;
    })[];
  };
  readonly kind: "channel";
  readonly members: readonly ({
    readonly conversationRole: "owner" | "member" | "guest";
    readonly displayName: string;
    readonly kind: "human" | "agent" | "service" | "external_contact";
    readonly participantId: string;
    readonly workspaceRole: "owner" | "admin" | "member" | "contact";
  })[];
} | {
  readonly directMessage: {
    readonly conversationId: string;
    readonly kind: "dm" | "group_dm";
    readonly lastSequence: string;
    readonly participants: readonly ({
      readonly displayName: string;
      readonly kind: "human" | "agent" | "service" | "external_contact";
      readonly participantId: string;
    })[];
  };
  readonly kind: "direct_message";
  readonly members: readonly ({
    readonly conversationRole: "owner" | "member" | "guest";
    readonly displayName: string;
    readonly kind: "human" | "agent" | "service" | "external_contact";
    readonly participantId: string;
    readonly workspaceRole: "owner" | "admin" | "member" | "contact";
  })[];
} | null;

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
    readonly archivedAt: string | null;
    readonly conversationId: string;
    readonly instructionVersion: number;
    readonly kind: "public_channel" | "private_channel";
    readonly lastSequence: string;
    readonly name: string;
    readonly purpose: string;
    readonly slug: string;
    readonly viewerRole: "owner" | "member" | "guest";
  } | null;
  readonly activeConversation: {
    readonly channel: {
      readonly archivedAt: string | null;
      readonly conversationId: string;
      readonly instructionVersion: number;
      readonly kind: "public_channel" | "private_channel";
      readonly lastSequence: string;
      readonly name: string;
      readonly purpose: string;
      readonly slug: string;
      readonly viewerRole: "owner" | "member" | "guest";
    };
    readonly instructions: {
      readonly conversationId: string;
      readonly latest: {
        readonly authorDisplayName: string;
        readonly authorParticipantId: string;
        readonly body: string;
        readonly conversationId: string;
        readonly createdAt: string;
        readonly id: string;
        readonly version: number;
      } | null;
      readonly versions: readonly ({
        readonly authorDisplayName: string;
        readonly authorParticipantId: string;
        readonly body: string;
        readonly conversationId: string;
        readonly createdAt: string;
        readonly id: string;
        readonly version: number;
      })[];
    };
    readonly kind: "channel";
    readonly members: readonly ({
      readonly conversationRole: "owner" | "member" | "guest";
      readonly displayName: string;
      readonly kind: "human" | "agent" | "service" | "external_contact";
      readonly participantId: string;
      readonly workspaceRole: "owner" | "admin" | "member" | "contact";
    })[];
  } | {
    readonly directMessage: {
      readonly conversationId: string;
      readonly kind: "dm" | "group_dm";
      readonly lastSequence: string;
      readonly participants: readonly ({
        readonly displayName: string;
        readonly kind: "human" | "agent" | "service" | "external_contact";
        readonly participantId: string;
      })[];
    };
    readonly kind: "direct_message";
    readonly members: readonly ({
      readonly conversationRole: "owner" | "member" | "guest";
      readonly displayName: string;
      readonly kind: "human" | "agent" | "service" | "external_contact";
      readonly participantId: string;
      readonly workspaceRole: "owner" | "admin" | "member" | "contact";
    })[];
  } | null;
  readonly channels: readonly ({
    readonly archivedAt: string | null;
    readonly conversationId: string;
    readonly instructionVersion: number;
    readonly kind: "public_channel" | "private_channel";
    readonly lastSequence: string;
    readonly name: string;
    readonly purpose: string;
    readonly slug: string;
    readonly viewerRole: "owner" | "member" | "guest";
  })[];
  readonly directMessages: readonly ({
    readonly conversationId: string;
    readonly kind: "dm" | "group_dm";
    readonly lastSequence: string;
    readonly participants: readonly ({
      readonly displayName: string;
      readonly kind: "human" | "agent" | "service" | "external_contact";
      readonly participantId: string;
    })[];
  })[];
  readonly discoverableChannels: readonly ({
    readonly canJoin: boolean;
    readonly conversationId: string;
    readonly isMember: boolean;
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
  readonly participants: readonly ({
    readonly displayName: string;
    readonly kind: "human" | "agent" | "service" | "external_contact";
    readonly participantId: string;
    readonly role: "owner" | "admin" | "member" | "contact";
  })[];
  readonly viewer: {
    readonly canCreateChannel: boolean;
    readonly canCreateDm: boolean;
    readonly canManageWorkspace: boolean;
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
  "INVITE_UNAVAILABLE",
  "CONFLICT",
  "IDEMPOTENCY_CONFLICT",
  "RATE_LIMITED",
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
      "maxLength": 63,
      "minLength": 1,
      "pattern": "^[a-z0-9][a-z0-9-]{0,62}$",
      "type": "string"
    },
    "conversationId": {
      "format": "uuid",
      "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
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
            "archivedAt": {
              "anyOf": [
                {
                  "format": "date-time",
                  "type": "string"
                },
                {
                  "type": "null"
                }
              ]
            },
            "conversationId": {
              "format": "uuid",
              "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
              "type": "string"
            },
            "instructionVersion": {
              "maximum": 9007199254740991,
              "minimum": 0,
              "type": "integer"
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
              "maxLength": 120,
              "minLength": 1,
              "pattern": "^\\s*\\S[\\s\\S]*$",
              "type": "string"
            },
            "purpose": {
              "maxLength": 1000,
              "type": "string"
            },
            "slug": {
              "maxLength": 63,
              "minLength": 1,
              "pattern": "^[a-z0-9][a-z0-9-]{0,62}$",
              "type": "string"
            },
            "viewerRole": {
              "enum": [
                "owner",
                "member",
                "guest"
              ],
              "type": "string"
            }
          },
          "required": [
            "conversationId",
            "slug",
            "name",
            "purpose",
            "kind",
            "lastSequence",
            "instructionVersion",
            "archivedAt",
            "viewerRole"
          ],
          "type": "object"
        },
        {
          "type": "null"
        }
      ]
    },
    "activeConversation": {
      "anyOf": [
        {
          "additionalProperties": false,
          "properties": {
            "channel": {
              "additionalProperties": false,
              "properties": {
                "archivedAt": {
                  "anyOf": [
                    {
                      "format": "date-time",
                      "type": "string"
                    },
                    {
                      "type": "null"
                    }
                  ]
                },
                "conversationId": {
                  "format": "uuid",
                  "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                  "type": "string"
                },
                "instructionVersion": {
                  "maximum": 9007199254740991,
                  "minimum": 0,
                  "type": "integer"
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
                  "maxLength": 120,
                  "minLength": 1,
                  "pattern": "^\\s*\\S[\\s\\S]*$",
                  "type": "string"
                },
                "purpose": {
                  "maxLength": 1000,
                  "type": "string"
                },
                "slug": {
                  "maxLength": 63,
                  "minLength": 1,
                  "pattern": "^[a-z0-9][a-z0-9-]{0,62}$",
                  "type": "string"
                },
                "viewerRole": {
                  "enum": [
                    "owner",
                    "member",
                    "guest"
                  ],
                  "type": "string"
                }
              },
              "required": [
                "conversationId",
                "slug",
                "name",
                "purpose",
                "kind",
                "lastSequence",
                "instructionVersion",
                "archivedAt",
                "viewerRole"
              ],
              "type": "object"
            },
            "instructions": {
              "additionalProperties": false,
              "properties": {
                "conversationId": {
                  "format": "uuid",
                  "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                  "type": "string"
                },
                "latest": {
                  "anyOf": [
                    {
                      "additionalProperties": false,
                      "properties": {
                        "authorDisplayName": {
                          "maxLength": 120,
                          "minLength": 1,
                          "pattern": "^\\s*\\S[\\s\\S]*$",
                          "type": "string"
                        },
                        "authorParticipantId": {
                          "format": "uuid",
                          "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                          "type": "string"
                        },
                        "body": {
                          "maxLength": 16000,
                          "minLength": 1,
                          "pattern": "^\\s*\\S[\\s\\S]*$",
                          "type": "string"
                        },
                        "conversationId": {
                          "format": "uuid",
                          "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                          "type": "string"
                        },
                        "createdAt": {
                          "format": "date-time",
                          "type": "string"
                        },
                        "id": {
                          "format": "uuid",
                          "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                          "type": "string"
                        },
                        "version": {
                          "maximum": 9007199254740991,
                          "minimum": 1,
                          "type": "integer"
                        }
                      },
                      "required": [
                        "id",
                        "conversationId",
                        "version",
                        "body",
                        "authorParticipantId",
                        "authorDisplayName",
                        "createdAt"
                      ],
                      "type": "object"
                    },
                    {
                      "type": "null"
                    }
                  ]
                },
                "versions": {
                  "items": {
                    "additionalProperties": false,
                    "properties": {
                      "authorDisplayName": {
                        "maxLength": 120,
                        "minLength": 1,
                        "pattern": "^\\s*\\S[\\s\\S]*$",
                        "type": "string"
                      },
                      "authorParticipantId": {
                        "format": "uuid",
                        "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                        "type": "string"
                      },
                      "body": {
                        "maxLength": 16000,
                        "minLength": 1,
                        "pattern": "^\\s*\\S[\\s\\S]*$",
                        "type": "string"
                      },
                      "conversationId": {
                        "format": "uuid",
                        "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                        "type": "string"
                      },
                      "createdAt": {
                        "format": "date-time",
                        "type": "string"
                      },
                      "id": {
                        "format": "uuid",
                        "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                        "type": "string"
                      },
                      "version": {
                        "maximum": 9007199254740991,
                        "minimum": 1,
                        "type": "integer"
                      }
                    },
                    "required": [
                      "id",
                      "conversationId",
                      "version",
                      "body",
                      "authorParticipantId",
                      "authorDisplayName",
                      "createdAt"
                    ],
                    "type": "object"
                  },
                  "type": "array"
                }
              },
              "required": [
                "conversationId",
                "latest",
                "versions"
              ],
              "type": "object"
            },
            "kind": {
              "enum": [
                "channel"
              ],
              "type": "string"
            },
            "members": {
              "items": {
                "additionalProperties": false,
                "properties": {
                  "conversationRole": {
                    "enum": [
                      "owner",
                      "member",
                      "guest"
                    ],
                    "type": "string"
                  },
                  "displayName": {
                    "maxLength": 120,
                    "minLength": 1,
                    "pattern": "^\\s*\\S[\\s\\S]*$",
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
                  "workspaceRole": {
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
                  "workspaceRole",
                  "conversationRole"
                ],
                "type": "object"
              },
              "type": "array"
            }
          },
          "required": [
            "kind",
            "channel",
            "instructions",
            "members"
          ],
          "type": "object"
        },
        {
          "additionalProperties": false,
          "properties": {
            "directMessage": {
              "additionalProperties": false,
              "properties": {
                "conversationId": {
                  "format": "uuid",
                  "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                  "type": "string"
                },
                "kind": {
                  "enum": [
                    "dm",
                    "group_dm"
                  ],
                  "type": "string"
                },
                "lastSequence": {
                  "pattern": "^(0|[1-9][0-9]*)$",
                  "type": "string"
                },
                "participants": {
                  "items": {
                    "additionalProperties": false,
                    "properties": {
                      "displayName": {
                        "maxLength": 120,
                        "minLength": 1,
                        "pattern": "^\\s*\\S[\\s\\S]*$",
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
                      }
                    },
                    "required": [
                      "participantId",
                      "displayName",
                      "kind"
                    ],
                    "type": "object"
                  },
                  "type": "array"
                }
              },
              "required": [
                "conversationId",
                "kind",
                "lastSequence",
                "participants"
              ],
              "type": "object"
            },
            "kind": {
              "enum": [
                "direct_message"
              ],
              "type": "string"
            },
            "members": {
              "items": {
                "additionalProperties": false,
                "properties": {
                  "conversationRole": {
                    "enum": [
                      "owner",
                      "member",
                      "guest"
                    ],
                    "type": "string"
                  },
                  "displayName": {
                    "maxLength": 120,
                    "minLength": 1,
                    "pattern": "^\\s*\\S[\\s\\S]*$",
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
                  "workspaceRole": {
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
                  "workspaceRole",
                  "conversationRole"
                ],
                "type": "object"
              },
              "type": "array"
            }
          },
          "required": [
            "kind",
            "directMessage",
            "members"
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
          "archivedAt": {
            "anyOf": [
              {
                "format": "date-time",
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "conversationId": {
            "format": "uuid",
            "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
            "type": "string"
          },
          "instructionVersion": {
            "maximum": 9007199254740991,
            "minimum": 0,
            "type": "integer"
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
            "maxLength": 120,
            "minLength": 1,
            "pattern": "^\\s*\\S[\\s\\S]*$",
            "type": "string"
          },
          "purpose": {
            "maxLength": 1000,
            "type": "string"
          },
          "slug": {
            "maxLength": 63,
            "minLength": 1,
            "pattern": "^[a-z0-9][a-z0-9-]{0,62}$",
            "type": "string"
          },
          "viewerRole": {
            "enum": [
              "owner",
              "member",
              "guest"
            ],
            "type": "string"
          }
        },
        "required": [
          "conversationId",
          "slug",
          "name",
          "purpose",
          "kind",
          "lastSequence",
          "instructionVersion",
          "archivedAt",
          "viewerRole"
        ],
        "type": "object"
      },
      "type": "array"
    },
    "directMessages": {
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
              "dm",
              "group_dm"
            ],
            "type": "string"
          },
          "lastSequence": {
            "pattern": "^(0|[1-9][0-9]*)$",
            "type": "string"
          },
          "participants": {
            "items": {
              "additionalProperties": false,
              "properties": {
                "displayName": {
                  "maxLength": 120,
                  "minLength": 1,
                  "pattern": "^\\s*\\S[\\s\\S]*$",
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
                }
              },
              "required": [
                "participantId",
                "displayName",
                "kind"
              ],
              "type": "object"
            },
            "type": "array"
          }
        },
        "required": [
          "conversationId",
          "kind",
          "lastSequence",
          "participants"
        ],
        "type": "object"
      },
      "type": "array"
    },
    "discoverableChannels": {
      "items": {
        "additionalProperties": false,
        "properties": {
          "canJoin": {
            "type": "boolean"
          },
          "conversationId": {
            "format": "uuid",
            "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
            "type": "string"
          },
          "isMember": {
            "type": "boolean"
          },
          "name": {
            "maxLength": 120,
            "minLength": 1,
            "pattern": "^\\s*\\S[\\s\\S]*$",
            "type": "string"
          },
          "purpose": {
            "maxLength": 1000,
            "type": "string"
          },
          "slug": {
            "maxLength": 63,
            "minLength": 1,
            "pattern": "^[a-z0-9][a-z0-9-]{0,62}$",
            "type": "string"
          }
        },
        "required": [
          "conversationId",
          "slug",
          "name",
          "purpose",
          "isMember",
          "canJoin"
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
            "maxLength": 120,
            "minLength": 1,
            "pattern": "^\\s*\\S[\\s\\S]*$",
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
    "participants": {
      "items": {
        "additionalProperties": false,
        "properties": {
          "displayName": {
            "maxLength": 120,
            "minLength": 1,
            "pattern": "^\\s*\\S[\\s\\S]*$",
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
          "role"
        ],
        "type": "object"
      },
      "type": "array"
    },
    "viewer": {
      "additionalProperties": false,
      "properties": {
        "canCreateChannel": {
          "type": "boolean"
        },
        "canCreateDm": {
          "type": "boolean"
        },
        "canManageWorkspace": {
          "type": "boolean"
        },
        "canSend": {
          "type": "boolean"
        },
        "displayName": {
          "maxLength": 120,
          "minLength": 1,
          "pattern": "^\\s*\\S[\\s\\S]*$",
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
        "canSend",
        "canManageWorkspace",
        "canCreateChannel",
        "canCreateDm"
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
          "maxLength": 120,
          "minLength": 1,
          "pattern": "^\\s*\\S[\\s\\S]*$",
          "type": "string"
        },
        "slug": {
          "maxLength": 63,
          "minLength": 2,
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
    "discoverableChannels",
    "directMessages",
    "participants",
    "activeChannel",
    "activeConversation",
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
            "maxLength": 120,
            "minLength": 1,
            "pattern": "^\\s*\\S[\\s\\S]*$",
            "type": "string"
          },
          "workspaceSlug": {
            "maxLength": 63,
            "minLength": 2,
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

export const CREATE_WORKSPACE_INPUT_JSON_SCHEMA = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "properties": {
    "displayName": {
      "maxLength": 120,
      "minLength": 1,
      "pattern": "^\\s*\\S[\\s\\S]*$",
      "type": "string"
    },
    "idempotencyKey": {
      "maxLength": 256,
      "minLength": 1,
      "pattern": "^\\s*\\S[\\s\\S]*$",
      "type": "string"
    },
    "name": {
      "maxLength": 120,
      "minLength": 1,
      "pattern": "^\\s*\\S[\\s\\S]*$",
      "type": "string"
    },
    "slug": {
      "allOf": [
        {
          "not": {
            "enum": [
              "admin",
              "api",
              "auth",
              "health",
              "invite",
              "invites",
              "login",
              "logout",
              "mcp",
              "new",
              "onboarding",
              "openapi",
              "settings",
              "signup",
              "trpc",
              "v1",
              "webhooks"
            ]
          }
        }
      ],
      "maxLength": 63,
      "minLength": 2,
      "pattern": "^\\s*[a-zA-Z0-9][a-zA-Z0-9-]{1,62}\\s*$",
      "type": "string"
    }
  },
  "required": [
    "slug",
    "name"
  ],
  "title": "CreateWorkspaceInput",
  "type": "object"
} as const;

export const CREATE_WORKSPACE_RESPONSE_JSON_SCHEMA = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "properties": {
    "defaultConversationId": {
      "format": "uuid",
      "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
      "type": "string"
    },
    "participantId": {
      "format": "uuid",
      "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
      "type": "string"
    },
    "replayed": {
      "type": "boolean"
    },
    "workspaceId": {
      "format": "uuid",
      "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
      "type": "string"
    },
    "workspaceName": {
      "maxLength": 120,
      "minLength": 1,
      "pattern": "^\\s*\\S[\\s\\S]*$",
      "type": "string"
    },
    "workspaceSlug": {
      "maxLength": 63,
      "minLength": 2,
      "pattern": "^[a-z0-9][a-z0-9-]{1,62}$",
      "type": "string"
    }
  },
  "required": [
    "workspaceId",
    "workspaceSlug",
    "workspaceName",
    "participantId",
    "defaultConversationId",
    "replayed"
  ],
  "title": "CreateWorkspaceResponse",
  "type": "object"
} as const;

export const GET_CHANNEL_INSTRUCTIONS_RESPONSE_JSON_SCHEMA = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "properties": {
    "conversationId": {
      "format": "uuid",
      "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
      "type": "string"
    },
    "latest": {
      "anyOf": [
        {
          "additionalProperties": false,
          "properties": {
            "authorDisplayName": {
              "maxLength": 120,
              "minLength": 1,
              "pattern": "^\\s*\\S[\\s\\S]*$",
              "type": "string"
            },
            "authorParticipantId": {
              "format": "uuid",
              "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
              "type": "string"
            },
            "body": {
              "maxLength": 16000,
              "minLength": 1,
              "pattern": "^\\s*\\S[\\s\\S]*$",
              "type": "string"
            },
            "conversationId": {
              "format": "uuid",
              "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
              "type": "string"
            },
            "createdAt": {
              "format": "date-time",
              "type": "string"
            },
            "id": {
              "format": "uuid",
              "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
              "type": "string"
            },
            "version": {
              "maximum": 9007199254740991,
              "minimum": 1,
              "type": "integer"
            }
          },
          "required": [
            "id",
            "conversationId",
            "version",
            "body",
            "authorParticipantId",
            "authorDisplayName",
            "createdAt"
          ],
          "type": "object"
        },
        {
          "type": "null"
        }
      ]
    },
    "versions": {
      "items": {
        "additionalProperties": false,
        "properties": {
          "authorDisplayName": {
            "maxLength": 120,
            "minLength": 1,
            "pattern": "^\\s*\\S[\\s\\S]*$",
            "type": "string"
          },
          "authorParticipantId": {
            "format": "uuid",
            "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
            "type": "string"
          },
          "body": {
            "maxLength": 16000,
            "minLength": 1,
            "pattern": "^\\s*\\S[\\s\\S]*$",
            "type": "string"
          },
          "conversationId": {
            "format": "uuid",
            "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
            "type": "string"
          },
          "createdAt": {
            "format": "date-time",
            "type": "string"
          },
          "id": {
            "format": "uuid",
            "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
            "type": "string"
          },
          "version": {
            "maximum": 9007199254740991,
            "minimum": 1,
            "type": "integer"
          }
        },
        "required": [
          "id",
          "conversationId",
          "version",
          "body",
          "authorParticipantId",
          "authorDisplayName",
          "createdAt"
        ],
        "type": "object"
      },
      "type": "array"
    }
  },
  "required": [
    "conversationId",
    "latest",
    "versions"
  ],
  "title": "GetChannelInstructionsResponse",
  "type": "object"
} as const;
