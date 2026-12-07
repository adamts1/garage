/* Printing on the phone, through the system print dialog. */

import * as Print from 'expo-print';
import { Platform } from 'react-native';
import { PRINT_PAGE_PX } from '@garage/shared';

/**
 * iOS rejects when the user closes the print dialog without printing.
 * That is a choice of the user, not a failure. Android resolves in the same case.
 *
 * The module gives only a message, not a code. Thus the check reads the message.
 */
export const isPrintCancelled = (error: unknown): boolean =>
  /did not complete|cancel/i.test(error instanceof Error ? error.message : String(error));

/**
 * Opens the print dialog for one HTML document.
 * The function throws only for a real failure, not when the user closes the dialog.
 *
 * On iOS the page size is given explicitly, because expo-print ignores the @page rule.
 * See PRINT_PAGE_PX. Android obeys @page, thus it gets no size.
 */
export async function printHtml(html: string): Promise<void> {
  try {
    await Print.printAsync({
      ...(Platform.OS === 'ios' ? PRINT_PAGE_PX : {}),
      html,
    });
  } catch (error) {
    if (!isPrintCancelled(error)) {
      throw error;
    }
  }
}
