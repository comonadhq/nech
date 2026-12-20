export interface WebMcpToolAnnotations {
  readonly readOnlyHint?: boolean | undefined;
  readonly untrustedContentHint?: boolean | undefined;
  readonly consequentialHint?: boolean | undefined;
  readonly destructiveHint?: boolean | undefined;
  readonly idempotentHint?: boolean | undefined;
}

export interface WebMcpToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
  readonly annotations?: WebMcpToolAnnotations | undefined;
  readonly execute: (
    input: Readonly<Record<string, unknown>>,
  ) => Promise<unknown>;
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

declare global {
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
