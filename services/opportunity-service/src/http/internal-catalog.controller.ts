import { Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Put, Query, Res } from "@nestjs/common";
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import {
  adminCatalog, adminCategory, auditTrail, createCategory, createListEntry, createProduct, duplicateProducts, isListName, publishTemplate,
  saveTemplateDraft, updateCategory, updateListEntry, updateProduct, type Operator,
} from "../catalog/catalog";
import { adminContent, adminListDocuments, reviewDocument } from "../documents/documents";
import { headerValue as one, type HeaderBag } from "@hamsu/shared";
import { authorizeCommand, type CommandKind } from "../infra/admin-command";
import { badRequest, notFound, requireUuid } from "../infra/errors";
import { sendContent } from "./documents.controller";


async function authorize(headers: HeaderBag, command: string, kind: CommandKind): Promise<Operator> {
  const { operatorId } = await authorizeCommand(headers, command, kind);
  return { id: operatorId, correlationId: one(headers, "x-request-id") ?? null };
}

function object(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw badRequest("VALIDATION_FAILED", "A JSON object is required");
  return body as Record<string, unknown>;
}

function list(name: string) {
  if (!isListName(name)) throw notFound("Unknown catalog list");
  return name;
}

/**
 * Internal Admin commands for the product catalog (Decision D-146). Not a Kong route.
 *
 * Commands: `catalog.read`, `catalog.manage`, `catalog.publish_template`. None has an
 * approved permission key in rbac.md §15 yet, so every route is refused until the owner
 * records one (Decision D-124).
 */
@ApiTags("internal-marketplace")
@ApiBearerAuth("bearer")
@ApiHeader({ name: "x-admin-operator-token", required: true, description: "Operator token from the Admin backend (D-161)" })
@ApiHeader({ name: "x-admin-permission", required: true })
@Controller("internal/marketplace/catalog")
export class InternalCatalogController {
  @Get()
  @ApiOperation({ summary: "Whole catalog, inactive entries included (fail-closed: permission key OPEN)" })
  async catalog(@Headers() headers: HeaderBag) {
    await authorize(headers, "catalog.read", "read");
    return adminCatalog();
  }

  @Get("products/duplicates")
  @ApiOperation({ summary: "Products that exist more than once under D-234, for investigation; nothing is changed (same read permission as the catalog)" })
  async duplicates(@Headers() headers: HeaderBag) {
    await authorize(headers, "catalog.read", "read");
    return { groups: await duplicateProducts() };
  }

  @Get("audit")
  @ApiOperation({ summary: "Catalog audit history (fail-closed: permission key OPEN)" })
  async audit(
    @Headers() headers: HeaderBag,
    @Query("entityType") entityType?: string,
    @Query("entityId") entityId?: string,
    @Query("limit") limit?: string,
  ) {
    await authorize(headers, "catalog.read", "read");
    return auditTrail({ entityType, entityId, limit });
  }

  @Post("categories")
  @ApiOperation({ summary: "Create a category (fail-closed: permission key OPEN)" })
  async createCategory(@Headers() headers: HeaderBag, @Body() body: unknown) {
    return createCategory(await authorize(headers, "catalog.manage", "sensitive"), object(body));
  }

  @Get("categories/:id")
  @ApiOperation({ summary: "Category with its products and every template version (fail-closed: permission key OPEN)" })
  async category(@Headers() headers: HeaderBag, @Param("id") id: string) {
    await authorize(headers, "catalog.read", "read");
    return adminCategory(requireUuid(id, "id"));
  }

  @Patch("categories/:id")
  @ApiOperation({ summary: "Edit, move, activate or deactivate a category; `rowVersion` required" })
  async updateCategory(@Headers() headers: HeaderBag, @Param("id") id: string, @Body() body: unknown) {
    return updateCategory(await authorize(headers, "catalog.manage", "sensitive"), requireUuid(id, "id"), object(body));
  }

