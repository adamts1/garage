import type { ReactElement } from 'react';
import { Pagination, usePagination } from '../../components/Pagination';
import { Table, useTable, type Column, type SortState, type TableProps } from '../../components/Table';

/** The page sizes of a report table. */
const REPORT_PER_PAGE: number[] = [25, 50, 100];

/** The sort and the pages of one report table. */
export interface ReportTableState<Row> {
  /** All the rows in the order of the screen. The printed sheet uses them. */
  sorted: Row[];
  sort: SortState | null;
  toggleSort: (key: string) => void;
  pager: ReturnType<typeof usePagination<Row>>;
}

/**
 * Sorts all the rows of a report, and then cuts them into pages.
 * The report keeps the sorted rows, thus the printed sheet shows all the rows
 * in the same order as the screen, and not only the page on the screen.
 */
export function useReportTable<Row>(
  rows: readonly Row[],
  columns: readonly Column<Row>[],
  defaultSort: SortState | null,
): ReportTableState<Row> {
  const { sorted, sort, toggleSort } = useTable({ rows, columns, defaultSort });
  const pager = usePagination({
    rows: sorted,
    initialPerPage: REPORT_PER_PAGE[0],
  });

  return {
    sorted,
    sort,
    toggleSort,
    pager,
  };
}

type ReportTableProps<Row> = Omit<TableProps<Row>, 'rows' | 'sort' | 'onToggleSort' | 'defaultSort'> & {
  state: ReportTableState<Row>;
};

/** A report table that shows one page of rows, with the page controls under it. */
export function ReportTable<Row>({ state, ...tableProps }: ReportTableProps<Row>): ReactElement {
  const { pager } = state;

  return (
    <>
      <Table
        {...tableProps}
        rows={pager.slice}
        sort={state.sort}
        onToggleSort={state.toggleSort}
      />
      <Pagination
        page={pager.page}
        pages={pager.pages}
        perPage={pager.perPage}
        from={pager.from}
        to={pager.to}
        total={pager.total}
        onPage={pager.setPage}
        onPerPage={pager.setPerPage}
        perPageOptions={REPORT_PER_PAGE}
      />
    </>
  );
}
