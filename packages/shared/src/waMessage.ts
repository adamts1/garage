/* The WhatsApp message a garage sends its customer.

   One builder for both apps. There were two, and they had already drifted: the
   phone said "מוכן לאיסוף 🚗" where the counter said "מוכן לאיסוף", the phone
   coped with a ticket that had no works and the counter printed an empty
   "העבודות שבוצעו:" header above nothing, and a ticket marked paid with no
   method recorded sent the customer the word "undefined". A customer who gets a
   quote from the counter and a pickup notice from the phone was getting two
   voices; now there is one.

   Deliberately not routed through either app's i18n. This is composed in the
   customer's language rather than the operator's — translating the UI must not
   change what a garage sends out. If a second interface language is ever added,
   this needs its own decision about whose language wins. That is also why the
   phone's `t('ticket.whatsapp.*')` keys for the message body are gone: they made
   the outgoing message a function of the app's language setting. */

import { garageName } from './auth';
import {
  VAT, clampDiscount, laborNet, partLineTotal, partUnitNet, workTotal, worksSummary,
  type PartRow, type TicketWork,
} from './catalog';
import type { TicketPhoto } from './db';
import { money } from './money';
import { OTHER_PAY_METHOD, payMethod, payMethodHe } from './payment';
import type { Ticket } from './types';

/** 050-1234567 → 972501234567. WhatsApp wants digits only, with a country code. */
export const waNumber = (phone?: string | null): string | null => {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('972')) return digits;
  return '972' + digits.replace(/^0/, '');
};

/* The link that opens WhatsApp with the message typed in.

   Not wa.me. Its redirect to api.whatsapp.com re-encodes the text and turns
   every emoji outside the basic plane - the 🚗 below - into U+FFFD, the black
   diamond with a question mark, while letters and the RLM marks pass. Going to
   api.whatsapp.com directly skips the redirect and the emoji arrive whole. It
   is registered as an app link for WhatsApp and WhatsApp Business on iOS and
   Android, so the phone still opens the app rather than a web page. */
export const waLink = (number: string, text: string): string =>
  `https://api.whatsapp.com/send?phone=${number}&text=${encodeURIComponent(text)}`;

/* WhatsApp carries text only — there is no attachment parameter — so photos travel
   as links.

   Which link matters. `photo.url` is the signed URL the app renders from: about
   330 characters, four wrapped lines in a chat window, and dead eight hours
   later — so a customer reading the message the next morning taps a broken
   link. `photo.shareUrl` is the short public one, roughly sixty characters on a
   single line, and it keeps working because the endpoint behind it signs a fresh
   URL per visit. The signed URL stays only as the fallback for a build that was
   never told its project URL; long beats nothing.

   Numbered, because a bare URL says nothing about what is behind it and two
   bare URLs say nothing about which is which.

   The cap matches the two-photo limit on a ticket. It is not redundant: tickets
   photographed before that limit existed can still carry more, and the message
   is where that would show. */
export const WA_PHOTO_LIMIT = 2;

const photoLines = (photos: readonly TicketPhoto[]): string[] => {
  if (!photos.length) return [];
  const shown = photos.slice(0, WA_PHOTO_LIMIT);
  const rest = photos.length - shown.length;
  return [
    '',
    photos.length > 1 ? 'תמונות מהמוסך:' : 'תמונה מהמוסך:',
    ...shown.map((p, i) =>
      // A single photo needs no number - "תמונה 1" out of one is noise.
      shown.length > 1 ? `תמונה ${i + 1}: ${p.shareUrl || p.url}` : (p.shareUrl || p.url),
    ),
    ...(rest > 0 ? [`(ועוד ${rest} תמונות בכרטיס)`] : []),
  ];
};

/* Right to left, whatever the names are written in.

   WhatsApp sets each line's direction from its first letter. Every line here
   starts in Hebrew - until a garage names a part "Castrol 5W30" or a work "BMW
   service", and that line turns left to right, the bullet jumps to the far
   side and the price lands next to it. Inside a line the same rule bites again:
   a price after an English name is read as part of the English and is placed
   at the wrong end of it.

   RLM (U+200F) is an invisible letter that counts as Hebrew. One at the start
   of every line fixes the line's direction; one before each " - " that follows
   a name keeps the price on the left of it. A link is left bare - a line that
   is nothing but a URL is left to right by nature, and a mark glued to its
   front risks the chat app no longer seeing a link. */
