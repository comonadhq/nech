export type WebMcpToolAnnotations =
  | {
      readonly readOnlyHint: true;
      readonly consequentialHint?: undefined;
      readonly untrustedContentHint: true;
    }
  | {
      readonly readOnlyHint?: undefined;
      readonly consequentialHint: true;
      readonly untrustedContentHint: true;
    };

export type WebMcpToolResult = Readonly<Record<string, unknown>>;

export interface WebMcpExecuteOptions {
  readonly signal?: AbortSignal | undefined;
}

export type WebMcpExecute = (
  input: Readonly<Record<string, unknown>>,
  options?: WebMcpExecuteOptions,
) => Promise<WebMcpToolResult>;

export interface WebMcpToolDefinition {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
  readonly annotations: WebMcpToolAnnotations;
  readonly execute: WebMcpExecute;
}

export interface WebMcpRegisterOptions {
  readonly signal?: AbortSignal | undefined;
}

export interface WebMcpModelContext {
  readonly registerTool: (
    tool: WebMcpToolDefinition,
    options?: WebMcpRegisterOptions,
  ) => void | Promise<void>;
  readonly unregisterTool?:
    ((name: string) => void | Promise<void>) | undefined;
}

export type WebMcpToolManagerAnnotations = WebMcpToolAnnotations & {
  readonly effectHint: "none" | "consequential";
  readonly outputTrustHint: "untrusted";
};

export interface WebMcpToolManagerTool {
  readonly name: string;
  readonly execute: WebMcpExecute;
  readonly signal: AbortSignal;
  readonly naturalLanguageProperties: {
    readonly title: string;
    readonly description: string;
    readonly inputSchema: Readonly<Record<string, unknown>>;
    readonly outputSchema: Readonly<Record<string, unknown>>;
    readonly annotations: WebMcpToolManagerAnnotations;
  };
}

export interface WebMcpToolManager {
  readonly registerTool: (
    tool: WebMcpToolManagerTool,
    options?: WebMcpRegisterOptions,
  ) => void | Promise<void>;
}

declare global {
  interface Window {
    readonly toolManager?: WebMcpToolManager | undefined;
  }

  interface Document {
    readonly modelContext?: WebMcpModelContext | undefined;
  }

  interface Navigator {
    readonly modelContext?: WebMcpModelContext | undefined;
  }
}

declare module "react" {
  interface FormHTMLAttributes<T> {
    toolname?: string | undefined;
    tooldescription?: string | undefined;
  }

  interface InputHTMLAttributes<T> {
    toolparamdescription?: string | undefined;
  }

  interface TextareaHTMLAttributes<T> {
    toolparamdescription?: string | undefined;
  }
}
