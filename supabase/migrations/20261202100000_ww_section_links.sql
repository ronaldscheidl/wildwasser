-- Beschreibungen: Rivermap-Link je Abschnitt, dazu OSM-Links und kurze Hinweise.

alter table public.ww_sections
  add column if not exists links jsonb not null default '[]'::jsonb,
  add column if not exists notes jsonb not null default '[]'::jsonb;

drop view if exists public.ww_sections_public;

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
  s.links,
  s.notes,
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

grant select on table public.ww_sections_public to anon, authenticated, service_role;
