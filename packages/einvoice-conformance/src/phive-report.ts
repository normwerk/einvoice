/**
 * Parser for the JSON output emitted by `docker/phive` (`PhiveCli.java`).
 */

export interface PhiveIssue {
  readonly id: string | null;
  readonly level: string;
  readonly location: string | null;
  readonly text: string;
}

export interface PhiveFileResult {
  readonly file: string;
  readonly vesid: string;
  readonly valid: boolean;
  readonly errors: readonly PhiveIssue[];
  readonly warnings: readonly PhiveIssue[];
}

export interface PhiveReport {
  readonly results: readonly PhiveFileResult[];
}

interface RawPhiveIssue {
  readonly id?: unknown;
  readonly level?: unknown;
  readonly location?: unknown;
  readonly text?: unknown;
}

interface RawPhiveFileResult {
  readonly file?: unknown;
  readonly vesid?: unknown;
  readonly valid?: unknown;
  readonly errors?: unknown;
  readonly warnings?: unknown;
}

function normalizeIssue(raw: RawPhiveIssue): PhiveIssue {
  return {
    id: typeof raw.id === "string" ? raw.id : null,
    level: typeof raw.level === "string" ? raw.level : "unknown",
    location: typeof raw.location === "string" ? raw.location : null,
    text: typeof raw.text === "string" ? raw.text : "",
  };
}

export function parsePhiveReport(stdout: string): PhiveReport {
  const jsonStart = stdout.indexOf("{");
  const jsonEnd = stdout.lastIndexOf("}");
  if (jsonStart < 0 || jsonEnd <= jsonStart) {
    throw new Error(`phive produced no JSON report. Output:\n${stdout}`);
  }
  const parsed = JSON.parse(stdout.slice(jsonStart, jsonEnd + 1)) as {
    readonly results?: unknown;
  };
  if (!Array.isArray(parsed.results)) {
    throw new Error("phive JSON report is missing 'results' array");
  }
  const results: PhiveFileResult[] = parsed.results.map((entry: RawPhiveFileResult) => ({
    file: typeof entry.file === "string" ? entry.file : "",
    vesid: typeof entry.vesid === "string" ? entry.vesid : "",
    valid: entry.valid === true,
    errors: Array.isArray(entry.errors)
      ? (entry.errors as RawPhiveIssue[]).map(normalizeIssue)
      : [],
    warnings: Array.isArray(entry.warnings)
      ? (entry.warnings as RawPhiveIssue[]).map(normalizeIssue)
      : [],
  }));
  return { results };
}

/**
 * Selects `"phive"` for Peppol BIS Billing 3.0 UBL documents (`CustomizationID` carries the
 * Peppol BIS Billing 3.0 URN) and `"kosit"` for XRechnung / CII documents.
 */
export function detectXmlValidator(xmlContent: string): "kosit" | "phive" {
  const match =
    /<(?:[a-zA-Z_][\w.-]*:)?CustomizationID\b[^>]*>([^<]*)<\/(?:[a-zA-Z_][\w.-]*:)?CustomizationID>/.exec(
      xmlContent,
    );
  const customizationId = match?.[1]?.trim() ?? "";
  if (customizationId.includes("urn:fdc:peppol.eu:2017:poacc:billing:3.0")) {
    return "phive";
  }
  return "kosit";
}
