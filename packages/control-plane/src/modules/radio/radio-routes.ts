import {
  geoRevision,
  mapsPermission,
  radioBatchLimit,
  radioJsonLimit,
  radioOrigins,
  radioPermission,
  radioPreferences,
  radioRecordInput,
  radioRecordKinds,
  radioReferenceSettings,
  type RadioRecordInput,
} from '@dkturbo/contracts';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Kysely } from 'kysely';
import { z } from 'zod';

import type { Database } from '../../infrastructure/postgres/database.js';
import type {
  RequireAccessPermission,
  RequireOwnerActor,
} from '../../transport/http/create-http-server.js';
import { GeoConflictError, GeoQuotaError, GeoStore } from '../maps/geo-store.js';
import type { RadioEngine } from './radio-engine.js';
import { RadioReferenceService } from './reference-service.js';
import { RadioQuotaError, RadioStore } from './radio-store.js';

const pathId = z.object({ id: z.uuid() });
const query = z.object({
  kind: z.enum(radioRecordKinds),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().max(100).optional(),
  origin: z.enum(radioOrigins).optional(),
  stationId: z.uuid().optional(),
  favorite: z.literal('true').optional(),
  cursor: z
    .string()
    .max(70)
    .refine((value) => {
      const [date, id, extra] = value.split('_');
      return !extra && z.iso.datetime().safeParse(date).success && z.uuid().safeParse(id).success;
    })
    .optional(),
});
const fileImport = z.object({
  reference: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[^\0]+$/u),
  records: z.array(radioRecordInput).min(1).max(radioBatchLimit),
});
const bodyOptions = { bodyLimit: radioJsonLimit };

function positiveInteger(value: string | undefined, min: number, max: number, fallback: number) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

function invalid(reply: FastifyReply, error?: z.ZodError) {
  return reply.code(400).send({
    error: 'invalid_radio_input',
    ...(error && { details: error.issues.map(({ path, message }) => ({ path, message })) }),
  });
}

function writable(record: RadioRecordInput) {
  return (
    record.origin.kind !== 'hardware' &&
    (record.kind !== 'observation' || !record.capture || record.origin.kind === 'synthetic')
  );
}

