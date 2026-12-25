import type { Result } from "@nech/auth";
import type postgres from "postgres";
import type { Sql, TransactionSql } from "postgres";

const FIRST_TYPE_THAT_IS_NOT_BUILT_IN = 16_384;
const DEFAULT_LIMIT = 1_000;
const CAN_CHANGE_THE_MEANING_OF_A_NAME =
  /search_path|pg_temp|\btemp(?:orary)?\b|\bset\s+(?:local\s+|session\s+)?schema\b|\bset_config\s*\(\s*\$/iu;

export type KnownTypesEvent = "known" | "new" | "forgotten";

export type StatementTimer = () => () => void;

export interface KnownParameterTypesOptions {
  readonly limit?: number;
  readonly onStatement?: StatementTimer | undefined;
  readonly onEvent?: ((event: KnownTypesEvent) => void) | undefined;
}

type Values = postgres.ParameterOrJSON<never>[];

export function parseKnownParameterTypesSwitch(
  value: string | undefined,
): Result<boolean, string> {
  switch (value?.trim().toLowerCase() ?? "") {
    case "":
    case "on":
      return { ok: true, value: true };
    case "off":
      return { ok: true, value: false };
    default:
      return {
        ok: false,
        error: "NECH_KNOWN_PARAMETER_TYPES must be on or off",
      };
  }
}

export function withKnownParameterTypes(
  client: Sql,
  {
    limit = DEFAULT_LIMIT,
    onEvent,
    onStatement,
  }: KnownParameterTypesOptions = {},
): Sql {
  const typesByText = new Map<string, readonly number[]>();

  function remember(text: string, types: readonly number[]): void {
    if (
      types.some(
        (type) => type === 0 || type >= FIRST_TYPE_THAT_IS_NOT_BUILT_IN,
      )
    )
      return;
    typesByText.delete(text);
    typesByText.set(text, types);
    const longestUnused = typesByText.keys().next();
    if (typesByText.size > limit && longestUnused.done !== true)
      typesByText.delete(longestUnused.value);
  }

  function wrap<T extends Sql | TransactionSql>(
    runner: T,
    names: { areFixed: boolean },
  ): T {
    function unsafe(
      text: string,
      values: Values = [],
      options?: postgres.UnsafeQueryOptions,
    ) {
      if (CAN_CHANGE_THE_MEANING_OF_A_NAME.test(text)) names.areFixed = false;
      const ended = onStatement?.();
      if (values.length === 0) {
        const plain = runner.unsafe(text, values, options);
        void plain.then(
          () => ended?.(),
          () => ended?.(),
        );
        return plain;
      }

      const types = names.areFixed ? typesByText.get(text) : undefined;
      if (types?.length !== values.length) {
        onEvent?.("new");
        const asked = runner.unsafe(text, values, options);
        void asked.then(
          (result) => {
            ended?.();
            if (names.areFixed) remember(text, result.statement.types);
          },
          () => ended?.(),
        );
        return asked;
      }

      onEvent?.("known");
      remember(text, types);
      const typed = runner.unsafe(
        text,
        values.map((value, index) => runner.typed(value, types[index] ?? 0)),
        options,
      );
      void typed.then(
        () => ended?.(),
        () => {
          ended?.();
          if (typesByText.delete(text)) onEvent?.("forgotten");
        },
      );
      return typed;
    }

    const namesInside = () =>
      runner === client ? { areFixed: names.areFixed } : names;

    return new Proxy(runner, {
      get(target, key) {
        if (key === "unsafe") return unsafe;
        const member: unknown = Reflect.get(target, key);
        if (
          (key === "begin" || key === "savepoint") &&
          typeof member === "function"
        )
          return (...args: readonly unknown[]) =>
            Reflect.apply(
              member,
              target,
              args.map((arg) =>
                typeof arg === "function"
                  ? (tx: TransactionSql) => arg(wrap(tx, namesInside()))
                  : arg,
              ),
            );
        return member;
      },
    });
  }

  return wrap(client, { areFixed: true });
}
