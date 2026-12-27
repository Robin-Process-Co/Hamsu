import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Query, Req, Res } from "@nestjs/common";
import { ApiCookieAuth, ApiHeader, ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Request, Response } from "express";
import { publicCatalog } from "../catalog/catalog";
import {
  getCompliance, listDocuments, readDownload, removeDocument, requestDownload, saveCompliance, uploadDocument,
  type Content, type DocumentKind,
} from "../documents/documents";
import { badRequest, requireUuid } from "../infra/errors";
import { requireLeaving, requireOrganizer, requireParticipant, requireParty, requireViewer } from "../infra/identity";
import { ErrorDto } from "./dto";

type HeaderBag = Record<string, string | string[] | undefined>;
const one = (headers: HeaderBag, name: string) => {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
};

const UPLOAD_TYPES = ["application/pdf", "image/jpeg", "image/png"];
/**
 * Transport ceiling for one upload body: 12 MiB, the same as the public edge and Kong route
 * for this endpoint (D-156 item 3). It only bounds memory, since the raw parser holds the
 * body in memory. The business limit is the published `documents.max_file_bytes` (D-148,
 * D-156: 10,485,760 bytes), checked in the domain on the received bytes.
 */
export const TRANSPORT_LIMIT_BYTES = 12 * 1024 * 1024;

/** Reads the three accepted file types as raw bytes; every other body keeps the JSON parser. */
export function useUploadParser(app: NestExpressApplication): void {
  app.useBodyParser("raw", { type: UPLOAD_TYPES, limit: TRANSPORT_LIMIT_BYTES });
}

function headerText(headers: HeaderBag, name: string): string | null {
  const raw = one(headers, name);
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    throw badRequest("VALIDATION_FAILED", `${name} must be percent-encoded UTF-8`);
  }
}

/** Headers that keep a served file a download: never rendered, sniffed, cached or scripted. */
export function sendContent(res: Response, file: Content): void {
  const fallback = file.filename.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 100) || "document";
  res.status(200).set({
    "Content-Type": file.contentType,
    "Content-Length": String(file.bytes.length),
    "Content-Disposition": `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  res.end(file.bytes);
}

@ApiTags("catalog")
@ApiCookieAuth()
@Controller("api/v1/opportunities/catalog")
export class MarketCatalogController {
  @Get()
  @ApiOperation({
    summary: "Active product catalog with each category's published specification template (D-146)",
    description: "Categories, products, units, packaging types and delivery bases an organizer can choose from.",
  })
  async catalog(@Headers() headers: HeaderBag) {
    await requireViewer(headers);
    return publicCatalog();
  }
}

@ApiTags("documents")
@ApiCookieAuth()
@Controller("api/v1/opportunities")
export class OpportunityDocumentsController {
  @Get("documents/:documentId/content")
  @ApiOperation({
    summary: "Serve a signed download URL (D-148)",
    description: "The session, the signature, the expiry and the authorization are all checked. Sent as an attachment.",
  })
  @ApiResponse({ status: 403, type: ErrorDto, description: "DOWNLOAD_LINK_INVALID or DOWNLOAD_LINK_EXPIRED" })
  async content(
    @Headers() headers: HeaderBag,
    @Param("documentId") documentId: string,
    @Query("expires") expires: string,
    @Query("signature") signature: string,
    @Res() res: Response,
  ) {
    const { actor } = await requireParty(headers);
    sendContent(res, await readDownload(actor, requireUuid(documentId, "documentId"), expires, signature));
  }

  @Post("documents/:documentId/download")
  @HttpCode(200)
  @ApiOperation({ summary: "Request a short-lived signed download URL; the request is audited (D-148)" })
  @ApiResponse({ status: 409, type: ErrorDto, description: "DOCUMENT_QUARANTINED" })
  async download(@Headers() headers: HeaderBag, @Param("documentId") documentId: string) {
    const { actor } = await requireParty(headers);
    return requestDownload(actor, requireUuid(documentId, "documentId"));
  }

  @Delete("documents/:documentId")
  @ApiOperation({ summary: "Detach a document the caller uploaded (draft, or offer evidence while offers are open)" })
  async remove(@Headers() headers: HeaderBag, @Param("documentId") documentId: string) {
    const actor = await requireLeaving(headers);
    return removeDocument(actor, requireUuid(documentId, "documentId"));
  }

  @Get(":id/documents")
  @ApiOperation({ summary: "Documents of an opportunity the caller may see" })
  async list(@Headers() headers: HeaderBag, @Param("id") id: string) {
    const { viewer } = await requireViewer(headers);
    return listDocuments(requireUuid(id, "id"), viewer.partyId);
  }

  @Post(":id/documents")
  @ApiOperation({
    summary: "Upload one PDF, JPG or PNG; it is quarantined until scanned (D-148)",
    description:
      "The body is the file itself. `kind=opportunity` (organizer, draft only) or `kind=offer` (participant evidence " +
      "for a requested document). Content type, extension and file signature must agree.",
  })
  @ApiHeader({ name: "Content-Type", required: true, description: "application/pdf, image/jpeg or image/png" })
  @ApiHeader({ name: "X-Filename", required: true, description: "Percent-encoded UTF-8 file name" })
  @ApiHeader({ name: "X-Document-Title", required: false, description: "Percent-encoded UTF-8 title" })
  @ApiResponse({ status: 422, type: ErrorDto, description: "DOCUMENT_TYPE_NOT_ALLOWED, DOCUMENT_TOO_LARGE, DOCUMENT_TOTAL_TOO_LARGE" })
  @ApiResponse({ status: 503, type: ErrorDto, description: "DOCUMENT_STORAGE_UNAVAILABLE" })
  async upload(
    @Headers() headers: HeaderBag,
    @Param("id") id: string,
    @Query("kind") kind: string,
    @Query("requirementKey") requirementKey: string | undefined,
    @Req() req: Request,
  ) {
    if (kind !== "opportunity" && kind !== "offer") throw badRequest("VALIDATION_FAILED", "kind must be opportunity or offer", { field: "kind" });
    const actor = kind === "opportunity" ? await requireOrganizer(headers) : await requireParticipant(headers);
    if (!Buffer.isBuffer(req.body)) {
      throw badRequest("VALIDATION_FAILED", "Send the file as the request body with its content type", { field: "file" });
    }
    return uploadDocument(actor, requireUuid(id, "id"), kind as DocumentKind, {
      filename: headerText(headers, "x-filename") ?? "",
      declaredType: one(headers, "content-type") ?? "",
      bytes: req.body,
      requirementKey: requirementKey || null,
      title: headerText(headers, "x-document-title"),
    });
  }

  @Get(":id/compliance")
  @ApiOperation({ summary: "The participant's declarations and requested documents for this opportunity (D-146, D-148)" })
  async compliance(@Headers() headers: HeaderBag, @Param("id") id: string) {
    const { viewer } = await requireViewer(headers);
    return getCompliance(requireUuid(id, "id"), viewer.partyId);
  }

  @Put(":id/compliance")
  @ApiOperation({ summary: "Save the participant's declarations against the participant requirements" })
  @ApiResponse({ status: 422, type: ErrorDto, description: "DECLARATION_INVALID" })
  async saveCompliance(@Headers() headers: HeaderBag, @Param("id") id: string, @Body() body: { declared?: unknown }) {
    const actor = await requireParticipant(headers);
    return saveCompliance(actor, requireUuid(id, "id"), body?.declared);
  }
}
