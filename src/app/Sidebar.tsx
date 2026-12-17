import { garageModules, garageName, isGarageAdmin, signedInAs, type Worker } from '@garage/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { Avatar } from '../components/Avatar';
import { useAvatarUpload } from '../features/avatar/useAvatarUpload';
import {
  IconAppraiser, IconBoard, IconBox, IconCalendar, IconCar, IconCard, IconClock, IconCustomers, IconDoc, IconParts,
  IconPin, IconReports, IconSignOut, IconToolbox, IconWrench,
} from '../icons';

/* The sidebar and the routing table are the same list. A page that is not here
   has no way in, which is the point — one place to add a screen. */
export const NAV_ITEMS = [
  { key: 'nav.board', path: '/', Icon: IconBoard },
  { key: 'nav.schedule', path: '/schedule', Icon: IconCalendar },
  { key: 'nav.invoices', path: '/invoices', Icon: IconDoc },
  { key: 'nav.expenses', path: '/expenses', Icon: IconCard },
  { key: 'nav.suppliers', path: '/suppliers', Icon: IconBox },
  { key: 'nav.customers', path: '/customers', Icon: IconCustomers },
  { key: 'nav.cars', path: '/cars', Icon: IconCar },
  /**
   * The appraisers are a part of the body-shop module.
   * A mechanics garage does not see the link, and the page sends such a garage back to the board.
   */
  { key: 'nav.appraisers', path: '/appraisers', Icon: IconAppraiser, bodyShopOnly: true },
  /* The staff screen shows every colleague's email and is the only place a role
     is changed, so it is an admin's. The page redirects as well — hiding a link
     does nothing about an address somebody types. */
  { key: 'nav.workers', path: '/workers', Icon: IconWrench, adminOnly: true },
  { key: 'nav.works', path: '/works', Icon: IconToolbox },
  { key: 'nav.items', path: '/items', Icon: IconParts },
  { key: 'nav.reports', path: '/reports', Icon: IconReports },
  { key: 'nav.archive', path: '/archive', Icon: IconClock },
];

/** An item with no condition shows for each person. */
function isNavItemShown(item: { adminOnly?: boolean; bodyShopOnly?: boolean }): boolean {
  if (item.adminOnly && !isGarageAdmin()) {
    return false;
  }
  if (item.bodyShopOnly && !garageModules().hasBodyShop) {
    return false;
  }

  return true;
}

/** A ticket lives under the board, so the board stays lit while one is open. */
export const isNavActive = (path: string, pathname: string) =>
  path === '/'
    ? pathname === '/' || pathname.startsWith('/tickets')
    : pathname.startsWith(path);

export interface SidebarProps {
  /** Shown in the footer — the count the garage actually watches. */
  activeCount: number;
  /* The staff list, only so the footer can name the person at the keyboard.
     Passed in rather than fetched: the shell already keeps it live for the
     board's avatars, and a rename on the staff screen has to reach here too. */
  workers: Worker[];
  /* Pinned lives in the shell: its grid is narrow or wide depending on it.
     Hover does not — see `hovered` below. */
  pinned: boolean;
  onPinToggle: () => void;
  /* From the shell rather than signOut() directly: an open ticket may have
     unsaved edits, and signing out unmounts it without a navigation for the
     router to hold. */
  onSignOut: () => void;
}

