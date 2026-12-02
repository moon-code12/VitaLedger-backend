import { createSubmissionServer } from './server';
import { request } from 'node:http';

function call(base: string, path: string, options: { method?: string; body?: unknown } = {}): Promise<{ status: number; json: () => Promise<unknown> }> {
  return new Promise((resolve, reject) => {
    const body = options.body === undefined ? undefined : JSON.stringify(options.body);
    const req = request(`${base}${path}`, { method: options.method ?? 'GET', headers: body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } : undefined }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, json: async () => JSON.parse(Buffer.concat(chunks).toString('utf8')) }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

const server = createSubmissionServer();
server.listen(0, async () => {
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Unable to determine smoke-test port');
  const base = `http://127.0.0.1:${address.port}`;
  const health = await call(base, '/api/v1/health');
  if (health.status !== 200) throw new Error(`Health check failed: ${health.status}`);
  const created = await call(base, '/api/v1/records', { method: 'POST', body: { patientAddress: 'GPATIENT', title: 'Smoke record' } });
  if (created.status !== 201) throw new Error(`Record creation failed: ${created.status}`);
  const records = await call(base, '/api/v1/records?patientAddress=GPATIENT');
  const data = await records.json() as unknown[];
  if (!Array.isArray(data) || data.length !== 1) throw new Error('Record listing failed');
  server.close(() => console.log('VitaLedger submission API smoke test passed'));
});
