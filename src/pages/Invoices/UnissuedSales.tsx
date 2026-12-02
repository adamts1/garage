/* Counter sales that did not become a document (20261202090000).
 *
 * A ticket that failed to bill still stands on the board and says so. A
 * counter sale had nowhere to stand: its details lived in a dialog, and when
 * the provider refused or did not answer, closing the dialog lost the sale.
 * Here it stays until it is a document or somebody decided it will not be.
 *
 * What each state asks of the admin:
 *   failed    the provider said no, nothing exists: issue it again (the same
 *             sale, its own key), or remove it.
 *   unknown   no answer: a document may exist at the provider. Nothing here
 *             is offered until someone has looked — "not there" frees it to be
 *             issued again, "there, number X" records it.
 *   orphaned  the provider issued it (its number is known) and storing it
 *             failed: record it.
 */

import { money, type UnissuedSale } from '@garage/shared';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/Button';
import { Pill } from '../../components/Pill';
import { IconInfo } from '../../icons';
import styles from './InvoicesPage.module.css';

export interface UnissuedSalesProps {
  sales: UnissuedSale[];
  onIssueAgain: (u: UnissuedSale) => void;
  onSettle: (u: UnissuedSale, outcome: 'not_created' | 'created' | 'dismiss') => void;
}

const when = (iso: string) => new Date(iso).toLocaleString('he-IL', {
  timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
});

export default function UnissuedSales({ sales, onIssueAgain, onSettle }: UnissuedSalesProps) {
  const { t } = useTranslation();
  if (sales.length === 0) return null;
  const checking = sales.some((s) => s.state !== 'failed');

  return (
    <section className={styles.unissued} aria-labelledby="unissued-title">
      <div className={styles.unissuedHead}>
        <IconInfo size={18} />
        <div>
          <h3 id="unissued-title" className={styles.unissuedTitle}>
            {t('unissued.title', { count: sales.length })}
          </h3>
          <p className={styles.unissuedBody}>{t(checking ? 'unissued.bodyCheck' : 'unissued.body')}</p>
        </div>
      </div>

      <ul className={styles.unissuedList}>
        {sales.map((u) => (
          <li key={u.attemptId} className={styles.unissuedRow}>
            <div className={styles.unissuedWho}>
              <b>{u.sale?.customer_name ?? t('unissued.noDetails')}</b>
              <span className={styles.muted}>
                {[
                  when(u.createdAt),
                  u.sale?.vehicle_plate,
                  u.sale ? t(`invoices.docType.${u.sale.doc_type}`) : null,
                  u.providerDocnum ? t('unissued.docnum', { docnum: u.providerDocnum }) : null,
                ].filter(Boolean).join(' · ')}
              </span>
            </div>
            <strong className={styles.unissuedAmount}>{u.amount == null ? '-' : money(u.amount)}</strong>
            <Pill tone={u.state === 'failed' ? 'neutral' : 'warn'}>{t(`unissued.state.${u.state}`)}</Pill>
            <div className={styles.unissuedActions}>
              {u.state === 'failed' && (
                <>
                  {/* Without the stored sale there is nothing to fill the
                      dialog with: attempts from before 2026-12-02. */}
                  <Button size="sm" variant="primary" disabled={!u.sale}
                    title={u.sale ? undefined : t('unissued.noDetailsHint')}
                    onClick={() => onIssueAgain(u)}>
                    {t('unissued.issueAgain')}
                  </Button>
                  <Button size="sm" variant="ghostDanger" onClick={() => onSettle(u, 'dismiss')}>
                    {t('unissued.dismiss')}
                  </Button>
                </>
              )}
              {u.state === 'unknown' && (
                <>
                  <Button size="sm" onClick={() => onSettle(u, 'not_created')}>{t('unissued.notCreated')}</Button>
                  <Button size="sm" disabled={!u.sale}
                    title={u.sale ? undefined : t('unissued.noDetailsHint')}
                    onClick={() => onSettle(u, 'created')}>
                    {t('unissued.created')}
                  </Button>
                </>
              )}
              {u.state === 'orphaned' && (
                <Button size="sm" variant="primary" disabled={!u.sale}
                  title={u.sale ? undefined : t('unissued.noDetailsHint')}
                  onClick={() => onSettle(u, 'created')}>
                  {t('unissued.record')}
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
