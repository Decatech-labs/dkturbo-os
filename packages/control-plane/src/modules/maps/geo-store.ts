import { createHash, randomUUID } from 'node:crypto';
import { sql, type Kysely, type Selectable } from 'kysely';
import type { GeoPlace, GeoPlaceInput, RadioRecordInput } from '@dkturbo/contracts';
import type { Database, GeoPlaceTable } from '../../infrastructure/postgres/database.js';

export class GeoQuotaError extends Error {}
export class GeoConflictError extends Error {}

type Row = Selectable<GeoPlaceTable>;
type ListFilter = {
  limit: number;
  q?: string | undefined;
  cursor?: string | undefined;
  origin?: string | undefined;
};
type Scope = 'maps' | 'radio';

function record(row: Row): GeoPlace {
  return {
    ...row.payload,
    id: row.id,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export function importKey(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function radioImportKey(record: RadioRecordInput) {
  if (record.kind === 'qso') {
    return importKey([
      record.kind,
      record.call,
      new Date(record.contactedAt).toISOString(),
      record.frequencyHz,
      record.band,
      record.mode,
      record.submode,
    ]);
  }
  if (record.kind === 'place') return importKey([record.kind, record.name, record.geometry]);
  const { origin: _origin, ...content } = record;
  return importKey(content);
}

export class GeoStore {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly scope: Scope,
  ) {}

  private rows(owner: string, db = this.db) {
    const rows = db.selectFrom('geo.places').where('owner_id', '=', owner);
    return this.scope === 'radio' ? rows.where('radio_visible', '=', true) : rows;
  }

  async list(owner: string, filter: ListFilter) {
    let rows = this.rows(owner).selectAll();
    if (filter.q)
      rows = rows.where(
        sql<boolean>`strpos(lower((payload - 'geometry')::text), lower(${filter.q})) > 0`,
      );
    if (filter.origin) rows = rows.where(sql`payload#>>'{origin,kind}'`, '=', filter.origin);
    if (filter.cursor) {
      const [date, id] = filter.cursor.split('_');
      rows = rows.where(sql<boolean>`(created_at,id) < (${date}::timestamptz,${id}::uuid)`);
    }
    const items = await rows
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .limit(filter.limit + 1)
      .execute();
    const records = items.slice(0, filter.limit).map(record);
    const last = records.at(-1);
    return {
      records,
      next: last && items.length > filter.limit ? `${last.createdAt}_${last.id}` : null,
    };
  }

  async get(owner: string, id: string, db = this.db) {
    const row = await this.rows(owner, db).where('id', '=', id).selectAll().executeTakeFirst();
    return row && record(row);
  }

  private async write<T>(owner: string, operation: (trx: Kysely<Database>) => Promise<T>) {
    return this.db.transaction().execute(async (trx) => {
      await trx
        .selectFrom('identity.users')
        .where('id', '=', owner)
        .select('id')
        .forUpdate()
        .executeTakeFirstOrThrow();
      const result = await operation(trx);
      const usage = await trx
        .selectFrom('geo.places')
        .where('owner_id', '=', owner)
        .select([
          sql<number>`count(*)::integer`.as('count'),
          sql<number>`coalesce(sum(octet_length(payload::text)),0)::integer`.as('bytes'),
        ])
        .executeTakeFirstOrThrow();
      if (usage.count > 2000 || usage.bytes > 16 * 1024 * 1024) throw new GeoQuotaError();
      return result;
    });
  }

  create(owner: string, inputs: GeoPlaceInput[], importing = false) {
    return this.write(owner, async (trx) => {
      const date = new Date();
      const selected: GeoPlaceInput[] = [];
      const seen = new Set<string>();
      for (const input of inputs) {
        if (importing) {
          const key = radioImportKey(input);
          if (seen.has(key)) continue;
          seen.add(key);
          const existing = await trx
            .selectFrom('geo.places')
            .where('owner_id', '=', owner)
            .select('id')
            .where(
              sql<boolean>`payload->>'name' = ${input.name} and payload->'geometry' = ${JSON.stringify(input.geometry)}::jsonb`,
            )
            .limit(1)
            .executeTakeFirst();
          if (existing) continue;
        }
        selected.push(input);
      }
      if (!selected.length) return [];
      const inserted = await trx
        .insertInto('geo.places')
        .values(
          selected.map((input) => ({
            owner_id: owner,
            id: randomUUID(),
            payload: input,
            created_at: date,
            updated_at: date,
            radio_visible: this.scope === 'radio',
            import_key: importing ? radioImportKey(input) : null,
          })),
        )
        .onConflict((conflict) => conflict.columns(['owner_id', 'import_key']).doNothing())
        .returningAll()
        .execute();
      return inserted.map(record);
    });
  }

  update(owner: string, id: string, input: GeoPlaceInput, revision?: string) {
    return this.write(owner, async (trx) => {
      const previous = await this.get(owner, id, trx);
      if (!previous) return undefined;
      if (revision !== undefined && previous.updatedAt !== revision) throw new GeoConflictError();
      const updated = await trx
        .updateTable('geo.places')
        .where('owner_id', '=', owner)
        .where('id', '=', id)
        .set({
          payload: input,
          updated_at: new Date(Math.max(Date.now(), Date.parse(previous.updatedAt) + 1)),
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      return record(updated);
    });
  }

  remove(owner: string, id: string, revision?: string) {
    return this.write(owner, async (trx) => {
      const previous = await this.get(owner, id, trx);
      if (!previous) return false;
      if (revision !== undefined && previous.updatedAt !== revision) throw new GeoConflictError();
      await trx
        .deleteFrom('geo.places')
        .where('owner_id', '=', owner)
        .where('id', '=', id)
        .execute();
      return true;
    });
  }

  async radioSummary(owner: string) {
    const places = this.rows(owner);
    const [count, positions] = await Promise.all([
      places.select(sql<number>`count(*)::integer`.as('count')).executeTakeFirstOrThrow(),
      places
        .select([
          'id',
          sql<string>`payload->>'name'`.as('name'),
          sql<
            Extract<GeoPlaceInput['geometry'], { type: 'point' }>['position']
          >`payload#>'{geometry,position}'`.as('position'),
        ])
        .where(sql<boolean>`payload#>>'{geometry,type}' = 'point'`)
        .orderBy('created_at', 'desc')
        .orderBy('id', 'desc')
        .limit(100)
        .execute(),
    ]);
    return { count: count.count, positions };
  }
}
