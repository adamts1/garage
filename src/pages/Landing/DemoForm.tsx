/**
 * The demo request form of the marketing page.
 * The server emails the details to the business. After the server accepts them,
 * the page counts a Google Ads conversion and shows a thank-you message in place of the form.
 */

import { useEffect, useState, type FormEvent, type ReactElement } from 'react';
import { storedAdClickIds } from './adClicks';
import { whatsappUrl } from './contact';
import type { LandingCopy } from './copy';
import { trackEvent, trackLeadConversion, TrackedEvent } from './googleTag';
import type { Lang } from './languages';
import { LeadResult, sendLead, type LeadDetails } from './leadRequest';
import styles from './landing.module.css';

enum FormStatus {
  /** The prerendered page before React takes it. The button stays off. */
  Waiting = 'waiting',
  Ready = 'ready',
  Sending = 'sending',
  Sent = 'sent',
  Failed = 'failed',
}

type DemoCopy = LandingCopy['demo'];

function textField(form: FormData, name: keyof LeadDetails): string {
  const value: FormDataEntryValue | null = form.get(name);

  return typeof value === 'string' ? value.trim() : '';
}

function detailsOf(form: FormData): LeadDetails {
  return {
    name: textField(form, 'name'),
    garage: textField(form, 'garage'),
    phone: textField(form, 'phone'),
    website: textField(form, 'website'),
  };
}

/**
 * When the email does not go out, the visitor can send the same details in WhatsApp.
 */
function whatsappMessage(copy: DemoCopy, details: LeadDetails): string {
  return [
    copy.message.greeting,
    `${copy.message.name}: ${details.name}`,
    `${copy.message.garage}: ${details.garage || '-'}`,
    `${copy.message.phone}: ${details.phone}`,
  ].join('\n');
}

function trackWhatsappClick(): void {
  trackEvent(TrackedEvent.WhatsappClick);
}

export default function DemoForm({ copy, lang }: { copy: DemoCopy; lang: Lang }): ReactElement {
  const [status, setStatus] = useState<FormStatus>(FormStatus.Waiting);
  const [details, setDetails] = useState<LeadDetails | null>(null);

  /**
   * Before React runs, a submit sends the browser to the same page with the details in the address.
   * Thus the button turns on only after React takes the form.
   */
  useEffect((): void => {
    setStatus(FormStatus.Ready);
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (status === FormStatus.Sending) {
      return;
    }

    const sentDetails: LeadDetails = detailsOf(new FormData(event.currentTarget));
    const requestId: string = crypto.randomUUID();
    setDetails(sentDetails);
    setStatus(FormStatus.Sending);

    const result: LeadResult = await sendLead({
      ...sentDetails,
      language: lang,
      adClickIds: storedAdClickIds(),
      requestId,
    });

    if (result === LeadResult.Sent) {
      trackLeadConversion(requestId);
      setStatus(FormStatus.Sent);
      return;
    }

    setStatus(FormStatus.Failed);
  }

  if (status === FormStatus.Sent) {
    return (
      <div className={styles.form} role="status">
        <h3 className={styles.thanksTitle}>{copy.thanks.title}</h3>
        <p>{copy.thanks.body}</p>
      </div>
    );
  }

  const isSending: boolean = status === FormStatus.Sending;
  const isButtonOff: boolean = status === FormStatus.Waiting || isSending;

  return (
    <form className={styles.form} method="post" onSubmit={submit}>
      <label>{copy.name}<input name="name" required maxLength={100} autoComplete="name" /></label>
      <label>{copy.garage}<input name="garage" maxLength={100} autoComplete="organization" /></label>
      <label>{copy.phone}<input name="phone" type="tel" required autoComplete="tel" dir="ltr" /></label>

      {/**
        * The trap field. A person does not see it and does not reach it with the keyboard.
        * A program that fills each field fills it too, and the server drops the request.
        */}
      <div className={styles.trapField} aria-hidden="true">
        <label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label>
      </div>

      <button type="submit" className={`${styles.btnPrimary} ${styles.btnLarge}`} disabled={isButtonOff}>
        {isSending ? copy.sending : copy.submit}
      </button>

      {status === FormStatus.Failed && details !== null && (
        <p className={styles.formError} role="alert">
          {copy.failed}{' '}
          <a href={whatsappUrl(whatsappMessage(copy, details))} target="_blank" rel="noopener noreferrer" onClick={trackWhatsappClick}>
            {copy.failedWhatsapp}
          </a>
        </p>
      )}
    </form>
  );
}
