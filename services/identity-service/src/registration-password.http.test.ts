/**
 * HTTP-boundary password policy (§4.2) via ValidationPipe + DTO.
 * Complements service-layer enforcement in RegistrationService.setPassword.
 */
import { strict as assert } from "assert";
import { ValidationPipe, BadRequestException } from "@nestjs/common";
import { SetRegistrationPasswordDto } from "./dto/registration.dto";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";

async function run() {
  const weak = plainToInstance(SetRegistrationPasswordDto, {
    registrationRequestId: "00000000-0000-4000-8000-000000000001",
    password: "short",
  });
  const weakErrors = await validate(weak);
  assert.ok(weakErrors.length > 0, "weak password must fail DTO validation");

  const strong = plainToInstance(SetRegistrationPasswordDto, {
    registrationRequestId: "00000000-0000-4000-8000-000000000001",
    password: "Valid1!x",
  });
  const strongErrors = await validate(strong);
  assert.equal(strongErrors.length, 0, "strong password must pass DTO validation");

  // Nest ValidationPipe path (same whitelist/transform as main.ts)
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });
  await assert.rejects(
    () =>
      pipe.transform(
        { registrationRequestId: "00000000-0000-4000-8000-000000000001", password: "short" },
        { type: "body", metatype: SetRegistrationPasswordDto },
      ),
    (err: unknown) => err instanceof BadRequestException,
  );

  await pipe.transform(
    {
      registrationRequestId: "00000000-0000-4000-8000-000000000001",
      password: "Valid1!x",
    },
    { type: "body", metatype: SetRegistrationPasswordDto },
  );

  // eslint-disable-next-line no-console
  console.log("identity-service registration password HTTP/DTO (§4.2) tests passed");
}

run().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});
