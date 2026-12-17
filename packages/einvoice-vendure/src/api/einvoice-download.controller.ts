import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Res,
} from "@nestjs/common";
import {
  Allow,
  ConfigService,
  Ctx,
  ForbiddenError,
  Permission,
  RequestContext,
} from "@vendure/core";
import type { Response } from "express";
import { EinvoiceService } from "../einvoice.service.js";
import { decodeEntityId } from "../id-utils.js";

@Controller("einvoice-admin")
export class EinvoiceDownloadController {
  constructor(
    private readonly einvoiceService: EinvoiceService,
    private readonly configService: ConfigService,
  ) {}

  @Get("documents/:id/:artifact")
  @Allow(Permission.ReadOrder)
  async downloadDocument(
    @Ctx() ctx: RequestContext,
    @Param("id") id: string,
    @Param("artifact") artifact: string,
    @Res() res: Response,
  ): Promise<void> {
    // Vendure's AuthGuard skips apiType checks on REST routes; block Shop-created sessions here.
    if (ctx.session?.apiType !== "admin") {
      throw new ForbiddenError();
    }
    if (artifact !== "xml" && artifact !== "pdf") {
      throw new BadRequestException('Artifact must be "xml" or "pdf".');
    }

    const decodedId = decodeEntityId(this.configService, id);
    const doc = await this.einvoiceService.getDocumentById(ctx, decodedId);
    if (doc === null) {
      throw new NotFoundException(`E-invoice document ${id} not found.`);
    }
    if (artifact === "pdf" && doc.pdfStorageKey === null) {
      throw new NotFoundException(`E-invoice document ${id} has no PDF artifact.`);
    }

    const { bytes, filename, contentType } = await this.einvoiceService.readArtifact(doc, artifact);
    const safeFilename = filename.replace(/[^a-zA-Z0-9._-]/g, "_");
    res.setHeader("Content-Type", contentType);
    res.setHeader("Content-Disposition", `attachment; filename="${safeFilename}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    res.status(200).send(bytes);
  }
}
