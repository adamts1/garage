import type { Ticket } from '@garage/shared';
import { describe, expect, it } from 'vitest';
import { carVisits } from './carHistory';

const ticket = (over: Partial<Ticket>): Ticket => ({ k: 'GAR-1', carId: null, createdAtISO: '', ...over } as Ticket);

describe('carVisits', () => {
  it('keeps only the tickets of the car, and adds the imported ones', () => {
    const tickets: Ticket[] = [
      ticket({ k: 'GAR-1', carId: 'car-a', createdAtISO: '2026-01-01' }),
      ticket({ k: 'GAR-2', carId: 'car-b', createdAtISO: '2026-02-01' }),
    ];
    const legacy: Ticket[] = [ticket({ k: 'RB-9', carId: 'car-a', createdAtISO: '2025-05-01' })];

    expect(carVisits(tickets, legacy, 'car-a').map((visit) => visit.k)).toEqual(['GAR-1', 'RB-9']);
  });

  it('puts the newest visit first, and breaks a tie by the number', () => {
    const tickets: Ticket[] = [
      ticket({ k: 'GAR-3', carId: 'car-a', createdAtISO: '2026-03-01' }),
      ticket({ k: 'GAR-10', carId: 'car-a', createdAtISO: '2026-03-01' }),
      ticket({ k: 'GAR-20', carId: 'car-a', createdAtISO: '2026-04-01' }),
    ];

    expect(carVisits(tickets, [], 'car-a').map((visit) => visit.k)).toEqual(['GAR-20', 'GAR-10', 'GAR-3']);
  });
});
