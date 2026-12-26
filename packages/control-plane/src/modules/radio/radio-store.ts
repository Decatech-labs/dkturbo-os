import { randomUUID } from 'node:crypto';
import { sql, type Kysely, type Selectable } from 'kysely';
import {
  defaultRadioPreferences,
  radioRecordKinds,
  radioPreferences,
  type RadioOverview,
  type RadioPage,
  type RadioPreferences,
  type RadioRecord,
  type RadioRecordInput,
  type RadioRecordKind,
} from '@dkturbo/contracts';

import type { Database, RadioRecordTable } from '../../infrastructure/postgres/database.js';
import { GeoStore, radioImportKey } from '../maps/geo-store.js';
import { RadioEngine } from './radio-engine.js';

export const radioRecordLimit = 2000;
const dayMs = 86400_000;
const logicalBytes = sql<number>`coalesce(sum(octet_length(
  (case when capture_expires_at <= now() then payload - 'capture' else payload end)::text
)), 0)::integer`.as('bytes');

type Row = Selectable<RadioRecordTable>;
export interface RadioListFilter {
  kind: RadioRecordKind;
  limit: number;
  q?: string | undefined;
  origin?: RadioRecordInput['origin']['kind'] | undefined;
  stationId?: string | undefined;
  favorite?: 'true' | undefined;
  cursor?: string | undefined;
}

function readRecord(row: Row): RadioRecord {
  const expiry = row.capture_expires_at;
  const data = { ...row.payload };
  if (data.kind === 'observation' && expiry && expiry.getTime() <= Date.now()) delete data.capture;
  return {
    ...data,
    id: row.id,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    ...(expiry && data.kind === 'observation' && data.capture
      ? { captureExpiresAt: expiry.toISOString() }
      : {}),
  };
}

export class RadioQuotaError extends Error {}

export class RadioStore {
  private readonly geo: GeoStore;

  constructor(
    private readonly db: Kysely<Database>,
    private readonly engine: RadioEngine,
    private readonly settings: { limitBytes: number; captureDays: number },
  ) {
    this.geo = new GeoStore(db, 'radio');
  }

  async overview(ownerId: string): Promise<RadioOverview> {
    const records = this.db.selectFrom('radio.records').where('owner_id', '=', ownerId);
    const [groups, recent, positions, devices, geographic] = await Promise.all([
      records
        .select(['kind', logicalBytes, sql<number>`count(*)::integer`.as('count')])
        .groupBy('kind')
        .execute(),
      records
        .selectAll()
        .where('kind', '=', 'observation')
        .orderBy(sql`payload->>'observedAt'`, 'desc')
        .orderBy('id', 'desc')
        .limit(5)
        .execute(),
      records
        .select([
          'id',
          sql<string>`payload->>'name'`.as('name'),
          sql<
            RadioOverview['positions'][number]['position']
          >`coalesce(payload->'position', payload#>'{geometry,position}')`.as('position'),
          sql<string | null>`payload->>'observedAt'`.as('date'),
        ])
        .where(sql<boolean>`payload ? 'position' or payload#>>'{geometry,type}' = 'point'`)
        .orderBy('created_at', 'desc')
        .orderBy('id', 'desc')
        .limit(100)
        .execute(),
      records.selectAll().where('kind', '=', 'device').execute(),
      this.geo.radioSummary(ownerId),
    ]);

    const counts = Object.fromEntries(
      radioRecordKinds.map((kind) => [kind, 0]),
    ) as RadioOverview['counts'];
    for (const group of groups) counts[group.kind] = group.count;
    counts.place = geographic.count;
    return {
      counts,
      recent: recent.map(readRecord),
      positions: [
        ...positions.map(({ id, name, position, date }) => ({
          id,
          name,
          position,
          ...(date ? { date } : {}),
        })),
        ...geographic.positions,
      ].slice(0, 100),
      devices: devices.flatMap((row) =>
        row.payload.kind === 'device' ? [this.engine.status({ ...row.payload, id: row.id })] : [],
      ),
      storage: {
        ...this.settings,
        recordLimit: radioRecordLimit,
        bytes: groups.reduce((bytes, group) => bytes + group.bytes, 0),
      },
      services: {
        storage: 'online',
        adapters: this.engine.adapterIds,
        sessions: 0,
        transmission: 'disabled',
      },
    };
  }

  async list(ownerId: string, filter: RadioListFilter): Promise<RadioPage> {
    if (filter.kind === 'place') return this.geo.list(ownerId, filter);
    let query = this.db
      .selectFrom('radio.records')
      .selectAll()
      .where('owner_id', '=', ownerId)
      .where('kind', '=', filter.kind);
    if (filter.q) {
      // Exclude capture samples and coordinates from free-text searches.
      query = query.where(
        sql<boolean>`strpos(lower((payload - 'capture' - 'geometry' - 'position')::text), lower(${filter.q})) > 0`,
      );
    }
    if (filter.stationId && filter.kind === 'qso')
      query = query.where(sql`payload->>'stationId'`, '=', filter.stationId);
    if (filter.origin) query = query.where(sql`payload#>>'{origin,kind}'`, '=', filter.origin);
    if (filter.favorite && filter.kind === 'catalog') {
      query = query
        .where(sql`payload->>'favorite'`, '=', 'true')
        .where(sql`payload#>>'{entry,category}'`, '=', 'frequency');
    }
    if (filter.cursor) {
      const [date, id] = filter.cursor.split('_');
      query = query.where(sql<boolean>`(created_at, id) < (${date}::timestamptz, ${id}::uuid)`);
    }
    const rows = await query
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .limit(filter.limit + 1)
      .execute();
    const records = rows.slice(0, filter.limit).map(readRecord);
    const last = records.at(-1);
    return {
      records,
      next: last && rows.length > filter.limit ? `${last.createdAt}_${last.id}` : null,
    };
  }

