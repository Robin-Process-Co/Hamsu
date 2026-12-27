import { Catch, HttpException, IntrinsicException, type ArgumentsHost } from "@nestjs/common";
import { BaseExceptionFilter } from "@nestjs/core";
import { logError } from "./logging";

const NAME = /^[A-Za-z0-9_.-]{1,80}$/;
const name = (value: unknown) => (typeof value === "string" && NAME.test(value) ? value : undefined);

/**
 * What may be logged of an unexpected error. The message and the other fields are left out: PostgreSQL
 * puts the refused value into `detail`, and a failed request carries its address or its body.
 */
export function describeUnexpectedError(error: unknown): Record<string, unknown> {
  if (!(error instanceof Error)) return { errorName: typeof error };
  const e = error as Error & Record<string, unknown>;
  return {
    errorName: name(e.name),
    errorCode: name(e.code),
    causeCode: name((e.cause as Record<string, unknown> | undefined)?.code),
    constraint: name(e.constraint),
    table: name(e.table),
    // Source positions only. The first lines of a stack repeat the message.
    at: (e.stack ?? "").split("\n").filter((line) => /^\s+at .*:\d+:\d+\)?$/.test(line)).slice(0, 8).map((line) => line.trim()),
  };
}

/** Answers as the framework does, but logs only `describeUnexpectedError`; the framework prints every field. */
@Catch()
export class ServiceErrorFilter extends BaseExceptionFilter {
  constructor(private readonly service: string, adapter: ConstructorParameters<typeof BaseExceptionFilter>[0]) {
    super(adapter);
  }

  catch(exception: any, host: ArgumentsHost): void {
    if (exception instanceof HttpException) {
      super.catch(exception, host);
      return;
    }
    logError(this.service, "request_failed", describeUnexpectedError(exception));
    // The framework does not log an IntrinsicException. An error that has an HTTP status keeps its answer.
    const quiet: any = new IntrinsicException();
    if (this.isHttpError(exception)) {
      const { statusCode, message, expose } = exception as { statusCode: number; message: string; expose?: boolean };
      Object.assign(quiet, { statusCode, status: statusCode, message, expose: expose !== false });
    }
    super.catch(quiet, host);
  }
}
