import {
  createExpense, deleteExpense, listExpenses, listSuppliers, setExpensePaid, updateExpense,
  linesSubtotal, subscribeToExpenses,
  type ExpenseLine, type Supplier, type SupplierExpense,
} from '@garage/shared';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { showError, showErrorKey, showSuccess, useAppDispatch, useBusyRun, useConfirm } from '../../store';

export interface ExpenseDraft {
  supplierId: string;
  date: string;
  description: string;
  category: string;
  reference: string;
  /** The items on the supplier's invoice. Strings, because they are what was
   *  typed; readyLines() turns them into figures. */
  lines: DraftLine[];
  vatRate: string;
  paid: boolean;
  /** Blank means on receipt — see dueOn() in @garage/shared. */
  dueDate: string;
  chequeNumber: string;
  chequeDate: string;
}

export interface DraftLine {
  /** Local only — React needs a stable key. */
  uid: string;
  desc: string;
  qty: string;
  unitPrice: string;
}

let lineSeq = 0;
/* The quantity starts blank (2026-11-15, the garage's ask): nothing is
   pre-filled that nobody typed. A priced line with no quantity is incomplete
   and holds the save, like a quantity of 0. */
export const blankLine = (): DraftLine => ({ uid: `l${lineSeq++}`, desc: '', qty: '', unitPrice: '' });

/** A typed quantity as a figure. Blank is 0 — see blankLine. */
export const lineQty = (qty: string): number => Number(qty) || 0;

/** The typed lines as figures, and whether any of them is half-filled.
 *
 *  A line nobody touched is dropped. A line with a price but no description,
 *  or a description with no quantity, is not — it is reported as incomplete,
 *  because quietly leaving it out would save a smaller expense than the one on
 *  the supplier's invoice. */
export function readyLines(lines: readonly DraftLine[]): { lines: ExpenseLine[]; incomplete: boolean } {
  const out: ExpenseLine[] = [];
  let incomplete = false;
  for (const l of lines) {
    const desc = l.desc.trim();
    const qty = lineQty(l.qty);
    const unitPrice = Number(l.unitPrice) || 0;
    if (!desc && !l.unitPrice.trim()) continue;
    if (!desc || qty <= 0 || unitPrice < 0) { incomplete = true; continue; }
    out.push({ desc, qty, unit_price: unitPrice });
  }
  return { lines: out, incomplete };
}

/** The pre-VAT sum of the lines, as the form shows it. */
export const draftSubtotal = (lines: readonly DraftLine[]) => linesSubtotal(readyLines(lines).lines);

export const today = () => new Date().toISOString().slice(0, 10);

/**
 * Gives the date on the cheque that goes to the database.
 * The form has no field for the date on the cheque since 2026-12-16.
 * The garage writes the date on the cheque as the due date, thus the due date is the date on the cheque.
 * An empty due date means payment on receipt, thus the cheque has the date of the expense.
 * An old date on the cheque stays when there is no cheque number or no due date,
 * because the form does not show it and cannot replace it with a better date.
 */
export function chequeDateFor(draft: ExpenseDraft): string | null {
  if (!draft.chequeNumber.trim()) {
    return draft.chequeDate || null;
  }

  return draft.dueDate || draft.chequeDate || draft.date || null;
}

export const blankExpense = (): ExpenseDraft => ({
  supplierId: '', date: today(), description: '', category: '',
  reference: '', lines: [blankLine()], vatRate: '0.18', paid: false,
  dueDate: '', chequeNumber: '', chequeDate: '',
});

/** Rounded to the agora, because that is the unit an invoice is issued in. */
const round2 = (n: number) => Math.round(n * 100) / 100;

/** The live figures under the add form. Pure, so the arithmetic can be tested
 *  without rendering anything. */
export function previewTotals(subtotal: string, vatRate: string) {
  const sub = Number(subtotal) || 0;
  const rate = Number(vatRate) || 0;
  const vat = round2(sub * rate);
  return { subtotal: sub, vat, total: round2(sub + vat) };
}

/** A saved expense, back in the form's terms — opening one from the list.
 *  An expense from before items (one figure) opens as one line of that figure. */
export function expenseToDraft(e: SupplierExpense): ExpenseDraft {
  const lines: DraftLine[] = e.lines.length
    ? e.lines.map((l) => ({ ...blankLine(), desc: l.desc, qty: String(l.qty), unitPrice: String(l.unit_price) }))
    : [{ ...blankLine(), desc: e.description || '', qty: '1', unitPrice: String(e.subtotal) }];
  return {
    supplierId: e.supplierId,
    date: e.date,
    description: e.description ?? '',
    category: e.category ?? '',
    reference: e.reference ?? '',
    lines,
    vatRate: String(e.vatRate),
    paid: e.paid,
    dueDate: e.dueDate ?? '',
    chequeNumber: e.chequeNumber ?? '',
    chequeDate: e.chequeDate ?? '',
  };
}

export type ExpenseStatusFilter = 'all' | 'paid' | 'unpaid';

export interface ExpenseFilters {
  /** The ids of the selected suppliers. An empty list keeps all the suppliers. */
  supplierIds: string[];
  month: string;        // YYYY-MM, '' = any
  status: ExpenseStatusFilter;
  query: string;
}

export const NO_FILTERS: ExpenseFilters = {
  supplierIds: [],
  month: '',
  status: 'all',
  query: '',
};

/**
 * Tells if a filter is set.
 * The supplier filter is a list, thus we look at its length and not at the reference.
 */
export function hasFilters(filters: ExpenseFilters): boolean {
  return filters.supplierIds.length > 0
    || filters.month !== NO_FILTERS.month
    || filters.status !== NO_FILTERS.status
    || filters.query !== NO_FILTERS.query;
}

