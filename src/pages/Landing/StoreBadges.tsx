/**
 * The App Store and Google Play buttons of the landing page.
 * The stores write their buttons in English, so the text stays in English
 * also on the Hebrew and the Arabic page.
 */

import type { ReactElement, ReactNode } from 'react';
import { STORE_LINKS } from './contact';
import { APPLE_ICON, GOOGLE_PLAY_ICON } from './icons';
import styles from './landing.module.css';

interface StoreBadge {
  icon: ReactNode;
  topLine: string;
  storeName: string;
  url: string;
}

const BADGES: StoreBadge[] = [
  {
    icon: APPLE_ICON,
    topLine: 'Download on',
    storeName: 'App Store',
    url: STORE_LINKS.appStore,
  },
  {
    icon: GOOGLE_PLAY_ICON,
    topLine: 'Get it on',
    storeName: 'Google Play',
    url: STORE_LINKS.googlePlay,
  },
];

function BadgeContent({ badge }: { badge: StoreBadge }): ReactElement {
  return (
    <>
      {badge.icon}
      <span className={styles.storeText}>
        <span className={styles.storeTopLine}>{badge.topLine}</span>
        <span className={styles.storeName}>{badge.storeName}</span>
      </span>
    </>
  );
}

export default function StoreBadges({ label }: { label: string }): ReactElement {
  return (
    <div className={styles.stores} role="group" aria-label={label}>
      {BADGES.map((badge: StoreBadge) => {
        /**
         * A store without a public page shows the button without a link.
         * A link to a page that the visitor cannot open is worse than no link.
         */
        if (!badge.url) {
          return (
            <span key={badge.storeName} className={styles.storeBadge} lang="en" dir="ltr">
              <BadgeContent badge={badge} />
            </span>
          );
        }

        return (
          <a
            key={badge.storeName}
            href={badge.url}
            target="_blank"
            rel="noopener noreferrer"
            className={styles.storeBadge}
            lang="en"
            dir="ltr"
          >
            <BadgeContent badge={badge} />
          </a>
        );
      })}
    </div>
  );
}
