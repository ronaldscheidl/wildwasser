-- Wildwasser. Eigene Tabellen in der bestehenden Datenbank (Kraftbuch).
-- Präfix ww_, ohne Bezug zu fischen_*, Training oder Ski.
-- Korrekturen liegen in ww_section_overrides und werden vom Import nicht angefasst.
-- Manuelle Pegelzuordnungen: ww_section_gauge.herkunft = 'manual'.

create table public.ww_sections (
  id text primary key,
  source text not null check (source in ('rivermap', 'osm')),
  source_id text not null,
  country text not null check (country in ('AT', 'DE', 'CH', 'IT', 'FR')),
  river text not null,
  name text not null,
  kind text not null check (kind in ('section', 'playspot', 'slalom', 'drop', 'other')),
  put_in_lat double precision not null,
  put_in_lng double precision not null,
  take_out_lat double precision,
  take_out_lng double precision,
  grade text not null default '',
  grade_min smallint check (grade_min between 1 and 6),
  grade_max smallint check (grade_max between 1 and 6),
  spot_grades text,
  station_uuid text,
  cal_lw numeric,
  cal_mw numeric,
  cal_hw numeric,
  cal_mw_min numeric,
  cal_mw_max numeric,
  cal_unit text check (cal_unit in ('cm', 'm3s')),
  cal_indirect boolean not null default false,
  path jsonb,
  imported_at timestamptz not null default now(),
  unique (source, source_id)
);

create index ww_sections_country_idx on public.ww_sections (country);
create index ww_sections_river_idx on public.ww_sections (river);
create index ww_sections_grade_idx on public.ww_sections (grade_min, grade_max);

create table public.ww_section_overrides (
  source text not null,
  source_id text not null,
  river text,
  name text,
  country text check (country in ('AT', 'DE', 'CH', 'IT', 'FR')),
  grade text,
  grade_min smallint check (grade_min between 1 and 6),
  grade_max smallint check (grade_max between 1 and 6),
  put_in_lat double precision,
  put_in_lng double precision,
  take_out_lat double precision,
  take_out_lng double precision,
  external_url text,
  hidden boolean,
  note text,
  updated_at timestamptz not null default now(),
  primary key (source, source_id)
);

create table public.ww_section_gauge (
  section_id text primary key references public.ww_sections (id) on delete cascade,
  quelle text not null check (quelle in ('noe', 'ooe', 'bund')),
  pegel_id text not null,
  pegel_name text not null,
  gewaesser text not null default '',
  lat double precision,
  lon double precision,
  distanz_km numeric(6,1),
  parameter text not null check (parameter in ('W', 'Q')),
  einheit text not null check (einheit in ('cm', 'm3s')),
  verified boolean not null default false,
  herkunft text not null default 'auto' check (herkunft in ('auto', 'manual')),
  updated_at timestamptz not null default now()
);

create index ww_section_gauge_pegel_idx on public.ww_section_gauge (quelle, pegel_id);

create table public.ww_pois (
  id text primary key,
  source text not null,
  source_id text not null,
  country text not null check (country in ('AT', 'DE', 'CH', 'IT', 'FR')),
  kind text not null check (kind in ('hazard', 'weir', 'portage')),
  name text not null default '',
  lat double precision not null,
  lon double precision not null,
  unique (source, source_id)
);

create index ww_pois_country_kind_idx on public.ww_pois (country, kind);

create table public.ww_pegel (
  quelle text not null check (quelle in ('noe', 'ooe', 'bund')),
  pegel_id text not null,
  name text not null,
  gewaesser text not null default '',
  lat double precision,
  lon double precision,
  hydrodienst text not null default '',
  hat_wasserstand boolean not null default false,
  hat_abfluss boolean not null default false,
  primary key (quelle, pegel_id)
);

create table public.ww_pegel_messungen (
  id bigint generated always as identity primary key,
  quelle text not null,
  pegel_id text not null,
  pegel_name text not null default '',
  gemessen_um timestamptz not null,
  wasserstand_cm numeric,
  abfluss_m3s numeric,
  temperatur_c numeric,
  tendenz text check (tendenz in ('steigend', 'sinkend', 'gleich')),
  gesamtcode integer,
  geholt_um timestamptz not null default now(),
  unique (quelle, pegel_id, gemessen_um)
);

