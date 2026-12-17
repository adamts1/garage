// @vitest-environment jsdom
import type { Appointment, AppointmentDraft, Worker } from '@garage/shared';
import { configureStore } from '@reduxjs/toolkit';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ isConfigured: true }));

const listAppointments = vi.fn();
const createAppointment = vi.fn();
const setAppointmentStatus = vi.fn();
const searchCustomers = vi.fn();
const searchCars = vi.fn();
const ownersOfPlate = vi.fn();
vi.mock('@garage/shared', async (importActual) => ({
  ...(await importActual<typeof import('@garage/shared')>()),
  listAppointments: (...args: unknown[]) => listAppointments(...args),
  createAppointment: (...args: unknown[]) => createAppointment(...args),
  setAppointmentStatus: (...args: unknown[]) => setAppointmentStatus(...args),
  subscribeToAppointments: vi.fn(() => () => {}),
  searchCustomers: (...args: unknown[]) => searchCustomers(...args),
  searchCars: (...args: unknown[]) => searchCars(...args),
  ownersOfPlate: (...args: unknown[]) => ownersOfPlate(...args),
}));

const { AppointmentStatus, fromJerusalem } = await import('@garage/shared');
await import('../../i18n');
const { default: SchedulePage } = await import('./SchedulePage');
const { default: toast } = await import('../../store/toastSlice');
const { default: modal } = await import('../../store/modalSlice');

/** Tuesday. The week of this day runs from Sunday 6 December to Saturday 12 December. */
const DAY = '2026-12-08';

const worker: Worker = {
  id: 'w1', code: 'dk', name: 'דני המכונאי', initials: 'דמ', color: '#3e5c76', position: 0, active: true, userId: null,
  avatarPath: null, avatarUpdatedAt: null,
};

function appointment(id: string, time: string, over: Partial<Appointment> = {}): Appointment {
  return {
    id,
    startsAt: fromJerusalem(DAY, time),
    durationMinutes: 60,
    customerId: null,
    carId: null,
    customerName: `לקוח ${id}`,
    customerPhone: '050-1234567',
    plate: '12-345-67',
    description: null,
    notes: null,
    workerId: 'w1',
    status: AppointmentStatus.Scheduled,
    color: '#3e5c76',
    ticketId: null,
    ticketKey: null,
    createdAt: '',
    cancelledAt: null,
    cancelReason: null,
    ...over,
  };
}

/** Shows the state that the new-ticket page gets, so a test can read it. */
function NewTicketProbe() {
  const location = useLocation();
  return <div data-testid="new-ticket">{JSON.stringify(location.state)}</div>;
}

const onOpenTicket = vi.fn();

function renderPage(address: string): void {
  render(
    <Provider store={configureStore({ reducer: { toast, modal } })}>
      <MemoryRouter initialEntries={[address]}>
        <Routes>
          <Route path="/schedule" element={<SchedulePage workers={[worker]} onOpenTicket={onOpenTicket} />} />
          <Route path="/tickets/new" element={<NewTicketProbe />} />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );
}

beforeEach(() => {
  listAppointments.mockReset();
  createAppointment.mockReset();
  setAppointmentStatus.mockReset();
  onOpenTicket.mockReset();
  searchCustomers.mockReset().mockResolvedValue({ rows: [], total: 0 });
  searchCars.mockReset().mockResolvedValue({ rows: [], total: 0 });
  ownersOfPlate.mockReset().mockResolvedValue([]);
});

afterEach(cleanup);

describe('the appointment diary', () => {
  it('asks for one week, from Sunday midnight in Israel to the next Sunday', async () => {
    listAppointments.mockResolvedValue([]);
    renderPage(`/schedule?day=${DAY}`);

    await waitFor(() => expect(listAppointments).toHaveBeenCalled());
    expect(listAppointments).toHaveBeenLastCalledWith('2026-12-05T22:00:00.000Z', '2026-12-12T22:00:00.000Z');
    expect(screen.getByText('6.12 - 12.12.2026')).toBeTruthy();
  });

  it('asks for one day on the hour axis', async () => {
    listAppointments.mockResolvedValue([]);
    renderPage(`/schedule?day=${DAY}&view=day`);

    await waitFor(() => expect(listAppointments).toHaveBeenCalled());
    expect(listAppointments).toHaveBeenLastCalledWith('2026-12-07T22:00:00.000Z', '2026-12-08T22:00:00.000Z');
    expect(screen.getByText('יום שלישי 8.12.2026')).toBeTruthy();
  });

  it('shows an appointment with its time, its plate and its worker', async () => {
    listAppointments.mockResolvedValue([appointment('a', '09:30')]);
    renderPage(`/schedule?day=${DAY}`);

    expect(await screen.findByText('לקוח a')).toBeTruthy();
    expect(screen.getByText('09:30-10:30')).toBeTruthy();
    expect(screen.getByText('12-345-67')).toBeTruthy();
    expect(screen.getByText('דני המכונאי')).toBeTruthy();
  });

  it('hides a cancelled appointment until a person asks for it', async () => {
    listAppointments.mockResolvedValue([
      appointment('a', '09:00'),
      appointment('b', '11:00', { status: AppointmentStatus.Cancelled }),
    ]);
    renderPage(`/schedule?day=${DAY}`);

    await screen.findByText('לקוח a');
    expect(screen.queryByText('לקוח b')).toBeNull();

    fireEvent.click(screen.getByLabelText('הצג תורים מבוטלים'));
    expect(screen.getByText('לקוח b')).toBeTruthy();
    expect(screen.getByText('בוטל')).toBeTruthy();
  });

  it('moves one week ahead and back to today', async () => {
    listAppointments.mockResolvedValue([]);
    renderPage(`/schedule?day=${DAY}`);
    await waitFor(() => expect(listAppointments).toHaveBeenCalled());

    fireEvent.click(screen.getByLabelText('השבוע הבא'));
    await waitFor(() =>
      expect(listAppointments).toHaveBeenLastCalledWith('2026-12-12T22:00:00.000Z', '2026-12-19T22:00:00.000Z'));

    fireEvent.click(screen.getByLabelText('השבוע הקודם'));
    await waitFor(() =>
      expect(listAppointments).toHaveBeenLastCalledWith('2026-12-05T22:00:00.000Z', '2026-12-12T22:00:00.000Z'));
  });
});

