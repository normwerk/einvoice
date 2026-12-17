import type { EInvoiceProfileName } from "@normwerk/einvoice-commerce" with {
  "resolution-mode": "import",
};
import type { ZugferdProfileName } from "@normwerk/einvoice-pdfa" with {
  "resolution-mode": "import",
};

export function zugferdProfileOf(profile: EInvoiceProfileName): ZugferdProfileName {
  return profile === "XRECHNUNG" ? "XRECHNUNG" : "EN16931";
}

export type PdfNoticeCode = "PDF_FONT_NOT_EMBEDDED" | "PDF_ENCRYPTED";

export interface PdfNotice {
  readonly code: PdfNoticeCode;
  readonly fontName?: string;
}

export function describePdfNotice(notice: PdfNotice): string {
  return notice.code === "PDF_ENCRYPTED"
    ? "Issued as XML only: the PDF from basePdf is encrypted, which PDF/A does not allow."
    : `Issued as XML only: the PDF from basePdf uses the font ${notice.fontName ?? "(unnamed)"} ` +
        "without embedding it, and PDF/A requires every font embedded.";
}

export async function documentPdf(
  basePdfBytes: Uint8Array | undefined,
  xml: string,
  options: { readonly profile: ZugferdProfileName; readonly title: string },
): Promise<{ readonly pdfBytes: Uint8Array | undefined; readonly pdfNotice: PdfNotice | null }> {
  if (basePdfBytes === undefined) {
    return { pdfBytes: undefined, pdfNotice: null };
  }
  const pdfa = await import("@normwerk/einvoice-pdfa");
  const eligibility = await pdfa.checkPdfAEligibility(basePdfBytes);
  if (!eligibility.eligible) {
    return {
      pdfBytes: undefined,
      pdfNotice:
        eligibility.reason === "encrypted"
          ? { code: "PDF_ENCRYPTED" }
          : { code: "PDF_FONT_NOT_EMBEDDED", fontName: eligibility.fontName },
    };
  }
  const { pdfBytes } = await pdfa.embedInvoiceInPdfA3(basePdfBytes, xml, options);
  return { pdfBytes, pdfNotice: null };
}