create index ww_pegel_messungen_lookup_idx
  on public.ww_pegel_messungen (quelle, pegel_id, gemessen_um desc);

create table public.ww_drive_cache (
  origin_key text not null,
  section_id text not null,
  km numeric(7,1),
  minuten integer,
  geholt_um timestamptz not null default now(),
  primary key (origin_key, section_id)
);

create table public.ww_job_secret (
  id integer primary key check (id = 1),
  secret text not null
);

create view public.ww_pegel_aktuell
with (security_invoker = true) as
select distinct on (quelle, pegel_id)
  quelle,
  pegel_id,
  pegel_name,
  gemessen_um,
  wasserstand_cm,
  abfluss_m3s,
  temperatur_c,
  tendenz,
  gesamtcode
from public.ww_pegel_messungen
order by quelle, pegel_id, gemessen_um desc;

create view public.ww_sections_public
with (security_invoker = true) as
select
  s.id,
  s.source,
  s.source_id,
  coalesce(o.country, s.country) as country,
  coalesce(o.river, s.river) as river,
  coalesce(o.name, s.name) as name,
  s.kind,
  coalesce(o.put_in_lat, s.put_in_lat) as put_in_lat,
  coalesce(o.put_in_lng, s.put_in_lng) as put_in_lng,
  coalesce(o.take_out_lat, s.take_out_lat) as take_out_lat,
  coalesce(o.take_out_lng, s.take_out_lng) as take_out_lng,
  coalesce(o.grade, s.grade) as grade,
  coalesce(o.grade_min, s.grade_min) as grade_min,
  coalesce(o.grade_max, s.grade_max) as grade_max,
  s.spot_grades,
  s.station_uuid,
  s.cal_lw,
  s.cal_mw,
  s.cal_hw,
  s.cal_mw_min,
  s.cal_mw_max,
  s.cal_unit,
  s.cal_indirect,
  o.external_url,
  g.quelle as gauge_quelle,
  g.pegel_id as gauge_id,
  g.pegel_name as gauge_name,
  g.gewaesser as gauge_river,
  g.lat as gauge_lat,
  g.lon as gauge_lon,
  g.distanz_km as gauge_distanz_km,
  g.parameter as gauge_parameter,
  g.einheit as gauge_einheit,
  g.verified as gauge_verified,
  g.herkunft as gauge_herkunft
from public.ww_sections s
left join public.ww_section_overrides o
  on o.source = s.source and o.source_id = s.source_id
left join public.ww_section_gauge g on g.section_id = s.id
where coalesce(o.hidden, false) = false;

alter table public.ww_sections enable row level security;
alter table public.ww_section_overrides enable row level security;
alter table public.ww_section_gauge enable row level security;
alter table public.ww_pois enable row level security;
alter table public.ww_pegel enable row level security;
alter table public.ww_pegel_messungen enable row level security;
alter table public.ww_drive_cache enable row level security;
alter table public.ww_job_secret enable row level security;

create policy ww_sections_lesen on public.ww_sections for select to anon, authenticated using (true);
create policy ww_overrides_lesen on public.ww_section_overrides for select to anon, authenticated using (true);
create policy ww_gauge_lesen on public.ww_section_gauge for select to anon, authenticated using (true);
create policy ww_pois_lesen on public.ww_pois for select to anon, authenticated using (true);
create policy ww_pegel_lesen on public.ww_pegel for select to anon, authenticated using (true);
create policy ww_messungen_lesen on public.ww_pegel_messungen for select to anon, authenticated using (true);

revoke all on table public.ww_job_secret from anon, authenticated;
revoke all on table public.ww_drive_cache from anon, authenticated;

grant select on table
  public.ww_sections,
  public.ww_section_overrides,
  public.ww_section_gauge,
  public.ww_pois,
  public.ww_pegel,
  public.ww_pegel_messungen
to anon, authenticated;

grant select on table public.ww_pegel_aktuell, public.ww_sections_public to anon, authenticated;

grant all on table
  public.ww_sections,
  public.ww_section_overrides,
  public.ww_section_gauge,
  public.ww_pois,
  public.ww_pegel,
  public.ww_pegel_messungen,
  public.ww_drive_cache,
  public.ww_job_secret
to service_role;

grant select on table public.ww_pegel_aktuell, public.ww_sections_public to service_role;
grant usage, select on sequence public.ww_pegel_messungen_id_seq to service_role;
