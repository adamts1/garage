/**
 * The tax number of a customer: a ת״ז, a ע.מ. or a ח.פ.
 * All three have nine digits, and the last digit is a check digit.
 * An עוסק מורשה who is a person uses the ת״ז as the ע.מ.
 * Thus the number alone does not tell a business from a private person.
 */

const TAX_ID_LENGTH = 9;

/**
 * Some people write a short number without its leading zeros.
 * Thus we accept fewer digits and add the zeros back.
 */
const TAX_ID_MIN_LENGTH = 5;

/**
 * Returns the nine-digit number, or null when the text is not a valid number.
 * The tax authority refuses an invalid number.
 * Thus we do not send one, and the document goes out without it.
 */
export function validTaxId(raw: string | null | undefined): string | null {
  const digits: string = (raw ?? '').replace(/[\s-]/g, '');
  const isOnlyDigits: boolean = /^\d+$/.test(digits);
  if (!isOnlyDigits || digits.length < TAX_ID_MIN_LENGTH || digits.length > TAX_ID_LENGTH) {
    return null;
  }

  const padded: string = digits.padStart(TAX_ID_LENGTH, '0');
  if (/^0+$/.test(padded) || !hasValidCheckDigit(padded)) {
    return null;
  }

  return padded;
}

/**
 * The Israeli check: multiply the digits by 1 and 2 in turn.
 * Add the digits of each product. The total divides by 10.
 */
function hasValidCheckDigit(nineDigits: string): boolean {
  let total = 0;
  for (let index = 0; index < nineDigits.length; index++) {
    const product: number = Number(nineDigits[index]) * ((index % 2) + 1);
    total += product > 9 ? product - 9 : product;
  }

  return total % 10 === 0;
}
