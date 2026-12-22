"use client";

import { useEffect, useRef, useState } from "react";
import type { Map as LeafletMap } from "leaflet";

export type MapCenter = { lat: number; lon: number };
export type MapBusiness = { osmRef: string; latitude: number; longitude: number; tier: string };

type SearchMapProps = {
  center: MapCenter | null;
  radiusM: number;
  results: MapBusiness[];
  selectedOsmRef: string | null;
  onCenterChange: (center: MapCenter) => void;
  onSelectResult: (osmRef: string) => void;
  className?: string;
};

const DEFAULT_CENTER: MapCenter = { lat: -22.9711, lon: -43.1823 };
const tileAttribution = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

export function SearchMap({ center, radiusM, results, selectedOsmRef, onCenterChange, onSelectResult, className = "" }: SearchMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const layerRef = useRef<import("leaflet").LayerGroup | null>(null);
  const callbacksRef = useRef({ onCenterChange, onSelectResult });
  const [ready, setReady] = useState(false);
  const [tileError, setTileError] = useState(false);
  const [mapError, setMapError] = useState(false);

  useEffect(() => { callbacksRef.current = { onCenterChange, onSelectResult }; }, [onCenterChange, onSelectResult]);

  useEffect(() => {
    let active = true;
    let map: LeafletMap | null = null;
    void import("leaflet").then((leaflet) => {
      if (!active || !containerRef.current) return;
      map = leaflet.map(containerRef.current, { zoomControl: true, scrollWheelZoom: false, keyboard: true, attributionControl: true });
      map.setView([DEFAULT_CENTER.lat, DEFAULT_CENTER.lon], 14);
      const tiles = leaflet.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: tileAttribution,
        maxZoom: 19,
        referrerPolicy: "strict-origin-when-cross-origin",
        updateWhenIdle: true,
      });
      tiles.on("tileerror", () => setTileError(true));
      tiles.on("tileload", () => setTileError(false));
      tiles.addTo(map);
      layerRef.current = leaflet.layerGroup().addTo(map);
      map.on("click", (event) => callbacksRef.current.onCenterChange({
        lat: Number(event.latlng.lat.toFixed(6)),
        lon: Number(event.latlng.lng.toFixed(6)),
      }));
      mapRef.current = map;
      setReady(true);
      window.requestAnimationFrame(() => map?.invalidateSize());
    }).catch(() => { if (active) setMapError(true); });

    return () => {
      active = false;
      mapRef.current?.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!ready || !map || !layer) return;
    void import("leaflet").then((leaflet) => {
      layer.clearLayers();
      const focus = center ?? DEFAULT_CENTER;
      map.setView([focus.lat, focus.lon], center ? radiusM <= 1500 ? 15 : radiusM <= 3_000 ? 14 : 13 : 14, { animate: false });
      if (center) {
        leaflet.circle([center.lat, center.lon], {
          radius: radiusM,
          color: "#0066cc",
          weight: 2,
          opacity: 0.85,
          fillColor: "#4da3ff",
          fillOpacity: 0.13,
        }).addTo(layer);
      }
      for (const result of results) {
        leaflet.circleMarker([result.latitude, result.longitude], {
          radius: result.osmRef === selectedOsmRef ? 10 : 7,
          color: "#ffffff",
          weight: 2,
          fillColor: colorForTier(result.tier),
          fillOpacity: 1,
        }).addTo(layer).on("click", () => callbacksRef.current.onSelectResult(result.osmRef));
      }
    });
  }, [center, radiusM, ready, results, selectedOsmRef]);

  return (
    <div className={`map-frame ${className}`}>
      <div ref={containerRef} className="search-map" role="application" aria-label="Mapa OpenStreetMap; clique para escolher o centro da busca" />
      {mapError ? <div className="map-message" role="alert">Não foi possível carregar o mapa nesta janela.</div> : null}
      {!mapError && tileError ? <div className="map-message map-message-subtle" role="status">Os blocos do mapa não responderam; a busca continua disponível.</div> : null}
      <span className="sr-only">Use o mapa para marcar o centro. O círculo mostra o raio configurado.</span>
    </div>
  );
}

function colorForTier(tier: string) {
  if (tier === "Quente") return "#c4261d";
  if (tier === "Morno") return "#a85a00";
  if (tier === "Frio") return "#52657a";
  return "#0066cc";
}

