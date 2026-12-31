import type { AgentPresetSlug } from "@nech/contracts";
import type { AgentGuideCodeSample, AgentGuideStep } from "../lib/agent-guides";
import type { PublicPath } from "./public-paths";

export type IsoDate = `${number}-${number}-${number}`;

export interface Row {
  readonly term: string;
  readonly detail: string;
  readonly facts?: readonly string[];
}

export interface Source {
  readonly mark: string;
  readonly text: string;
}

export interface Change {
  readonly id: string;
  readonly label: "New" | "Better" | "Fixed";
  readonly title: string;
  readonly text: string;
  readonly points?: readonly [string] | readonly [string, string];
  readonly pullRequest: number;
}

export interface ChangeDay {
  readonly date: IsoDate;
  readonly changes: readonly Change[];
}

export interface ParameterSchema {
  readonly type?: string;
  readonly format?: string;
  readonly pattern?: string;
  readonly enum?: readonly string[];
  readonly items?: ParameterSchema;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly minLength?: number;
  readonly maxLength?: number;
}

interface RouteParameter {
  readonly name: string;
  readonly in: string;
  readonly required: boolean;
  readonly description?: string;
  readonly schema: ParameterSchema;
}

export interface RouteOperation {
  readonly operationId: string;
  readonly "x-nech-mcp-tool"?: string;
  readonly parameters?: readonly RouteParameter[];
  readonly requestBody?: { readonly content: Readonly<Record<string, object>> };
  readonly responses: Readonly<Record<string, object>>;
}

export interface ReferenceEntry {
  readonly id: string;
  readonly name: string;
  readonly method?: "DELETE" | "GET" | "PATCH" | "POST" | "PUT";
  readonly access: string;
  readonly route?: string | undefined;
  readonly summary: string;
  readonly schema:
    | { readonly kind: "page"; readonly path: PublicPath }
    | {
        readonly kind: "inline";
        readonly value: object;
        readonly leftToOpenApi: readonly string[];
      }
    | {
        readonly kind: "operation";
        readonly value: RouteOperation;
        readonly leftToOpenApi: readonly string[];
      };
}

export type Block =
  | { readonly kind: "prose"; readonly markdown: string }
  | ({ readonly kind: "code" } & AgentGuideCodeSample)
  | { readonly kind: "rows"; readonly rows: readonly Row[] }
  | {
      readonly kind: "pages";
      readonly look: "rows" | "tiles";
      readonly paths: readonly PublicPath[];
    }
  | {
      readonly kind: "steps";
      readonly agent: AgentPresetSlug;
      readonly steps: readonly AgentGuideStep[];
    }
  | { readonly kind: "recipes" }
  | { readonly kind: "sources"; readonly sources: readonly Source[] }
  | { readonly kind: "changelog"; readonly days: readonly ChangeDay[] }
  | {
      readonly kind: "reference";
      readonly markdown: "index" | "full";
      readonly entries: readonly ReferenceEntry[];
    };

type Family =
  | { readonly family: "home" }
  | { readonly family: "about" }
  | { readonly family: "support" }
  | { readonly family: "legal" }
  | { readonly family: "changelog" }
  | { readonly family: "hub" }
  | {
      readonly family: "post";
      readonly published: IsoDate;
      readonly topic: string;
      readonly answer?: string;
    }
  | { readonly family: "comparison"; readonly checked: IsoDate }
  | { readonly family: "docs" }
  | {
      readonly family: "guide";
      readonly agent: AgentPresetSlug;
      readonly category: string;
    }
  | { readonly family: "reference" };

export type PublicDocument = Family & {
  readonly label: string;
  readonly title: string;
  readonly metaTitle: string;
  readonly description: string;
  readonly summary?: string;
  readonly lead?: string;
  readonly facts?: readonly string[];
  readonly headingIds?: Readonly<Record<string, string>>;
  readonly blocks: readonly Block[];
};
