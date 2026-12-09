import { listExpenses, subscribeToExpenses, type SupplierExpense } from '@garage/shared';
import { useEffect, useState } from 'react';
import { showError, useAppDispatch } from '../../store';

/**
 * Loads the supplier bills, and loads them again when a bill changes.
 * The obligo report and the aging report both use the bills.
 */
export function useExpenses(): SupplierExpense[] {
  const dispatch = useAppDispatch();
  const [expenses, setExpenses] = useState<SupplierExpense[]>([]);

  useEffect(() => {
    let isMounted = true;
    const load = (): Promise<void> => listExpenses()
      .then((rows) => {
        if (isMounted) {
          setExpenses(rows);
        }
      })
      .catch((error: unknown) => {
        dispatch(showError(error));
      });

    void load();
    const unsubscribe = subscribeToExpenses(() => void load());

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, [dispatch]);

  return expenses;
}
