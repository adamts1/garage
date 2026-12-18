/**
 * The iCount account behind each garage that has invoicing credentials.
 *
 * iCount knows its accounts by the token: it does not check the cid that is
 * stored beside the token. Thus the only true name of the account is the one
 * that iCount gives back. This module asks iCount (auth/info) once for each
 * different token and gives the answer to each garage of that token.
 *
 * Read-only, here and at iCount. The token stays in this Node process: the
 * result holds the answer of iCount and never the token.
 */

import { serviceClient } from './environments.ts';
import type { EnvId, IcountAccount, IcountAccountsReport } from './types.ts';

const ICOUNT_AUTH_INFO_URL = 'https://api.icount.co.il/api/v3.php/auth/info';

/**
 * iCount sometimes answers slowly (18 to 27 seconds were measured on 2026-12-02).
 * The console must not wait longer than that for one account.
 */
const ICOUNT_TIMEOUT_MS = 30_000;

type Row = Record<string, unknown>;

interface AccountAnswer {
  cid: string | null;
  businessName: string | null;
  vatId: string | null;
  error: string | null;
}

function textOf(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim() === '') {
    return null;
  }

  return value.trim();
}

function isRecord(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function failedAnswer(error: string): AccountAnswer {
  return {
    cid: null,
    businessName: null,
    vatId: null,
    error,
  };
}

/** Reads the answer of auth/info. A "status: false" from iCount is a refusal with its reason. */
function readAuthInfo(body: unknown): AccountAnswer {
  if (!isRecord(body)) {
    return failedAnswer('iCount gave an answer that is not JSON');
  }

  if (body.status !== true) {
    return failedAnswer(textOf(body.error_description) ?? textOf(body.reason) ?? 'iCount refused the request');
  }

  const company: Row = isRecord(body.company_info) ? body.company_info : {};

  return {
    cid: textOf(body.cid),
    businessName: textOf(company.businessName_he) ?? textOf(company.businessName),
    vatId: textOf(company.vat_id),
    error: null,
  };
}

async function askIcount(token: string): Promise<AccountAnswer> {
  try {
    const response: Response = await fetch(ICOUNT_AUTH_INFO_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ get_company_info: true }),
      signal: AbortSignal.timeout(ICOUNT_TIMEOUT_MS),
    });

    return readAuthInfo(await response.json().catch((): unknown => null));
  } catch (error) {
    return failedAnswer(error instanceof Error ? error.message : String(error));
  }
}

function tokenOf(row: Row): string | null {
  if (!isRecord(row.credentials)) {
    return null;
  }

  return textOf(row.credentials.token);
}

/**
 * Many garages can share one token. Thus each different token goes to iCount
 * one time, and all the questions go at the same time.
 */
async function answersByToken(tokens: string[]): Promise<Map<string, AccountAnswer>> {
  const uniqueTokens: string[] = [...new Set(tokens)];
  const answers: AccountAnswer[] = await Promise.all(uniqueTokens.map(askIcount));

  return new Map(uniqueTokens.map((token: string, index: number): [string, AccountAnswer] => [
    token,
    answers[index] ?? failedAnswer('no answer'),
  ]));
}

export async function readIcountAccounts(id: EnvId): Promise<IcountAccountsReport> {
  const { db } = await serviceClient(id);

  const [billing, secrets] = await Promise.all([
    db.from('garage_billing').select('garage_id, provider'),
    db.from('garage_billing_secrets').select('garage_id, credentials'),
  ]);
  if (billing.error) {
    throw new Error(`garage_billing: ${billing.error.message}`);
  }
  if (secrets.error) {
    throw new Error(`garage_billing_secrets: ${secrets.error.message}`);
  }

  /** Only a garage whose provider is iCount has an iCount account. */
  const icountGarages = new Set<unknown>(
    (billing.data as Row[]).filter((row: Row): boolean => row.provider === 'icount').map((row: Row): unknown => row.garage_id),
  );
  const rows: Row[] = (secrets.data as Row[]).filter((row: Row): boolean => icountGarages.has(row.garage_id));
  const tokens: string[] = rows.map(tokenOf).filter((token: string | null): token is string => token !== null);
  const answerOf: Map<string, AccountAnswer> = await answersByToken(tokens);

  const accounts: IcountAccount[] = rows.map((row: Row): IcountAccount => {
    const token: string | null = tokenOf(row);
    const answer: AccountAnswer = token ? (answerOf.get(token) ?? failedAnswer('no answer')) : failedAnswer('no token stored');

    return {
      garageId: String(row.garage_id),
      ...answer,
    };
  });

  return {
    env: id,
    accounts,
  };
}