/** The rows the filter bar asks for. Pure, so it can be tested on its own.
 *  The search reads the supplier, the supplier's document number, the
 *  cheque number, the description and the items — what someone holding the paper would type. */
export function filterExpenses(rows: readonly SupplierExpense[], filters: ExpenseFilters): SupplierExpense[] {
  const query: string = filters.query.trim().toLowerCase();

  return rows.filter((expense) => {
    if (filters.supplierIds.length > 0 && !filters.supplierIds.includes(expense.supplierId)) {
      return false;
    }

    if (filters.month && !expense.date.startsWith(filters.month)) {
      return false;
    }

    if (filters.status === 'paid' && !expense.paid) {
      return false;
    }

    if (filters.status === 'unpaid' && expense.paid) {
      return false;
    }

    if (!query) {
      return true;
    }

    const searched: (string | null)[] = [
      expense.supplierName,
      expense.reference,
      expense.chequeNumber,
      expense.description,
      expense.category,
      ...expense.lines.map((line) => line.desc),
    ];

    return searched.some((value) => value?.toLowerCase().includes(query));
  });
}

export function useExpenses() {
  const dispatch = useAppDispatch();
  const run = useBusyRun();
  const confirm = useConfirm();
  const [rows, setRows] = useState<SupplierExpense[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [busy, setBusy] = useState(false);
  const [filters, setFilters] = useState<ExpenseFilters>(NO_FILTERS);
  const shown = useMemo(() => filterExpenses(rows, filters), [rows, filters]);

  const load = useCallback(() => {
    listExpenses().then(setRows).catch((e) => dispatch(showError(e)));
    listSuppliers().then(setSuppliers).catch(() => {});
  }, [dispatch]);

  useEffect(() => {
    load();
    return subscribeToExpenses(load);
  }, [load]);

  const create = useCallback(
    async (draft: ExpenseDraft) => {
      const { lines, incomplete } = readyLines(draft.lines);
      const subtotal = linesSubtotal(lines);
      if (!draft.supplierId || incomplete || !(subtotal > 0)) return false;
      setBusy(true);
      try {
        await run('busy.savingExpense', () => createExpense({
          supplierId: draft.supplierId,
          date: draft.date,
          description: draft.description,
          /**
           * The form has no category field since 2026-12-16.
           * An empty category goes to the database as null, not as an empty string.
           */
          category: draft.category || undefined,
          reference: draft.reference,
          lines,
          subtotal,
          vatRate: Number(draft.vatRate),
          paid: draft.paid,
          /* Empty strings become nulls: a date input left alone is "nobody
             said", and storing '' would be a date the database has to reject. */
          dueDate: draft.dueDate || null,
          chequeNumber: draft.chequeNumber || null,
          chequeDate: chequeDateFor(draft),
        }));

        /* Saved here only. Pushing expenses to iCount was switched off on
           2026-11-12 (the garage's choice); record-expense and the sync columns
           are left in place so it can come back without a migration. */
        dispatch(showSuccess('expenses.saved'));

        load();
        return true;
      } catch (e) {
        dispatch(showError(e));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [dispatch, load, run],
  );

  /** Save changes to an expense opened from the list. Resolves true once saved. */
  const update = useCallback(
    async (id: string, draft: ExpenseDraft) => {
      const { lines, incomplete } = readyLines(draft.lines);
      const subtotal = linesSubtotal(lines);
      if (!draft.supplierId || incomplete || !(subtotal > 0)) return false;
      setBusy(true);
      try {
        await run('busy.savingExpense', () => updateExpense(id, {
          supplierId: draft.supplierId,
          date: draft.date,
          description: draft.description,
          /**
           * The form has no category field since 2026-12-16.
           * An empty category goes to the database as null, not as an empty string.
           */
          category: draft.category || undefined,
          reference: draft.reference,
          lines,
          subtotal,
          vatRate: Number(draft.vatRate),
          paid: draft.paid,
          dueDate: draft.dueDate || null,
          chequeNumber: draft.chequeNumber || null,
          chequeDate: chequeDateFor(draft),
        }));
        dispatch(showSuccess('expenses.updated'));
        load();
        return true;
      } catch (e) {
        dispatch(showError(e));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [dispatch, load, run],
  );

  const togglePaid = useCallback(
    async (expense: SupplierExpense) => {
      try {
        await setExpensePaid(expense.id, !expense.paid);
        load();
      } catch (e) {
        dispatch(showError(e));
      }
    },
    [dispatch, load],
  );

  const remove = useCallback(
    async (expense: SupplierExpense) => {
      const ok = await confirm({
        /* Says what will NOT happen, which is the part that matters: the
           provider's own record stays, and deleting here does not undo it. */
        bodyKey: expense.providerExpenseId
          ? 'expenses.confirmDeleteSynced'
          : 'expenses.confirmDelete',
        danger: true,
      });
      if (!ok) return false;
      try {
        await deleteExpense(expense.id);
        dispatch(showSuccess('expenses.deleted'));
        load();
        return true;
      } catch (e) {
        dispatch(showError(e));
        return false;
      }
    },
    [confirm, dispatch, load],
  );

  const totals = useMemo(
    () => ({
      total: rows.reduce((s, e) => s + e.total, 0),
      unpaid: rows.filter((e) => !e.paid).reduce((s, e) => s + e.total, 0),
    }),
    [rows],
  );

  /* The cards count every expense, not the filtered ones: they answer "what
     do we owe", which a search box should not change. */
  return {
    rows, shown, suppliers, busy, totals,
    filters, setFilters,
    filtered: hasFilters(filters),
    create, update, togglePaid, remove,
    /** After a save that went around create() — one with a document. */
    reload: load,
  };
}
