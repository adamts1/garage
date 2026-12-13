import { describe, expect, it } from 'vitest';
import { firstTab, orderedTabs, type Tab, type TabItem } from './ticketTabs';

const TABS: TabItem[] = [
  { id: 'details', label: 'פרטי כרטיס' },
  { id: 'works', label: 'עבודות' },
  { id: 'photos', label: 'תמונות', count: 3 },
  { id: 'history', label: 'היסטוריה' },
  { id: 'notes', label: 'הערות' },
];

const idsOf = (tabs: TabItem[]): Tab[] => tabs.map((item: TabItem): Tab => item.id);

describe('the tabs of a body-shop ticket', () => {
  it('open on the photos', () => {
    expect(firstTab(true)).toBe('photos');
  });

  it('put the photos tab first and keep the order of the other tabs', () => {
    expect(idsOf(orderedTabs(TABS, true))).toEqual(['photos', 'details', 'works', 'history', 'notes']);
  });

  it('keep the count of the photos tab', () => {
    expect(orderedTabs(TABS, true)[0]).toEqual({ id: 'photos', label: 'תמונות', count: 3 });
  });
});

describe('the tabs of a mechanics ticket', () => {
  it('open on the works, as before the kinds existed', () => {
    expect(firstTab(false)).toBe('works');
  });

  it('keep the order that they have today', () => {
    expect(idsOf(orderedTabs(TABS, false))).toEqual(['details', 'works', 'photos', 'history', 'notes']);
  });
});
