-- Abschnitte aus der LFC-Flussdatenbank (früher kajak.at), auch außerhalb von AT/DE/CH/IT/FR.

alter table public.ww_sections drop constraint if exists ww_sections_source_check;
alter table public.ww_sections
  add constraint ww_sections_source_check check (source in ('rivermap', 'osm', 'lfc'));

alter table public.ww_sections drop constraint if exists ww_sections_country_check;
alter table public.ww_sections
  add constraint ww_sections_country_check check (country ~ '^[A-Z]{2}$');
