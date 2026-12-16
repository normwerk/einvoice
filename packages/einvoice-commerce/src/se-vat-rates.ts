/**
 * T-067: Sweden's VAT rates under Mervärdesskattelag (2023:200) and the temporary food VAT reduction
 * under SFS 2026:118 (9 kap. 19 § ML, 2026-04-01 through 2027-12-31).
 */
import type { IsoDate } from "@normwerk/einvoice-model";

export interface SwedishNormQuote {
  readonly kind: "standard" | "reduced" | "low";
  readonly norm: string;
  readonly text: string;
}

export interface SwedishVatRatePeriod {
  readonly from: IsoDate;
  readonly to?: IsoDate;
  readonly standard: string;
  readonly reduced: string;
  readonly low: string;
  /** Rate applicable to food (livsmedel): 12% under 9 kap. 3 § ML, 6% under temporary 9 kap. 19 § ML. */
  readonly foodRate: string;
  readonly quotes: readonly SwedishNormQuote[];
  readonly sfs: string;
}

const PERMANENT_QUOTES: readonly SwedishNormQuote[] = [
  {
    kind: "standard",
    norm: "9 kap. 2 § ML (2023:200)",
    text: "Skatt tas ut med 25 procent av beskattningsunderlaget om inte annat följer av 3–18 §§.",
  },
  {
    kind: "reduced",
    norm: "9 kap. 3–7 §§ ML (2023:200)",
    text: "Skatt tas ut med 12 procent av beskattningsunderlaget för omsättning m.m. av livsmedel och restaurang- och cateringtjänster.",
  },
  {
    kind: "low",
    norm: "9 kap. 8–18 §§ ML (2023:200)",
    text: "Skatt tas ut med 6 procent av beskattningsunderlaget för bl.a. böcker, tidningar, persontransporter och vissa kulturella tjänster.",
  },
];

export const SE_VAT_RATE_PERIODS: readonly SwedishVatRatePeriod[] = [
  {
    from: "2023-07-01",
    to: "2026-03-31",
    standard: "25",
    reduced: "12",
    low: "6",
    foodRate: "12",
    quotes: PERMANENT_QUOTES,
    sfs: "Mervärdesskattelag (2023:200), in force 2023-07-01",
  },
  {
    from: "2026-04-01",
    to: "2027-12-31",
    standard: "25",
    reduced: "12",
    low: "6",
    foodRate: "6",
    quotes: [
      PERMANENT_QUOTES[0] as SwedishNormQuote,
      {
        kind: "reduced",
        norm: "9 kap. 4–7 §§ ML (2023:200)",
        text: "Skatt tas ut med 12 procent av beskattningsunderlaget för restaurang- och cateringtjänster samt vissa andra tjänster.",
      },
      {
        kind: "low",
        norm: "9 kap. 8–19 §§ ML (SFS 2026:118)",
        text: "Tillfällig nedsättning av mervärdesskatten på livsmedel (9 kap. 19 §) till 6 procent från 1 april 2026 till och med 31 december 2027.",
      },
    ],
    sfs: "SFS 2026:118 (9 kap. 19 § ML, temporary food VAT reduction 2026-04-01 to 2027-12-31)",
  },
  {
    from: "2028-01-01",
    standard: "25",
    reduced: "12",
    low: "6",
    foodRate: "12",
    quotes: PERMANENT_QUOTES,
    sfs: "SFS 2026:118 temporary 9 kap. 19 § expires 2027-12-31; food returns to 9 kap. 3 § (12%)",
  },
];

/** First day covered by the ML (2023:200) rate table. */
export const SE_VAT_RATES_FROM: IsoDate = "2023-07-01";

/** Returns the Swedish VAT rate period in force on `date` (`YYYY-MM-DD`), or `undefined` before 2023-07-01. */
export function swedishVatRatesOn(date: IsoDate): SwedishVatRatePeriod | undefined {
  return SE_VAT_RATE_PERIODS.find(
    (period) => period.from <= date && (period.to === undefined || date <= period.to),
  );
}
