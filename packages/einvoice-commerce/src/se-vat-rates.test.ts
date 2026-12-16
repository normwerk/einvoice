import { describe, expect, it } from "vitest";
import { SE_VAT_RATES_FROM, SE_VAT_RATE_PERIODS, swedishVatRatesOn } from "./se-vat-rates.js";

describe("SE VAT rate periods (ML 2023:200 + SFS 2026:118)", () => {
  it("covers 2023-07-01 onward continuously and reflects SFS 2026:118 temporary food VAT reduction", () => {
    expect(swedishVatRatesOn("2023-06-30")).toBeUndefined();
    expect(SE_VAT_RATES_FROM).toBe("2023-07-01");

    const pre = swedishVatRatesOn("2026-03-31");
    expect(pre).toMatchObject({ standard: "25", reduced: "12", low: "6", foodRate: "12" });

    const during = swedishVatRatesOn("2026-04-01");
    expect(during).toMatchObject({ standard: "25", reduced: "12", low: "6", foodRate: "6" });

    const endDuring = swedishVatRatesOn("2027-12-31");
    expect(endDuring).toMatchObject({ standard: "25", reduced: "12", low: "6", foodRate: "6" });

    const post = swedishVatRatesOn("2028-01-01");
    expect(post).toMatchObject({ standard: "25", reduced: "12", low: "6", foodRate: "12" });
  });

  it("cites ML 2023:200 and SFS 2026:118 on every period", () => {
    expect(SE_VAT_RATE_PERIODS).toHaveLength(3);
    for (const period of SE_VAT_RATE_PERIODS) {
      expect(period.quotes.length).toBe(3);
      expect(period.sfs.length).toBeGreaterThan(0);
    }
  });
});