export default function Sidebar({
  activeCount, workers, pinned, onPinToggle, onSignOut,
}: SidebarProps) {
  const { t } = useTranslation();
  const { pathname } = useLocation();

  /* Hover is the rail's own business. It used to be the shell's, which made
     every pass of the pointer re-render the whole app — the board and the open
     page with it — and animate the grid, re-laying out every card on the board
     each frame. Now a hovered rail opens OVER the page (is-floating) and the
     page never hears of it; only pinning moves the content aside. */
  const [hovered, setHovered] = useState(false);
  const expanded = pinned || hovered;

  /* Who is signed in. Two people share a counter and one browser more often than
     anyone admits, and until now the only thing on screen that changed with the
     account was which links the sidebar drew — so "am I still logged in as
     Dani?" had no answer short of signing out to find out. */
  const me = signedInAs(workers);

  /* A click on your own face changes it. Only when a worker row claims the
     account: the photo lives on that row. */
  const avatarUpload = useAvatarUpload();
  const myWorker = me?.worker ?? null;
  const changeMyAvatar = (): void => {
    if (myWorker) {
      void avatarUpload.pick(myWorker);
    }
  };

  return (
    <aside
      className={`sidebar${expanded ? '' : ' is-rail'}${hovered && !pinned ? ' is-floating' : ''}`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <div className="brand">
        <div className="brand-logo">מ</div>
        {expanded && (
          <>
            <div>
              {/* This garage's own name, from onboarding. App renders only once
                  AuthGate has a membership, so it is always resolved. */}
              <div className="brand-name">{garageName()}</div>
              <div className="brand-subtitle">{t('nav.subtitle')}</div>
            </div>
            <button
              className={`pin${pinned ? ' on' : ''}`}
              onClick={onPinToggle}
              title={t(pinned ? 'nav.unpin' : 'nav.pin')}
            >
              <IconPin filled={pinned} />
            </button>
          </>
        )}
      </div>

      <nav className="nav-list">
        {NAV_ITEMS.filter(isNavItemShown).map((item) => (
          /* A real <a href>, not a button: middle-click and "open in new tab"
             work, and the browser shows where each item goes. */
          <Link
            key={item.key}
            to={item.path}
            className={isNavActive(item.path, pathname) ? 'nav-item active' : 'nav-item'}
            title={t(item.key)}
          >
            <span className="nav-icon"><item.Icon /></span>
            {expanded && <span className="nav-label">{t(item.key)}</span>}
          </Link>
        ))}
      </nav>

      <div className="sidebar-footer">
        {expanded ? (
          <>
            <div className="footer-note">{t('nav.activeTickets', { count: activeCount })}</div>
            {/* One card: who is this, and get me out — the two questions are one
                question. Without a signed-in name the card still carries the exit. */}
            <div className="who">
              {me && (
                <>
                  {/* Their own colour off the staff palette, so the initials here
                      match the chip this person leaves on every ticket. */}
                  <button
                    type="button"
                    className="who-avatar-button"
                    onClick={changeMyAvatar}
                    disabled={!myWorker || avatarUpload.busy}
                    title={myWorker ? t('workers.avatar.mineHint') : undefined}
                    aria-label={t('workers.avatar.mine')}
                  >
                    <Avatar
                      className="who-avatar"
                      initials={me.initials}
                      color={me.color ?? '#3e5c76'}
                      avatarPath={myWorker?.avatarPath}
                      size={36}
                    />
                  </button>
                  <span className="who-text">
                    <span className="who-name">{me.name}</span>
                    {/* The name can be a nickname two people answer to; the address
                        is the account. Both, when the rail is open to hold them. */}
                    {me.email && me.email !== me.name && (
                      <span className="who-email" title={me.email}>{me.email}</span>
                    )}
                  </span>
                </>
              )}
              <button
                className="who-sign-out"
                onClick={onSignOut}
                title={t('nav.signOut')}
                aria-label={t('nav.signOut')}
              >
                <IconSignOut size={20} />
              </button>
            </div>
          </>
        ) : (
          <>
            {/* The rail has room for two letters and a tooltip, which is enough
                to answer "who am I" without pinning the sidebar open. */}
            {me && (
              <button
                type="button"
                className="who-avatar-button"
                onClick={changeMyAvatar}
                disabled={!myWorker || avatarUpload.busy}
                title={t('nav.signedInAs', { name: me.name })}
                aria-label={t('workers.avatar.mine')}
              >
                <Avatar
                  className="who-avatar"
                  initials={me.initials}
                  color={me.color ?? '#3e5c76'}
                  avatarPath={myWorker?.avatarPath}
                  size={36}
                />
              </button>
            )}
            <div className="status-dot" title={t('nav.activeTickets', { count: activeCount })} />
            <button
              className="sign-out icon-only"
              onClick={onSignOut}
              title={t('nav.signOut')}
            >
              ⏻
            </button>
          </>
        )}
      </div>
    </aside>
  );
}
