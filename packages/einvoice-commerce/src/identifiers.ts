/**
 * T-068: Nordic national organisation, VAT, and GLN identifier format + check-digit validators.
 * Pure functions, zero I/O (ADR-001).
 */

function mod11WeightedSum(digits: string, weights: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i < weights.length; i++) {
    sum += Number(digits[i]) * (weights[i] as number);
  }
  return sum;
}

/**
 * Norwegian organisasjonsnummer (9 digits, Enhetsregisteret):
 * Mod-11 with weights [3, 2, 7, 6, 5, 4, 3, 2]; remainder 1 has no valid check digit.
 */
export function validateNoOrgNumber(value: string): boolean {
  const compact = value.replace(/\s+/g, "");
  if (!/^\d{9}$/.test(compact)) return false;
  const remainder = mod11WeightedSum(compact, [3, 2, 7, 6, 5, 4, 3, 2]) % 11;
  if (remainder === 1) return false;
  const check = remainder === 0 ? 0 : 11 - remainder;
  return Number(compact[8]) === check;
}

/** Norwegian MVA-nummer: `NO` + valid 9-digit orgnr + `MVA`. */
export function validateNoVatId(value: string): boolean {
  const compact = value.replace(/\s+/g, "").toUpperCase();
  const match = /^NO(\d{9})MVA$/.exec(compact);
  return match !== null && validateNoOrgNumber(match[1] as string);
}

/**
 * Danish CVR-nummer (8 digits, first digit 1–9):
 * Mod-11 with weights [2, 7, 6, 5, 4, 3, 2, 1]; total sum divisible by 11.
 */
export function validateDkCvr(value: string): boolean {
  const compact = value.replace(/\s+/g, "");
  if (!/^[1-9]\d{7}$/.test(compact)) return false;
  return mod11WeightedSum(compact, [2, 7, 6, 5, 4, 3, 2, 1]) % 11 === 0;
}

/** Danish VAT number (`SE`/`CVR`): `DK` + valid 8-digit CVR. */
export function validateDkVatId(value: string): boolean {
  const compact = value.replace(/\s+/g, "").toUpperCase();
  const match = /^DK([1-9]\d{7})$/.exec(compact);
  return match !== null && validateDkCvr(match[1] as string);
}

/** GS1 Global Location Number (GLN, 13 digits, GS1 Mod-10 check digit; EAS `0088`). */
export function validateGln(value: string): boolean {
  const compact = value.replace(/\s+/g, "");
  if (!/^\d{13}$/.test(compact)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    sum += Number(compact[i]) * (i % 2 === 1 ? 3 : 1);
  }
  const check = (10 - (sum % 10)) % 10;
  return Number(compact[12]) === check;
}

/**
 * Swedish organisationsnummer (10 digits, optional hyphen stripped):
 * Luhn Mod-10 across all 10 digits.
 */
export function validateSeOrgNumber(value: string): boolean {
  const compact = value.replace(/[\s-]/g, "");
  if (!/^\d{10}$/.test(compact)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const digit = Number(compact[i]);
    if (i % 2 === 0) {
      const doubled = digit * 2;
      sum += doubled >= 10 ? doubled - 9 : doubled;
    } else {
      sum += digit;
    }
  }
  return sum % 10 === 0;
}

/** Swedish momsregistreringsnummer: `SE` + valid 10-digit orgnr + `01`. */
export function validateSeVatId(value: string): boolean {
  const compact = value.replace(/[\s-]/g, "").toUpperCase();
  const match = /^SE(\d{10})01$/.exec(compact);
  return match !== null && validateSeOrgNumber(match[1] as string);
}

/**
 * Belgian KBO/BCE enterprise number (10 digits starting with `0` or `1`; EAS `0208`):
 * Mod-97 check: `97 - (Number(first8) % 97) === Number(last2)`.
 */
export function validateBeEnterpriseNumber(value: string): boolean {
  const compact = value.replace(/[\s.]/g, "");
  if (!/^[01]\d{9}$/.test(compact)) return false;
  const body = Number(compact.slice(0, 8));
  const check = Number(compact.slice(8));
  return 97 - (body % 97) === check;
}

/** Belgian VAT number: `BE` + valid 10-digit KBO/BCE enterprise number. */
export function validateBeVatId(value: string): boolean {
  const compact = value.replace(/[\s.]/g, "").toUpperCase();
  const match = /^BE([01]\d{9})$/.exec(compact);
  return match !== null && validateBeEnterpriseNumber(match[1] as string);
}

/** Dutch KvK-nummer (8 digits, syntax-only per KvK & PEPPOL-COMMON-R054; EAS `0106`). */
export function validateNlKvk(value: string): boolean {
  const compact = value.replace(/\s+/g, "");
  return /^\d{8}$/.test(compact);
}

/** Dutch Logius OIN (20 digits, per PEPPOL-COMMON-R055; EAS `0190`). */
export function validateNlOin(value: string): boolean {
  const compact = value.replace(/\s+/g, "");
  return /^\d{20}$/.test(compact);
}

/**
 * Dutch VAT number (`NL` + 9 digits + `B` + `01`–`99`):
 * satisfies either the 11-proef (corporate/RSIN `omzetbelastingnummer`) or
 * ISO 7064 Mod 97-10 with in-place letter substitution (`N=23, L=21, B=11`, sole-proprietor `btw-id`).
 */
export function validateNlVatId(value: string): boolean {
  const compact = value.replace(/[\s.]/g, "").toUpperCase();
  const match = /^NL(\d{9})B(0[1-9]|[1-9]\d)$/.exec(compact);
  if (match === null) return false;
  const digits9 = match[1] as string;
  const digits2 = match[2] as string;
  if (mod11WeightedSum(digits9, [9, 8, 7, 6, 5, 4, 3, 2, -1]) % 11 === 0) {
    return true;
  }
  return BigInt(`2321${digits9}11${digits2}`) % 97n === 1n;
}