describe('a new appointment', () => {
  const openNew = async (): Promise<void> => {
    listAppointments.mockResolvedValue([appointment('busy', '10:00')]);
    renderPage(`/schedule?day=${DAY}&view=day`);
    await screen.findByText('לקוח busy');
    fireEvent.click(screen.getByText('תור חדש ＋'));
    await screen.findByText('שם הלקוח');
  };

  it('does not save without a name, and says why', async () => {
    await openNew();
    await act(async () => { fireEvent.click(screen.getByText('שמור')); });

    expect(screen.getByText('חסר שם לקוח')).toBeTruthy();
    expect(createAppointment).not.toHaveBeenCalled();
  });

  it('saves the day and the time as an instant, with one hour as the duration', async () => {
    createAppointment.mockImplementation(async (draft: AppointmentDraft) => ({ ...appointment('new', '14:00'), ...draft }));
    await openNew();

    fireEvent.change(screen.getByLabelText(/שם הלקוח/), { target: { value: 'דנה כהן' } });
    fireEvent.change(screen.getByLabelText(/שעה/), { target: { value: '14:00' } });
    await act(async () => { fireEvent.click(screen.getByText('שמור')); });

    expect(createAppointment).toHaveBeenCalledWith(expect.objectContaining({
      startsAt: '2026-12-08T12:00:00.000Z',
      durationMinutes: 60,
      customerName: 'דנה כהן',
      customerId: null,
      workerId: null,
    }));
  });

  it('warns about another appointment of the same worker, and still saves', async () => {
    createAppointment.mockImplementation(async (draft: AppointmentDraft) => ({ ...appointment('new', '10:30'), ...draft }));
    await openNew();

    fireEvent.change(screen.getByLabelText(/שם הלקוח/), { target: { value: 'דנה כהן' } });
    fireEvent.change(screen.getByLabelText(/שעה/), { target: { value: '10:30' } });
    expect(screen.queryByText('שימו לב: לעובד הזה כבר יש תור באותו זמן')).toBeNull();

    fireEvent.change(screen.getByLabelText(/עובד אחראי/), { target: { value: 'w1' } });
    expect(await screen.findByText('שימו לב: לעובד הזה כבר יש תור באותו זמן')).toBeTruthy();
    expect(screen.getByText('10:00 - לקוח busy')).toBeTruthy();

    await act(async () => { fireEvent.click(screen.getByText('שמור')); });
    expect(createAppointment).toHaveBeenCalledWith(expect.objectContaining({ workerId: 'w1' }));
  });
});

