/**
 * This file sends a demo request to the marketing-lead function, which emails it to the business.
 * The page has no Supabase client, so it uses fetch with the address of the project.
 */

import { bareProjectUrl } from '../../lib/projectUrl';
import type { AdClickIds } from './adClicks';
import type { Lang } from './languages';

export interface LeadDetails {
  name: string;
  garage: string;
  phone: string;
  /** The hidden trap field. A person leaves it empty. */
  website: string;
}

export interface LeadRequest extends LeadDetails {
  language: Lang;
  adClickIds: AdClickIds;
  requestId: string;
}

/**
 * The page needs only one fact: the email went out, or it did not.
 * For each failure the page shows the same WhatsApp link.
 */
export enum LeadResult {
  Sent = 'sent',
  Failed = 'failed',
}

/**
 * The address comes from the build, as in src/lib/supabase.ts.
 * Each Netlify site builds with its own project, so staging sends to staging.
 * The staging value ends with "/rest/v1". Without the bare address, the request goes to the database API and fails.
 */
function leadEndpoint(): string | null {
  const projectUrl: string = bareProjectUrl(import.meta.env.VITE_SUPABASE_URL);

  return projectUrl === '' ? null : `${projectUrl}/functions/v1/marketing-lead`;
}

function isSentAnswer(value: unknown): boolean {
  return typeof value === 'object' && value !== null && 'answer' in value && value.answer === LeadResult.Sent;
}

export async function sendLead(request: LeadRequest): Promise<LeadResult> {
  const endpoint: string | null = leadEndpoint();
  if (endpoint === null) {
    return LeadResult.Failed;
  }

  try {
    const response: Response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    });
    const answer: unknown = await response.json().catch((): unknown => null);

    return response.ok && isSentAnswer(answer) ? LeadResult.Sent : LeadResult.Failed;
  } catch {
    return LeadResult.Failed;
  }
}