const RLM = '\u200F';
/** Between a name a garage typed and the price after it. */
const SEP = ` ${RLM}- `;

const isLink = (line: string) => /^https?:\/\//.test(line);
const rtl = (lines: string[]): string =>
  lines.map((l) => (l && !isLink(l) ? RLM + l : l)).join('\n');

/* WhatsApp's bold is *text*, and it holds only when the opening star follows a
   space (or starts the line) and the closing one is followed by a space or the
   end - an RLM straight against either star breaks it, which is why SEP puts
   its mark after the space and no bold text ever opens a line: the amount due
   is bold, not the words before it. A star inside a
   name would end the bold early, so names lose theirs. */
const bold = (text: string): string => {
  const t = text.replace(/\*/g, '').trim();
  return t ? `*${t}*` : '';
};

/** Between the itemisation and the totals, and after the amount due. */
const RULE = '━━━━━━━━━━━━';

/* One work, priced, with the parts that make up its price underneath.

   The message named the works and then asked for a number: "בלמים" followed by
   "סה״כ לתשלום: ₪944". Everything that explains the number - the labour, which
   parts were fitted, how many of each - was on the ticket in front of the
   garage and nowhere in what the customer received, so the only question a
   quote could produce was "what am I paying for?" and the only place to ask it
   was the phone.

   The quantity and the unit price appear together, and only when more than one
   was fitted: "רפידות - ₪300.00" reads as one expensive part rather than two
   ordinary ones.

   The labour line shows only where there are parts beside it. On a work with
   none, the work's own price IS its labour, and repeating the same number
   underneath reads as a second charge. */
/* Prices are after the discount, with the percentage named beside them — the
   same figures the printed sheet totals, so the two agree. */
const discTag = (pct?: number, vatDiscount?: boolean): string => {
  const d = clampDiscount(pct);
  return (d ? ` (הנחה ${d}%)` : '') + (vatDiscount ? ' (כולל מע״מ)' : '');
};

const partLine = (p: PartRow): string =>
  p.qty > 1
    ? `   ◦ ${p.name} ×${p.qty} (${money(partUnitNet(p))} ליח׳)${SEP}${money(partLineTotal(p))}${discTag(p.discount, p.vatDiscount)}`
    : `   ◦ ${p.name}${SEP}${money(partLineTotal(p))}${discTag(p.discount, p.vatDiscount)}`;

const workLines = (w: TicketWork): string[] => [
  /* With no parts the header is the labour, so its discount is named there. */
  `• ${bold(w.name) || w.name}${SEP}${money(workTotal(w))}${w.items.length ? '' : discTag(w.laborDiscount, w.laborVatDiscount)}`,
  ...(w.items.length
    ? [...(w.labor ? [`   ◦ עבודה${SEP}${money(laborNet(w))}${discTag(w.laborDiscount, w.laborVatDiscount)}`] : []), ...w.items.map(partLine)]
    : []),
];

/* The works, each a group. A blank line between them only when some work has
   parts under it - that is when the eye needs telling where one ends; a list
   of one-line works reads better tight. */
const worksBlock = (works: TicketWork[]): string[] => {
  const spaced = works.some((w) => w.items.length > 0);
  return works.flatMap((w, i) => [...(spaced && i > 0 ? [''] : []), ...workLines(w)]);
};

/** Only what the message says; anything else on a ticket is the sender's business. */
export type WaTicket = Pick<Ticket, 'customer' | 'car' | 'plate' | 'title' | 'paid'> &
  Partial<Pick<Ticket, 'payMethod' | 'works' | 'finalPrice'>>;

