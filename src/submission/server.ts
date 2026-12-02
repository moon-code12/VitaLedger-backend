import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type AppointmentStatus = 'pending' | 'confirmed' | 'completed' | 'cancelled';

export interface RecordItem {
  id: string;
  patientAddress: string;
  doctorAddress: string;
  title: string;
  recordType: string;
  description?: string;
  createdAt: string;
  encrypted?: boolean;
  sharedWith: string[];
}

export interface Appointment {
  id: string;
  patientAddress: string;
  doctorAddress: string;
  doctorName: string;
  specialty: string;
  date: string;
  time: string;
  reason?: string;
  paymentMethod?: 'stellar' | 'traditional';
  status: AppointmentStatus;
  txHash?: string;
}

const doctors = [
  { id: 'doctor-1', name: 'Dr. Ada Okafor', address: 'GDOCTORADA', specialty: 'General Medicine' },
  { id: 'doctor-2', name: 'Dr. Tunde Bello', address: 'GDOCTORTUNDE', specialty: 'Cardiology' },
  { id: 'doctor-3', name: 'Dr. Amara Nwosu', address: 'GDOCTORAMARA', specialty: 'Pediatrics' },
];

const records: RecordItem[] = [];
const appointments: Appointment[] = [];
const dataDirectory = process.env.VITALEDGER_DATA_DIR;
const stateFile = dataDirectory ? join(dataDirectory, 'submission-state.json') : undefined;

function loadState(): void {
  if (!stateFile || !existsSync(stateFile)) return;
  try {
    const state = JSON.parse(readFileSync(stateFile, 'utf8')) as { records?: RecordItem[]; appointments?: Appointment[] };
    records.push(...(state.records ?? []));
    appointments.push(...(state.appointments ?? []));
  } catch {
    console.warn(`VitaLedger state file could not be read: ${stateFile}`);
  }
}

function persistState(): void {
  if (!stateFile || !dataDirectory) return;
  mkdirSync(dataDirectory, { recursive: true });
  writeFileSync(stateFile, JSON.stringify({ records, appointments }, null, 2));
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type, authorization',
  });
  res.end(payload);
}

