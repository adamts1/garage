/**
 * This file holds the tabs of the ticket screen: which tab opens first, and the order of the tab bar.
 * The rules are pure and have tests. The screen itself is TicketEditor.
 */

export type Tab = 'details' | 'works' | 'photos' | 'history' | 'notes';

export interface TabItem {
  id: Tab;
  label: string;
  count?: number;
}

/** The tab that is open before the person selects one. */
export function firstTab(isPhotosFirst: boolean): Tab {
  if (isPhotosFirst) {
    return 'photos';
  }

  return 'works';
}

/** The tabs in the order of the tab bar. A body-shop ticket has the photos tab first. */
export function orderedTabs(tabs: TabItem[], isPhotosFirst: boolean): TabItem[] {
  if (!isPhotosFirst) {
    return tabs;
  }

  const isPhotosTab = (item: TabItem): boolean => item.id === 'photos';

  return [...tabs.filter(isPhotosTab), ...tabs.filter((item: TabItem): boolean => !isPhotosTab(item))];
}
