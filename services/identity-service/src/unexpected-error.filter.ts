import { Catch, type ArgumentsHost } from "@nestjs/common";
import type { BaseExceptionFilter } from "@nestjs/core";
import { ServiceErrorFilter } from "@hamsu/shared";

export { describeUnexpectedError } from "@hamsu/shared";

@Catch()
export class UnexpectedErrorFilter extends ServiceErrorFilter {
  constructor(adapter: ConstructorParameters<typeof BaseExceptionFilter>[0]) {
    super("identity-service", adapter);
  }

  catch(exception: any, host: ArgumentsHost): void {
    super.catch(exception, host);
  }
}
