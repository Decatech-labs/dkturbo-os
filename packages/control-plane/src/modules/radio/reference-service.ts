import { randomUUID } from 'node:crypto';
import { sql, type Kysely } from 'kysely';
import {
  radioReferenceSettings,
  type GeoFeature,
  type RadioRecordInput,
  type RadioReference,
  type RadioReferenceSettings,
} from '@dkturbo/contracts';
import type { Database } from '../../infrastructure/postgres/database.js';
import {
  personalBank,
  personalChannels,
  personalRepeaters,
  referenceCatalog,
} from './reference-data.js';

const inventory: RadioRecordInput = {
  kind: 'device',
  name: 'Baofeng UV-5R',
  deviceType: 'transceiver',
  adapter: 'manual',
  manufacturer: 'Baofeng',
  model: 'UV-5R',
  origin: { kind: 'manual', reference: 'Equipo y notas comunicados por el propietario' },
  rx: true,
  tx: true,
  connectivity: 'Sin integración física',
  capabilities: 'FM analógica VHF/UHF declarada por el propietario.',
  limitations: 'Control remoto deshabilitado. PMR446 exclusivamente en recepción para este equipo.',
  configuration:
    'Perfil manual documentado en Radio → Memorias. No se ha leído ni aplicado al equipo.',
};

export class RadioReferenceService {
  constructor(private readonly db: Kysely<Database>) {}
  private async row(owner: string) {
    return this.db
      .selectFrom('radio.reference_profiles')
      .selectAll()
      .where('owner_id', '=', owner)
      .executeTakeFirst();
  }

  async read(owner: string): Promise<RadioReference> {
    const row = await this.row(owner);
    const settings = radioReferenceSettings.parse(row?.settings ?? {});
    const profile =
      settings.bankVersion === 1
        ? { callSign: row?.call_sign ?? null, deviceId: row?.device_id ?? null, bank: personalBank }
        : null;
    return {
      catalog: profile ? [...referenceCatalog, ...personalChannels] : referenceCatalog,
      repeaters: profile
        ? personalRepeaters
        : personalRepeaters
            .filter((entry) => entry.evidence === 'corroborated')
            .map((entry) => ({ ...entry, personalNote: '' })),
      settings,
      profile,
    };
  }

  async save(owner: string, patch: Partial<Pick<RadioReferenceSettings, 'favorites' | 'notes'>>) {
    await this.db
      .insertInto('radio.reference_profiles')
      .values({ owner_id: owner, device_id: null, call_sign: null, settings: patch })
      .onConflict((conflict) =>
        conflict.column('owner_id').doUpdateSet({
          settings: sql`radio.reference_profiles.settings || ${JSON.stringify(patch)}::jsonb`,
        }),
      )
      .execute();
    return this.read(owner);
  }

  async importPersonal(owner: string) {
    await this.db.transaction().execute(async (trx) => {
      await trx
        .selectFrom('identity.users')
        .where('id', '=', owner)
        .forUpdate()
        .select('id')
        .executeTakeFirstOrThrow();
      const prior = await trx
        .selectFrom('radio.reference_profiles')
        .where('owner_id', '=', owner)
        .select(['device_id', 'settings'])
        .executeTakeFirst();
      if (prior?.device_id && radioReferenceSettings.parse(prior.settings).bankVersion === 1)
        return;
      const matching = await trx
        .selectFrom('radio.records')
        .select('id')
        .where('owner_id', '=', owner)
        .where('kind', '=', 'device')
        .where(
          sql<boolean>`(lower(payload->>'manufacturer')='baofeng' and lower(payload->>'model')='uv-5r')
          or lower(payload->>'name') in ('baofeng uv-5r','baofeng uv5r')`,
        )
        .orderBy('created_at', 'asc')
        .limit(1)
        .executeTakeFirst();
      const id = matching?.id ?? randomUUID();
      if (!matching) {
        const date = new Date();
        await trx
          .insertInto('radio.records')
          .values({
            id,
            owner_id: owner,
            kind: 'device',
            payload: inventory,
            created_at: date,
            updated_at: date,
            capture_expires_at: null,
          })
          .execute();
      }
      await trx
        .insertInto('radio.reference_profiles')
        .values({
          owner_id: owner,
          device_id: id,
          call_sign: 'EB2CPK',
          settings: { bankVersion: 1 },
        })
        .onConflict((conflict) =>
          conflict.column('owner_id').doUpdateSet({
            device_id: id,
            call_sign: 'EB2CPK',
            settings: sql`radio.reference_profiles.settings || '{"bankVersion":1}'::jsonb`,
          }),
        )
        .execute();
    });
    return this.read(owner);
  }

  async layer(owner: string): Promise<GeoFeature[]> {
    const catalog = await this.read(owner);
    const observations = await this.db
      .selectFrom('radio.records')
      .where('owner_id', '=', owner)
      .where('kind', '=', 'observation')
      .select(['id', 'payload'])
      .where(sql<boolean>`payload ? 'position'`)
      .orderBy('created_at', 'desc')
      .limit(100)
      .execute();
    const features: GeoFeature[] = observations.flatMap(({ id, payload }) =>
      payload.kind === 'observation' && payload.position
        ? [
            {
              id,
              name: payload.name,
              geometry: { type: 'point', position: payload.position },
              layer: 'observations',
              details: `${payload.observedAt} · ${payload.origin.kind} · ${payload.origin.reference}`,
            },
          ]
        : [],
    );
    for (const entry of catalog.repeaters) {
      if (entry.position) {
        features.push({
          id: entry.id,
          name: entry.call,
          geometry: { type: 'point', position: entry.position },
          layer: 'repeaters',
          details: `${entry.name} · ${entry.outputHz / 1e6} MHz`,
        });
        continue;
      }
      if (!entry.grid || !/^[A-R]{2}\d{2}[A-X]{2}$/.test(entry.grid)) continue;
      const [a, b, x, y, m, n] = entry.grid;
      const west =
        (a!.charCodeAt(0) - 65) * 20 - 180 + Number(x) * 2 + (m!.charCodeAt(0) - 65) / 12;
      const south = (b!.charCodeAt(0) - 65) * 10 - 90 + Number(y) + (n!.charCodeAt(0) - 65) / 24;
      const east = west + 1 / 12;
      const north = south + 1 / 24;
      features.push({
        id: entry.id,
        name: entry.call,
        layer: 'repeaters',
        approximate: true,
        geometry: {
          type: 'route',
          points: [
            { lat: south, lon: west },
            { lat: south, lon: east },
            { lat: north, lon: east },
            { lat: north, lon: west },
            { lat: south, lon: west },
          ],
        },
        details: `${entry.name} · ${entry.outputHz / 1e6} MHz · cuadrícula aproximada ${entry.grid} · estado sin verificar`,
      });
    }
    return features;
  }
}
