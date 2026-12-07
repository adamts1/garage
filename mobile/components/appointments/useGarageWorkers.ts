import { useEffect, useState } from 'react';
import { listWorkers, type Worker } from '@garage/shared';

/**
 * The staff of the garage, read one time when the screen opens.
 * An empty list is a valid answer: a garage with no staff books with no worker.
 */
export function useGarageWorkers(): Worker[] {
  const [workers, setWorkers] = useState<Worker[]>([]);

  useEffect((): (() => void) => {
    let isCurrent = true;

    listWorkers()
      .then((rows: Worker[]): void => {
        if (isCurrent) {
          setWorkers(rows);
        }
      })
      .catch((): void => {});

    return (): void => {
      isCurrent = false;
    };
  }, []);

  return workers;
}