  @Put("categories/:id/template")
  @ApiOperation({
    summary: "Save the category's draft template: units, packaging, attributes and document requirements",
    description: "Opens the next version when there is no draft. The published version is never edited.",
  })
  async saveTemplate(@Headers() headers: HeaderBag, @Param("id") id: string, @Body() body: unknown) {
    return saveTemplateDraft(await authorize(headers, "catalog.manage", "sensitive"), requireUuid(id, "id"), object(body));
  }

  @Post("categories/:id/template/publish")
  @HttpCode(200)
  @ApiOperation({ summary: "Publish the draft template; opportunities already submitted keep their bound version" })
  async publish(@Headers() headers: HeaderBag, @Param("id") id: string, @Body() body: unknown) {
    return publishTemplate(await authorize(headers, "catalog.publish_template", "sensitive"), requireUuid(id, "id"), object(body));
  }

  @Post("products")
  @ApiOperation({ summary: "Create a product or commercial grade", description: "409 PRODUCT_ALREADY_EXISTS when the category already holds a product with the same grade, standard reference and name in either language (D-234); details name the existing productId and whether it is active." })
  async createProduct(@Headers() headers: HeaderBag, @Body() body: unknown) {
    return createProduct(await authorize(headers, "catalog.manage", "sensitive"), object(body));
  }

  @Patch("products/:id")
  @ApiOperation({ summary: "Edit, activate or deactivate a product; `rowVersion` required" })
  async updateProduct(@Headers() headers: HeaderBag, @Param("id") id: string, @Body() body: unknown) {
    return updateProduct(await authorize(headers, "catalog.manage", "sensitive"), requireUuid(id, "id"), object(body));
  }

  @Post("lists/:list")
  @ApiOperation({ summary: "Add a unit, packaging type or delivery basis (`units`, `packaging`, `delivery-bases`)" })
  async createEntry(@Headers() headers: HeaderBag, @Param("list") name: string, @Body() body: unknown) {
    return createListEntry(await authorize(headers, "catalog.manage", "sensitive"), list(name), object(body));
  }

  @Patch("lists/:list")
  @ApiOperation({ summary: "Relabel, activate or deactivate an entry; `code` and `rowVersion` in the body" })
  async updateEntry(@Headers() headers: HeaderBag, @Param("list") name: string, @Body() body: unknown) {
    const input = object(body);
    if (typeof input.code !== "string" || !input.code) throw badRequest("VALIDATION_FAILED", "code is required", { field: "code" });
    return updateListEntry(await authorize(headers, "catalog.manage", "sensitive"), list(name), input.code, input);
  }
}

/**
 * Internal Admin commands for the review of organizer documents (Decision D-148). Command
 * `document.review` needs `opportunity_document:review` (Decision D-149).
 */
@ApiTags("internal-marketplace")
@ApiBearerAuth("bearer")
@ApiHeader({ name: "x-admin-operator-token", required: true, description: "Operator token from the Admin backend (D-161)" })
@ApiHeader({ name: "x-admin-permission", required: true })
@Controller("internal/marketplace/documents")
export class InternalDocumentsController {
  @Get()
  @ApiOperation({ summary: "Organizer documents of one opportunity with scan and review status" })
  async list(@Headers() headers: HeaderBag, @Query("opportunityId") opportunityId: string) {
    await authorize(headers, "document.review", "read");
    return adminListDocuments(requireUuid(opportunityId, "opportunityId"));
  }

  @Get(":id/content")
  @ApiOperation({ summary: "File content for a reviewer; audited, clean files only" })
  async content(@Headers() headers: HeaderBag, @Param("id") id: string, @Res() res: Response) {
    const operator = await authorize(headers, "document.review", "sensitive");
    sendContent(res, await adminContent(operator.id, requireUuid(id, "id"), operator.correlationId));
  }

  @Post(":id/review")
  @HttpCode(200)
  @ApiOperation({ summary: "Approve or reject a document's content before publication (anonymity, D-113)" })
  async review(@Headers() headers: HeaderBag, @Param("id") id: string, @Body() body: unknown) {
    const operator = await authorize(headers, "document.review", "sensitive");
    const input = object(body);
    return reviewDocument(operator.id, requireUuid(id, "id"), input.decision, input.reason);
  }
}
