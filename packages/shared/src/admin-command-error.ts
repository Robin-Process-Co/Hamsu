import { HttpException } from "@nestjs/common";

/** A refused Admin command, with the stable code of the D-161 contract. It never carries token content. */
export class AdminCommandError extends HttpException {
  constructor(
    readonly code: string,
    message: string,
    status: number,
  ) {
    super({ code, message }, status);
  }
}