  async get(ownerId: string, id: string) {
    const row = await this.db
      .selectFrom('radio.records')
      .selectAll()
      .where('owner_id', '=', ownerId)
      .where('id', '=', id)
      .executeTakeFirst();
    return row ? readRecord(row) : this.geo.get(ownerId, id);
  }

  private async write<T>(
    ownerId: string,
    operation: (trx: Kysely<Database>) => Promise<T>,
  ): Promise<T> {
    return this.db.transaction().execute(async (trx) => {
      // Serializes quota checks against posts, imports and edits from parallel clients.
      await trx
        .selectFrom('identity.users')
        .select('id')
        .where('id', '=', ownerId)
        .forUpdate()
        .executeTakeFirstOrThrow();
      await trx
        .updateTable('radio.records')
        .set({ capture_expires_at: null, payload: sql`payload - 'capture'` })
        .where('owner_id', '=', ownerId)
        .where('capture_expires_at', '<=', new Date())
        .execute();
      const result = await operation(trx);
      const usage = await trx
        .selectFrom('radio.records')
        .select([logicalBytes, sql<number>`count(*)::integer`.as('count')])
        .where('owner_id', '=', ownerId)
        .executeTakeFirstOrThrow();
      if (usage.bytes > this.settings.limitBytes || usage.count > radioRecordLimit)
        throw new RadioQuotaError();
      return result;
    });
  }

  async create(
    ownerId: string,
    inputs: RadioRecordInput[],
    importing = false,
  ): Promise<RadioRecord[]> {
    const places = inputs.filter((input) => input.kind === 'place');
    if (places.length) {
      if (places.length !== inputs.length) throw new Error('Mixed geo and radio import');
      return this.geo.create(ownerId, places, importing);
    }
    const date = new Date();
    return this.write(ownerId, async (trx) => {
      const insert = trx.insertInto('radio.records');
      const values = inputs.map((input) => ({
        owner_id: ownerId,
        id: randomUUID(),
        kind: input.kind,
        payload: input,
        created_at: date,
        updated_at: date,
        import_key: importing ? radioImportKey(input) : null,
        capture_expires_at:
          input.kind === 'observation' && input.capture
            ? new Date(date.getTime() + this.settings.captureDays * dayMs)
            : null,
      }));
      let pending = values;
      if (importing) {
        const previous = await trx
          .selectFrom('radio.records')
          .select('payload')
          .where('owner_id', '=', ownerId)
          .where('kind', 'in', [...new Set(inputs.map((item) => item.kind))])
          .execute();
        const keys = new Set(previous.map(({ payload }) => radioImportKey(payload)));
        pending = values.filter((value) => {
          if (keys.has(value.import_key!)) return false;
          keys.add(value.import_key!);
          return true;
        });
      }
      if (!pending.length) return [];
      const rows = await insert
        .values(pending)
        .onConflict((conflict) => conflict.doNothing())
        .returningAll()
        .execute();
      return rows.map(readRecord);
    });
  }

  update(ownerId: string, id: string, input: RadioRecordInput, revision?: string) {
    if (input.kind === 'place') return this.geo.update(ownerId, id, input, revision);
    return this.write(ownerId, async (trx) => {
      const existing = await trx
        .selectFrom('radio.records')
        .select(['payload', 'capture_expires_at'])
        .where('owner_id', '=', ownerId)
        .where('id', '=', id)
        .where('kind', '=', input.kind)
        .executeTakeFirst();
      if (!existing) return undefined;
      // Preserve the original instrument capture across metadata edits and honor its initial expiry.
      let payload = input;
      if (input.kind === 'observation' && existing.payload.kind === 'observation') {
        const { capture: oldCapture, origin } = existing.payload;
        payload = { ...input, ...(oldCapture ? { capture: oldCapture, origin } : {}) };
        if (!oldCapture) delete payload.capture;
      }
      const row = await trx
        .updateTable('radio.records')
        .set({ payload, updated_at: new Date() })
        .where('owner_id', '=', ownerId)
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      return readRecord(row);
    });
  }

  async remove(ownerId: string, id: string, revision?: string) {
    const result = await this.db
      .deleteFrom('radio.records')
      .where('owner_id', '=', ownerId)
      .where('id', '=', id)
      .executeTakeFirst();
    return result.numDeletedRows > 0n || (await this.geo.remove(ownerId, id, revision));
  }

  async preferences(ownerId: string) {
    const row = await this.db
      .selectFrom('radio.preferences')
      .select('payload')
      .where('owner_id', '=', ownerId)
      .executeTakeFirst();
    return radioPreferences.parse(row?.payload ?? defaultRadioPreferences);
  }

  async savePreferences(ownerId: string, patch: Partial<RadioPreferences>) {
    const row = await this.db
      .insertInto('radio.preferences')
      .values({ owner_id: ownerId, payload: { ...defaultRadioPreferences, ...patch } })
      .onConflict((conflict) =>
        conflict.column('owner_id').doUpdateSet({
          payload: sql`radio.preferences.payload || ${JSON.stringify(patch)}::jsonb`,
        }),
      )
      .returning('payload')
      .executeTakeFirstOrThrow();
    return radioPreferences.parse(row.payload);
  }
}