export function registerRadioRoutes(
  app: FastifyInstance,
  database: Kysely<Database>,
  authorize: RequireAccessPermission,
  engine: RadioEngine,
  requireOwner: RequireOwnerActor,
) {
  const reference = new RadioReferenceService(database);
  const geo = new GeoStore(database, 'maps');
  const radioGeo = new GeoStore(database, 'radio');
  const store = new RadioStore(database, engine, {
    limitBytes: positiveInteger(
      process.env.RADIO_STORAGE_LIMIT_BYTES,
      1024,
      64 * 1024 * 1024,
      8 * 1024 * 1024,
    ),
    captureDays: positiveInteger(process.env.RADIO_CAPTURE_RETENTION_DAYS, 1, 365, 30),
  });

  void app.register(
    (radio, _options, done) => {
      const actors = new WeakMap<FastifyRequest, string>();
      radio.addHook('onRequest', async (request, reply) => {
        reply.header('Cache-Control', 'private, no-store');
        if (
          request.method !== 'GET' &&
          request.method !== 'HEAD' &&
          ['cross-site', 'same-site'].includes(String(request.headers['sec-fetch-site']))
        ) {
          return reply.code(403).send({ error: 'authorization_denied' });
        }
        const actor = await authorize(request, reply, radioPermission);
        if (actor) actors.set(request, actor.id);
      });
      const owner = (request: FastifyRequest) => actors.get(request)!;

      radio.setErrorHandler((error, request, reply) => {
        if (error instanceof GeoConflictError)
          return reply.code(409).send({ error: 'geo_revision_conflict' });
        if (error instanceof RadioQuotaError || error instanceof GeoQuotaError)
          return reply.code(409).send({ error: 'radio_quota_exceeded' });
        const status = (error as { statusCode?: number }).statusCode ?? 500;
        if (status < 500) return reply.code(status).send({ error: 'invalid_radio_request' });
        request.log.error(error);
        return reply.code(503).send({ error: 'radio_unavailable' });
      });

      async function checkLinks(
        request: FastifyRequest,
        reply: FastifyReply,
        input: RadioRecordInput,
        previous?: Awaited<ReturnType<RadioStore['get']>>,
      ) {
        if (
          input.kind === 'observation' &&
          input.placeId &&
          !(previous?.kind === 'observation' && previous.placeId === input.placeId)
        ) {
          if (await radioGeo.get(owner(request), input.placeId)) return true;
          if (!(await authorize(request, reply, mapsPermission))) return false;
          if (!(await geo.get(owner(request), input.placeId))) {
            invalid(reply);
            return false;
          }
        }
        if (
          input.kind === 'qso' &&
          input.stationId &&
          !(previous?.kind === 'qso' && previous.stationId === input.stationId)
        ) {
          if ((await store.get(owner(request), input.stationId))?.kind !== 'station') {
            invalid(reply);
            return false;
          }
        }
        return true;
      }

      radio.get('/reference', (request) => reference.read(owner(request)));
      radio.get('/geo-layer', (request) => reference.layer(owner(request)));
      radio.patch('/reference', bodyOptions, async (request, reply) => {
        const input = radioReferenceSettings
          .pick({ favorites: true, notes: true })
          .partial()
          .strict()
          .safeParse(request.body);
        if (!input.success) return invalid(reply, input.error);
        const { favorites, notes } = input.data;
        return reference.save(owner(request), {
          ...(favorites ? { favorites } : {}),
          ...(notes !== undefined ? { notes } : {}),
        });
      });
      radio.post('/reference/import-personal', async (request, reply) => {
        if (!(await requireOwner(request, reply))) return;
        return reference.importPersonal(owner(request));
      });

      radio.get('/overview', (request) => store.overview(owner(request)));
      radio.get('/settings', (request) => store.preferences(owner(request)));
      radio.put('/settings', bodyOptions, async (request, reply) => {
        const parsed = radioPreferences.safeParse(request.body);
        if (!parsed.success) return invalid(reply, parsed.error);
        return store.savePreferences(owner(request), parsed.data);
      });
      radio.patch('/settings', bodyOptions, async (request, reply) => {
        const parsed = radioPreferences.partial().strict().safeParse(request.body);
        if (!parsed.success) return invalid(reply, parsed.error);
        const { spectrum, laboratory } = parsed.data;
        if (!spectrum && !laboratory) return invalid(reply);
        return store.savePreferences(owner(request), {
          ...(spectrum ? { spectrum } : {}),
          ...(laboratory ? { laboratory } : {}),
        });
      });
      radio.get('/records', async (request, reply) => {
        const parsed = query.safeParse(request.query);
        if (!parsed.success) return invalid(reply, parsed.error);
        return store.list(owner(request), parsed.data);
      });
      radio.post('/records', bodyOptions, async (request, reply) => {
        const parsed = radioRecordInput.safeParse(request.body);
        if (!parsed.success) return invalid(reply, parsed.error);
        if (!writable(parsed.data)) return invalid(reply);
        if (!(await checkLinks(request, reply, parsed.data))) return;
        const [record] = await store.create(owner(request), [parsed.data]);
        return reply.code(201).send(record);
      });
      radio.post('/imports', bodyOptions, async (request, reply) => {
        const parsed = fileImport.safeParse(request.body);
        if (!parsed.success) return invalid(reply, parsed.error);
        const records = parsed.data.records.map((record): RadioRecordInput => {
          if (record.origin.kind === 'synthetic' || record.origin.kind === 'simulation')
            return record;
          const reference = `${parsed.data.reference} · ${record.origin.reference}`.slice(0, 250);
          return { ...record, origin: { kind: 'imported', reference } };
        });
        if (
          records.some((record) => !writable(record)) ||
          (records.some((record) => record.kind === 'place') &&
            records.some((record) => record.kind !== 'place'))
        )
          return invalid(reply);
        for (const record of records) if (!(await checkLinks(request, reply, record))) return;
        const saved = await store.create(owner(request), records, true);
        return reply
          .code(201)
          .send({ count: saved.length, skipped: records.length - saved.length });
      });
      radio.get('/records/:id', async (request, reply) => {
        const params = pathId.safeParse(request.params);
        if (!params.success) return invalid(reply, params.error);
        return (
          (await store.get(owner(request), params.data.id)) ??
          reply.code(404).send({ error: 'radio_not_found' })
        );
      });
      radio.put('/records/:id', bodyOptions, async (request, reply) => {
        const params = pathId.safeParse(request.params);
        const parsed = radioRecordInput.safeParse(request.body);
        if (!params.success) return invalid(reply, params.error);
        if (!parsed.success) return invalid(reply, parsed.error);
        if (!writable(parsed.data)) return invalid(reply);
        const previous = await store.get(owner(request), params.data.id);
        if (!previous) return reply.code(404).send({ error: 'radio_not_found' });
        if (!(await checkLinks(request, reply, parsed.data, previous))) return;
        const revision = geoRevision.optional().safeParse(request.headers['if-match']);
        if (!revision.success) return invalid(reply, revision.error);
        return (
          (await store.update(owner(request), params.data.id, parsed.data, revision.data)) ??
          reply.code(404).send({ error: 'radio_not_found' })
        );
      });
      radio.delete('/records/:id', async (request, reply) => {
        const params = pathId.safeParse(request.params);
        if (!params.success) return invalid(reply, params.error);
        const revision = geoRevision.optional().safeParse(request.headers['if-match']);
        if (!revision.success) return invalid(reply, revision.error);
        return (await store.remove(owner(request), params.data.id, revision.data))
          ? reply.code(204).send()
          : reply.code(404).send({ error: 'radio_not_found' });
      });
      done();
    },
    { prefix: '/api/radio' },
  );
}
