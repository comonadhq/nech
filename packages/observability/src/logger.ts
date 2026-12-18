type Fields = Readonly<Record<string, unknown>>;
interface LoggerOptions {
  service: string;
  sink: (line: string) => void;
  scrub: (value: unknown) => unknown;
  now?: () => Date;
}
export function createLogger(options: LoggerOptions, context: Fields = {}) {
  function level(level: string) {
    return (msg: string, fields: Fields = {}) =>
      options.sink(
        JSON.stringify(
          options.scrub({
            ts: (options.now?.() ?? new Date()).toISOString(),
            level,
            service: options.service,
            msg,
            ...context,
            fields,
          }),
        ),
      );
  }
  return {
    debug: level("debug"),
    info: level("info"),
    warn: level("warn"),
    error: level("error"),
    child: (fields: Fields) => createLogger(options, { ...context, ...fields }),
  };
}
