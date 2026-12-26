import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`create schema radio`.execute(db);
  await sql`
    create table radio.records (
      owner_id uuid not null references identity.users(id) on delete cascade,
      id uuid not null,
      kind text not null check (kind in ('device', 'catalog', 'observation', 'qso', 'place')),
      payload jsonb not null check (jsonb_typeof(payload) = 'object' and payload->>'kind' = kind),
      created_at timestamptz not null,
      updated_at timestamptz not null,
      capture_expires_at timestamptz,
      primary key (owner_id, id)
    )
  `.execute(db);
  await sql`
    create index radio_records_list_idx on radio.records (owner_id, kind, created_at desc, id desc)
  `.execute(db);
  await sql`
    create index radio_records_capture_idx on radio.records (owner_id, capture_expires_at)
    where capture_expires_at is not null
  `.execute(db);
  await sql`
    create table radio.preferences (
      owner_id uuid primary key references identity.users(id) on delete cascade,
      payload jsonb not null check (jsonb_typeof(payload) = 'object')
    )
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table radio.preferences`.execute(db);
  await sql`drop table radio.records`.execute(db);
  await sql`drop schema radio`.execute(db);
}