describe('the search of the name and of the plate', () => {
  const openNew = async (): Promise<void> => {
    listAppointments.mockResolvedValue([]);
    renderPage(`/schedule?day=${DAY}&view=day`);
    fireEvent.click(await screen.findByText('תור חדש ＋'));
    await screen.findByText('שם הלקוח');
  };

  it('offers the customers that match the typed name, and a pick fills the phone and the only car', async () => {
    searchCustomers.mockResolvedValue({
      rows: [{
        id: 'c1',
        name: 'דנה כהן',
        phone: '050-1234567',
        vehicles: [{ id: 'v1', plate: '12-345-67', car_id: 'car1' }],
      }],
      total: 1,
    });
    createAppointment.mockImplementation(async (draft: AppointmentDraft) => ({ ...appointment('new', '14:00'), ...draft }));
    await openNew();

    const name: HTMLElement = screen.getByLabelText(/שם הלקוח/);
    fireEvent.focus(name);
    fireEvent.change(name, { target: { value: 'דנ' } });
    fireEvent.click(await screen.findByText('050-1234567 · 12-345-67'));

    expect(searchCustomers).toHaveBeenCalledWith(expect.objectContaining({ query: 'דנ' }));
    expect((screen.getByLabelText(/טלפון/) as HTMLInputElement).value).toBe('050-1234567');
    expect((screen.getByLabelText(/מספר רישוי/) as HTMLInputElement).value).toBe('12-345-67');

    await act(async () => { fireEvent.click(screen.getByText('שמור')); });
    expect(createAppointment).toHaveBeenCalledWith(expect.objectContaining({
      customerId: 'c1',
      customerName: 'דנה כהן',
      carId: 'car1',
      plate: '12-345-67',
    }));
  });

  it('offers the cars that match the typed plate, and a pick brings the customer of the car', async () => {
    searchCars.mockResolvedValue({
      rows: [{
        id: 'car1',
        plate: '12-345-67',
        manufacturer: 'טויוטה',
        model: 'קורולה',
        year: null,
        km: null,
        vehicle_code: null,
        owners: [{ id: 'c1', name: 'דנה כהן', phone: '050-1234567' }],
      }],
      total: 1,
    });
    ownersOfPlate.mockResolvedValue([{
      vehicle: { id: 'v1', plate: '12-345-67', car_id: 'car1' },
      customer: { id: 'c1', name: 'דנה כהן', phone: '050-1234567' },
    }]);
    await openNew();

    const plate: HTMLElement = screen.getByLabelText(/מספר רישוי/);
    fireEvent.focus(plate);
    fireEvent.change(plate, { target: { value: '12-3' } });
    fireEvent.click(await screen.findByText('טויוטה קורולה · דנה כהן'));

    expect(searchCars).toHaveBeenCalledWith(expect.objectContaining({ query: '12-3' }));
    expect((plate as HTMLInputElement).value).toBe('12-345-67');
    await waitFor(() => expect((screen.getByLabelText(/שם הלקוח/) as HTMLInputElement).value).toBe('דנה כהן'));
    expect(screen.getByText('רכב מוכר במערכת')).toBeTruthy();
  });

  it('does not search for one character', async () => {
    await openNew();

    const name: HTMLElement = screen.getByLabelText(/שם הלקוח/);
    fireEvent.focus(name);
    fireEvent.change(name, { target: { value: 'ד' } });
    await new Promise((resolve) => setTimeout(resolve, 400));

    expect(searchCustomers).not.toHaveBeenCalled();
  });
});

describe('a saved appointment', () => {
  it('marks the customer as arrived and opens a new ticket with the values of the appointment', async () => {
    const booked: Appointment = appointment('a', '09:00', { customerId: 'c1', description: 'טיפול' });
    listAppointments.mockResolvedValue([booked]);
    setAppointmentStatus.mockResolvedValue({ ...booked, status: AppointmentStatus.Arrived });
    renderPage(`/schedule?day=${DAY}&view=day&open=a`);

    fireEvent.click(await screen.findByText('הגיע - פתח כרטיס עבודה'));

    const probe: HTMLElement = await screen.findByTestId('new-ticket');
    expect(setAppointmentStatus).toHaveBeenCalledWith('a', AppointmentStatus.Arrived);
    expect(JSON.parse(probe.textContent ?? '')).toEqual({
      prefill: {
        appointmentId: 'a',
        customerId: 'c1',
        customerName: 'לקוח a',
        customerPhone: '050-1234567',
        plate: '12-345-67',
        details: 'טיפול',
        workerCode: 'dk',
      },
    });
  });

  it('offers the linked ticket and no other step when a ticket is open', async () => {
    listAppointments.mockResolvedValue([
      appointment('a', '09:00', { status: AppointmentStatus.Arrived, ticketId: 't1', ticketKey: 'GAR-7' }),
    ]);
    renderPage(`/schedule?day=${DAY}&view=day&open=a`);

    fireEvent.click(await screen.findByText('פתח את הכרטיס GAR-7'));

    expect(onOpenTicket).toHaveBeenCalledWith('GAR-7');
    expect(screen.queryByText('לא הגיע')).toBeNull();
    expect(screen.queryByText('פתח כרטיס עבודה')).toBeNull();
  });

  it('links the reminder to WhatsApp with the number of the customer', async () => {
    listAppointments.mockResolvedValue([appointment('a', '09:00')]);
    renderPage(`/schedule?day=${DAY}&view=day&open=a`);

    const link: HTMLElement = await screen.findByText('תזכורת בווטסאפ');
    const address: string = link.closest('a')?.getAttribute('href') ?? '';

    expect(address.startsWith('https://api.whatsapp.com/send?phone=972501234567&text=')).toBe(true);
    expect(decodeURIComponent(address)).toContain('בשעה 09:00');
  });

  it('shows a cancelled appointment as read only, with the reason', async () => {
    listAppointments.mockResolvedValue([
      appointment('a', '09:00', { status: AppointmentStatus.Cancelled, cancelReason: 'הלקוח ביטל' }),
    ]);
    renderPage(`/schedule?day=${DAY}&view=day&open=a`);

    expect(await screen.findByText('סיבה: הלקוח ביטל')).toBeTruthy();
    expect(screen.queryByText('שמור')).toBeNull();
    expect(screen.queryByText('בטל תור')).toBeNull();
  });
});
