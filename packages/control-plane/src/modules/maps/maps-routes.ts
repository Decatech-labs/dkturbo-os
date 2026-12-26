import {
  geoPlaceInput,
  geoRevision,
  mapsPermission,
  radioBatchLimit,
  radioJsonLimit,
} from '@dkturbo/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Kysely } from 'kysely';
import { z } from 'zod';
import type { Database } from '../../infrastructure/postgres/database.js';
import type { RequireAccessPermission } from '../../transport/http/create-http-server.js';
import { GeoConflictError, GeoQuotaError, GeoStore } from './geo-store.js';

const item = z.object({ id: z.uuid() });
const query = z.object({
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(40).default(20),
  cursor: z
    .string()
    .max(70)
    .refine((value) => {
      const [date, id, extra] = value.split('_');
      return (
        extra === undefined && geoRevision.safeParse(date).success && z.uuid().safeParse(id).success
      );
    })
    .optional(),
});
const file = z.object({
  reference: z.string().trim().min(1).max(120),
  places: z.array(geoPlaceInput).min(1).max(radioBatchLimit),
});
const body = { bodyLimit: radioJsonLimit };

export function registerMapsRoutes(
  app: FastifyInstance,
  database: Kysely<Database>,
  authorize: RequireAccessPermission,
) {
  const store = new GeoStore(database, 'maps');
  void app.register(
    (maps, _opts, done) => {
      const owners = new WeakMap<FastifyRequest, string>();
      const owner = (req: FastifyRequest) => owners.get(req)!;
      maps.addHook('onRequest', async (req, reply) => {
        reply.header('Cache-Control', 'private, no-store');
        if (
          req.method !== 'GET' &&
          req.method !== 'HEAD' &&
          ['same-site', 'cross-site'].includes(String(req.headers['sec-fetch-site']))
        ) {
          return reply.code(403).send({ error: 'authorization_denied' });
        }
        const actor = await authorize(req, reply, mapsPermission);
        if (actor) owners.set(req, actor.id);
      });
      maps.setErrorHandler((error, req, reply) => {
        if (error instanceof GeoConflictError)
          return reply.code(409).send({ error: 'geo_revision_conflict' });
        if (error instanceof GeoQuotaError) return reply.code(409).send({ error: 'geo_quota' });
        const status = (error as { statusCode?: number }).statusCode ?? 500;
        if (status < 500) return reply.code(status).send({ error: 'invalid_map_request' });
        req.log.error(error);
        return reply.code(503).send({ error: 'geo_unavailable' });
      });
      maps.get('/places', async (req, reply) => {
        const parsed = query.safeParse(req.query);
        return parsed.success
          ? store.list(owner(req), parsed.data)
          : reply.code(400).send({ error: 'invalid_map_query' });
      });
      maps.get('/places/:id', async (req, reply) => {
        const params = item.safeParse(req.params);
        if (!params.success) return reply.code(400).send({ error: 'invalid_map_request' });
        return (
          (await store.get(owner(req), params.data.id)) ??
          reply.code(404).send({ error: 'geo_not_found' })
        );
      });
      maps.post('/places', body, async (req, reply) => {
        const input = geoPlaceInput.safeParse(req.body);
        if (!input.success || input.data.origin.kind === 'hardware')
          return reply.code(400).send({ error: 'invalid_map_input' });
        const [saved] = await store.create(owner(req), [input.data]);
        return reply.code(201).send(saved);
      });
      maps.put('/places/:id', body, async (req, reply) => {
        const params = item.safeParse(req.params);
        const input = geoPlaceInput.safeParse(req.body);
        const revision = geoRevision.safeParse(req.headers['if-match']);
        if (
          !params.success ||
          !input.success ||
          !revision.success ||
          input.data.origin.kind === 'hardware'
        ) {
          return reply.code(400).send({ error: 'invalid_map_input' });
        }
        return (
          (await store.update(owner(req), params.data.id, input.data, revision.data)) ??
          reply.code(404).send({ error: 'geo_not_found' })
        );
      });
      maps.delete('/places/:id', async (req, reply) => {
        const params = item.safeParse(req.params);
        const revision = geoRevision.safeParse(req.headers['if-match']);
        if (!params.success || !revision.success)
          return reply.code(400).send({ error: 'invalid_map_input' });
        return (await store.remove(owner(req), params.data.id, revision.data))
          ? reply.code(204).send()
          : reply.code(404).send({ error: 'geo_not_found' });
      });
      maps.post('/imports', body, async (req, reply) => {
        const input = file.safeParse(req.body);
        if (!input.success) return reply.code(400).send({ error: 'invalid_map_input' });
        const saved = await store.create(
          owner(req),
          input.data.places.map((place) => ({
            ...place,
            origin: {
              kind: 'imported',
              reference: `${input.data.reference} · ${place.origin.reference}`.slice(0, 250),
            },
            details: { ...place.details, method: 'imported' },
          })),
          true,
        );
        return reply
          .code(201)
          .send({ count: saved.length, skipped: input.data.places.length - saved.length });
      });
      done();
    },
    { prefix: '/api/maps' },
  );
}