function parsePath(url: string): string[] {
  const clean = url.split('?')[0].replace(/^\/api\/v1\/?/, '').replace(/^\//, '');
  return clean ? clean.split('/').map(decodeURIComponent) : [];
}

function query(url: string): URLSearchParams {
  return new URL(url, 'http://vitaledger.local').searchParams;
}

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function paginated<T>(items: T[], limitValue: string | null): { data: T[]; nextCursor: string | null; total: number } {
  const limit = Math.max(1, Math.min(100, Number(limitValue ?? 10) || 10));
  return { data: items.slice(0, limit), nextCursor: null, total: items.length };
}

async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type, authorization' });
    res.end();
    return;
  }

  const method = req.method ?? 'GET';
  const url = req.url ?? '/';
  const parts = parsePath(url);
  const params = query(url);

  if (parts.length === 0 || (parts.length === 1 && parts[0] === 'health')) {
    send(res, 200, { status: 'ok', service: 'vitaledger-submission-api', storage: dataDirectory ? 'file' : 'memory', timestamp: new Date().toISOString() });
    return;
  }

  if (parts[0] === 'records') {
    if (method === 'GET' && parts.length === 1) {
      const patient = params.get('patientAddress');
      const filtered = patient ? records.filter((record) => record.patientAddress === patient) : records;
      send(res, 200, params.has('limit') || params.has('cursor') ? paginated(filtered, params.get('limit')) : filtered);
      return;
    }
    if (method === 'POST' && parts.length === 1) {
      const input = await body(req);
      const record: RecordItem = {
        id: randomUUID(),
        patientAddress: String(input.patientAddress ?? ''),
        doctorAddress: String(input.doctorAddress ?? input.providerAddress ?? ''),
        title: String(input.title ?? input.recordType ?? 'Medical record'),
        recordType: String(input.recordType ?? 'clinical'),
        description: input.description ? String(input.description) : undefined,
        createdAt: new Date().toISOString(),
        sharedWith: [],
      };
      if (!record.patientAddress) return send(res, 400, { message: 'patientAddress is required' });
      records.push(record);
      persistState();
      send(res, 201, record);
      return;
    }
    if (method === 'POST' && parts[1] === 'batch') {
      const input = await body(req);
      const rows = Array.isArray(input.records) ? input.records : [];
      const imported = rows.map((row) => ({ id: randomUUID(), ...(row as object), patientAddress: String(input.patientAddress ?? ''), createdAt: new Date().toISOString(), sharedWith: [] }));
      send(res, 201, { imported: imported.length, failed: 0, records: imported });
      return;
    }
    if (method === 'POST' && parts[1] === 'encrypted') {
      send(res, 201, { id: randomUUID(), encrypted: true, createdAt: new Date().toISOString() });
      return;
    }
    if (method === 'POST' && parts.length === 3 && parts[2] === 'share') {
      const record = records.find((item) => item.id === parts[1]);
      if (!record) return send(res, 404, { message: 'Record not found' });
      const input = await body(req);
      const providerAddress = String(input.providerAddress ?? '');
      if (!providerAddress) return send(res, 400, { message: 'providerAddress is required' });
      record.sharedWith.push(providerAddress);
      persistState();
      send(res, 201, { token: randomUUID(), recordId: record.id, providerAddress, expiresAt: new Date(Date.now() + 86_400_000).toISOString() });
      return;
    }
  }

  if (parts[0] === 'doctors') {
    if (method === 'GET' && parts.length === 1) {
      const specialty = params.get('specialty');
      send(res, 200, specialty ? doctors.filter((doctor) => doctor.specialty === specialty) : doctors);
      return;
    }
    if (method === 'GET' && parts.length === 3 && parts[2] === 'slots') {
      send(res, 200, ['09:00', '10:30', '13:00', '15:30'].map((time) => ({ id: `${parts[1]}-${time}`, time, available: true })));
      return;
    }
    if (method === 'GET' && parts.length === 2 && parts[1] === 'patients') {
      send(res, 200, paginated([], params.get('limit')));
      return;
    }
  }

  if (parts[0] === 'appointments') {
    if (method === 'GET' && parts.length === 1) {
      const address = params.get('address');
      send(res, 200, appointments.filter((item) => !address || item.patientAddress === address || item.doctorAddress === address));
      return;
    }
    if (method === 'POST' && parts.length === 1) {
      const input = await body(req);
      const doctor = doctors.find((item) => item.address === input.doctorAddress || item.id === input.doctorId);
      const appointment: Appointment = {
        id: randomUUID(), patientAddress: String(input.patientAddress ?? ''), doctorAddress: String(input.doctorAddress ?? doctor?.address ?? ''),
        doctorName: String(input.doctorName ?? doctor?.name ?? 'VitaLedger Provider'), specialty: String(input.specialty ?? doctor?.specialty ?? 'General Medicine'),
        date: String(input.date ?? ''), time: String(input.time ?? ''), reason: input.reason ? String(input.reason) : undefined,
        paymentMethod: input.paymentMethod === 'stellar' ? 'stellar' : 'traditional', status: 'pending',
      };
      if (!appointment.patientAddress || !appointment.date || !appointment.time) return send(res, 400, { message: 'patientAddress, date, and time are required' });
      appointments.push(appointment);
      persistState();
      send(res, 201, appointment);
      return;
    }
    if (parts.length === 3 && method === 'PATCH') {
      const appointment = appointments.find((item) => item.id === parts[1]);
      if (!appointment) return send(res, 404, { message: 'Appointment not found' });
      if (parts[2] === 'cancel') appointment.status = 'cancelled';
      if (parts[2] === 'status') appointment.status = String((await body(req)).status ?? appointment.status) as AppointmentStatus;
      persistState();
      send(res, 200, appointment);
      return;
    }
  }

  if (parts[0] === 'users' && parts[2] === 'role') return send(res, 200, { role: 'patient' });
  if (parts[0] === 'hospital') {
    if (parts[1] === 'metrics') return send(res, 200, { totalPatients: 0, activeStaff: 0, recordsToday: records.length, appointmentsToday: appointments.length });
    if (parts[1] === 'staff' && method === 'GET') return send(res, 200, []);
    if (parts[1] === 'admissions') return send(res, 200, []);
    if (parts[1] === 'compliance') return send(res, 200, []);
    if (parts[1] === 'staff' && parts[2] === 'bulk') return send(res, 200, { updated: 0 });
  }

  send(res, 404, { message: 'Route not found', path: url });
}

export function createSubmissionServer(): Server {
  loadState();
  return createServer((req, res) => { route(req, res).catch(() => send(res, 500, { message: 'Internal server error' })); });
}

if (require.main === module) {
  const port = Number(process.env.PORT ?? 3000);
  createSubmissionServer().listen(port, () => console.log(`VitaLedger submission API listening on http://localhost:${port}`));
}
