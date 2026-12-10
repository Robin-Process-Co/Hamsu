import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { HealthModule } from '@hamsu/shared';

@Module({
  imports: [HealthModule.forRoot('audit-service', [])],
})
class AppModule {}

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: ['error', 'warn', 'log'] });
  const port = Number(process.env.PORT || 3006);
  await app.listen(port, '0.0.0.0');
  console.log(JSON.stringify({ service: 'audit-service', port, event: 'listening' }));
}
bootstrap();