export interface WaMessageInput {
  ticket: WaTicket;
  /** The car is finished: a pickup notice rather than a quote asking for approval.
   *  The caller decides — the web only offers the button on a closed ticket, the
   *  phone offers both and switches on the status. */
  closed: boolean;
  /** What to charge. A ticket with works is their total; without, its own amount. */
  total: number;
  photos?: readonly TicketPhoto[];
}

/* The lines are listed at the price they show, so with a VAT discount they no
   longer add up to the pre-VAT total by themselves: say what they come to and
   what the VAT discount took off, then the total VAT goes on. */
const vatDiscountLines = (sum: ReturnType<typeof worksSummary>): string[] =>
  sum.vatDiscount > 0 || sum.ticketDiscount > 0
    ? [
        `סה״כ: ${money(sum.labor + sum.parts)}`,
        ...(sum.vatDiscount > 0 ? [`מע״מ הכלול במחירים: -${money(sum.vatDiscount)}`] : []),
        /* A final price for the whole ticket, below the lines. */
        ...(sum.ticketDiscount > 0 ? [`הנחה על הכרטיס: -${money(sum.ticketDiscount)}`] : []),
      ]
    : [];

export function waMessage({ ticket, closed, total, photos = [] }: WaMessageInput): string {
  const works: TicketWork[] = ticket.works ?? [];
  const car = `${bold(ticket.car || '') || 'הרכב'} ${RLM}(${ticket.plate || '-'})`;
  const greeting = `שלום ${ticket.customer},`;

  if (closed) {
    /* The pickup notice carries the same breakdown as the quote, because it is
       the one a customer reads standing at the counter with the car keys in
       reach - the moment the itemisation is least optional.

       The VAT is the difference between the total and the works rather than a
       second calculation of it. The caller's total is the authority: it is what
       the ticket screen shows and what the invoice was issued for, and the two
       apps round VAT differently enough to disagree by an agora. A message
       whose own lines do not add up to its own total is the one thing a
       customer checks. Suppressed when there are no works to price - the total
       is then the ticket's own amount, and nothing here explains it. */
    const sum = worksSummary(works, ticket.finalPrice);
    const vat = total - sum.net;

    return rtl([
      greeting,
      `הרכב ${car} מוכן לאיסוף 🚗`,
      '',
      // Only when there is something to list — an empty header reads as a bug.
      ...(works.length ? ['העבודות שבוצעו:', ...worksBlock(works)] : []),
      RULE,
      ...(works.length && vat > 0
        ? [...vatDiscountLines(sum), `סה״כ לפני מע״מ: ${money(sum.net)}`, `מע״מ (${Math.round(VAT * 100)}%): ${money(vat)}`]
        : []),
      `סה״כ לתשלום: *${money(total)}*`,
      ticket.paid ? paidLine(ticket.payMethod) : 'התשלום יתבצע בעת האיסוף.',
      RULE,
      ...photoLines(photos),
      '',
      `${garageName()} · נשמח לראותך`,
    ]);
  }

  const sum = worksSummary(works, ticket.finalPrice);
  return rtl([
    greeting,
    `לרכב ${car} נדרש אישורך לביצוע העבודות הבאות:`,
    '',
    ...(works.length ? worksBlock(works) : [`• ${bold(ticket.title || '') || 'טיפול'}`]),
    RULE,
    ...vatDiscountLines(sum),
    `סה״כ לפני מע״מ: ${money(sum.net)}`,
    `מע״מ (${Math.round(VAT * 100)}%): ${money(sum.vat)}`,
    `סה״כ לתשלום: *${money(sum.total)}*`,
    RULE,
    ...photoLines(photos),
    '',
    'נא אשרו לביצוע. תודה,',
    garageName(),
  ]);
}

/** A method is recorded most of the time but not always; saying "שולם ב" and
    then nothing is worse than not saying how — and so is "שולם באחר", which is
    what naming the catch-all code would produce. The column holds a code, so
    the Hebrew comes from the shared vocabulary rather than from the row. */
const paidLine = (method?: string | null): string => {
  const label = payMethod(method) === OTHER_PAY_METHOD ? null : payMethodHe(method);
  return label ? `שולם ב${label} - תודה!` : 'שולם - תודה!';
};
