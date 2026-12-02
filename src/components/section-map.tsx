"use client";

import { useEffect } from "react";
import { CircleMarker, MapContainer, Polyline, Popup, TileLayer, useMap } from "react-leaflet";
import type { Poi, Section, Startpunkt } from "@/lib/types";
import "leaflet/dist/leaflet.css";

const GRADE_COLOR = ["#5c6b73", "#3d7a5a", "#2f7d4a", "#c8922a", "#d06a2a", "#b42318", "#7f1d1d"];

function color(section: Section) {
  return GRADE_COLOR[section.gradeMin ?? 0] ?? GRADE_COLOR[0];
}

function Fit({ points, signature }: { points: [number, number][]; signature: string }) {
  const map = useMap();
  useEffect(() => {
    if (points.length === 0) return;
    map.fitBounds(points, { padding: [28, 28], maxZoom: 11 });
    // signature is the intended trigger; points is current for that signature
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, signature]);
  return null;
}

export function SectionMap({
  sections,
  selected,
  start,
  path,
  pois,
  onSelect,
}: {
  sections: Section[];
  selected: Section | null;
  start: Startpunkt | null;
  path: [number, number][] | null;
  pois: Poi[];
  onSelect: (id: string) => void;
}) {
  const focus = selected ? ([selected.putInLat, selected.putInLng] as [number, number]) : start ? ([start.lat, start.lon] as [number, number]) : ([47.3, 13.3] as [number, number]);
  const points: [number, number][] = [
    ...(start ? [[start.lat, start.lon] as [number, number]] : []),
    ...sections.slice(0, 250).map((section) => [section.putInLat, section.putInLng] as [number, number]),
  ];
  const signature = `${start?.lat ?? ""}:${start?.lon ?? ""}:${sections.length}:${selected?.id ?? ""}`;
  return (
    <MapContainer center={focus} zoom={7} className="h-[320px] w-full rounded-xl lg:h-[560px]" scrollWheelZoom={false}>
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <Fit points={points} signature={signature} />
      {start ? (
        <CircleMarker center={[start.lat, start.lon]} radius={8} pathOptions={{ color: "#1f4e5f", fillColor: "#1f4e5f", fillOpacity: 1 }}>
          <Popup>Start: {start.label}</Popup>
        </CircleMarker>
      ) : null}
      {path && path.length > 1 ? (
        <Polyline positions={path.map(([lng, lat]) => [lat, lng])} pathOptions={{ color: "#1f4e5f", weight: 4 }} />
      ) : null}
      {sections.map((section) => (
        <CircleMarker
          key={section.id}
          center={[section.putInLat, section.putInLng]}
          radius={section.id === selected?.id ? 9 : 6}
          pathOptions={{ color: "#f6f3ee", weight: 1, fillColor: color(section), fillOpacity: 0.95 }}
          eventHandlers={{ click: () => onSelect(section.id) }}
        >
          <Popup>
            <strong>{section.river}</strong>
              <br />
              {section.name}
              <br />
              WW {section.grade || "–"}
              {(section.links ?? []).map((link) => (
                <span key={link.href}>
                  <br />
                  <a href={link.href} target="_blank" rel="noreferrer">
                    {link.label}
                  </a>
                </span>
              ))}
          </Popup>
        </CircleMarker>
      ))}
      {pois.map((poi) => (
        <CircleMarker
          key={poi.id}
          center={[poi.lat, poi.lon]}
          radius={4}
          pathOptions={{
            color: poi.kind === "hazard" ? "#b42318" : poi.kind === "weir" ? "#7c4a12" : "#3d6f8a",
            fillOpacity: 0.9,
          }}
        >
          <Popup>
            {poi.kind === "hazard" ? "Gefahr" : poi.kind === "weir" ? "Wehr" : "Umtragen"}
            {poi.name ? `: ${poi.name}` : ""}
          </Popup>
        </CircleMarker>
      ))}
    </MapContainer>
  );
}
