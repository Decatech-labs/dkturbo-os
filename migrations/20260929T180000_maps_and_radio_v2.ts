import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>) {
  await sql`create schema geo`.execute(db);
  await sql`
    create table geo.places (
      owner_id uuid not null references identity.users(id) on delete cascade,
      id uuid not null,
      payload jsonb not null check (jsonb_typeof(payload) = 'object' and payload->>'kind' = 'place'),
      created_at timestamptz not null,
      updated_at timestamptz not null,
      radio_visible boolean not null default false,
      import_key text,
      primary key (owner_id, id),
      unique (owner_id, import_key)
    )
  `.execute(db);
  await sql`create index geo_places_owner_cursor on geo.places (owner_id, created_at desc, id desc)`.execute(
    db,
  );
  await sql`
    insert into geo.places (owner_id, id, payload, created_at, updated_at, radio_visible)
    select owner_id, id, payload, created_at, updated_at, true from radio.records where kind = 'place'
  `.execute(db);
  await sql`delete from radio.records where kind = 'place'`.execute(db);
  await sql`alter table radio.records drop constraint records_kind_check`.execute(db);
  await sql`
    alter table radio.records add constraint records_kind_check
    check (kind in ('device', 'catalog', 'observation', 'qso', 'station'))
  `.execute(db);
  await sql`
    create table radio.reference_profiles (
      owner_id uuid primary key references identity.users(id) on delete cascade,
      device_id uuid,
      call_sign text,
      settings jsonb not null default '{}'::jsonb,
      foreign key (owner_id, device_id) references radio.records(owner_id, id)
        on delete set null (device_id)
    )
  `.execute(db);
  await sql`alter table radio.records add column import_key text`.execute(db);
  await sql`create unique index radio_records_import_key on radio.records (owner_id, import_key) where import_key is not null`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>) {
  await sql`
    do $$
    begin
      if exists (select 1 from radio.records where kind = 'station')
        or exists (select 1 from radio.reference_profiles)
        or exists (select 1 from geo.places where not radio_visible)
      then raise exception 'Export and preserve Mapas and Radio V2 data before reversing this migration';
      end if;
    end $$
  `.execute(db);
  await sql`drop table radio.reference_profiles`.execute(db);
  await sql`alter table radio.records drop column import_key`.execute(db);
  await sql`alter table radio.records drop constraint records_kind_check`.execute(db);
  await sql`
    alter table radio.records add constraint records_kind_check
    check (kind in ('device', 'catalog', 'observation', 'qso', 'place'))
  `.execute(db);
  await sql`
    insert into radio.records (owner_id, id, kind, payload, created_at, updated_at)
    select owner_id, id, 'place', payload, created_at, updated_at from geo.places
  `.execute(db);
  await sql`drop table geo.places`.execute(db);
  await sql`drop schema geo`.execute(db);
}
