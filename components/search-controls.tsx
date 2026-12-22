"use client";

import { LoaderCircle, MapPin, Search } from "lucide-react";
import type { FormEvent } from "react";
import type { CategoryId, GeoResult } from "./search-types";
import { categoryLabels } from "./search-types";

type SearchControlsProps = {
  locationText: string;
  onLocationTextChange: (value: string) => void;
  categories: CategoryId[];
  onCategoriesChange: (value: CategoryId[]) => void;
  radiusM: number;
  onRadiusChange: (value: number) => void;
  suggestions: GeoResult[];
  onChooseLocation: (value: GeoResult) => void;
  busy: boolean;
  error: string | null;
  message: string | null;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
};

const categoryOrder = Object.keys(categoryLabels) as CategoryId[];

export function SearchControls(props: SearchControlsProps) {
  const toggleCategory = (category: CategoryId) => {
    const selected = props.categories.includes(category);
    if (selected && props.categories.length === 1) return;
    props.onCategoriesChange(selected ? props.categories.filter((item) => item !== category) : [...props.categories, category]);
  };

  return (
    <section className="search-controls-card" aria-label="Critérios da busca">
      <form onSubmit={props.onSubmit}>
        <div className="search-form-row">
          <label className="field-label search-location-field" htmlFor="search-location">
            Localização
            <input
              id="search-location"
              type="search"
              autoComplete="off"
              maxLength={160}
              value={props.locationText}
              onChange={(event) => props.onLocationTextChange(event.currentTarget.value)}
              placeholder="Ex.: restaurantes em Copacabana, Rio de Janeiro"
              aria-describedby="search-location-help"
            />
          </label>
          <button className="button button-primary search-submit" type="submit" disabled={props.busy || props.categories.length === 0}>
            {props.busy ? <LoaderCircle className="spin" aria-hidden="true" size={17} /> : <Search aria-hidden="true" size={17} />}
            {props.busy ? "Buscando…" : "Buscar"}
          </button>
        </div>
        <p className="field-hint" id="search-location-help">Digite um bairro ou endereço, ou use latitude e longitude. A busca por texto consulta o Nominatim quando você envia o formulário.</p>

        <div className="search-options-row">
          <fieldset className="category-fieldset">
            <legend>Categorias</legend>
            <div className="category-chips">
              {categoryOrder.map((category) => {
                const pressed = props.categories.includes(category);
                return (
                  <button
                    key={category}
                    type="button"
                    className={`category-chip${pressed ? " selected" : ""}`}
                    aria-pressed={pressed}
                    onClick={() => toggleCategory(category)}
                  >{categoryLabels[category]}</button>
                );
              })}
            </div>
          </fieldset>
          <label className="radius-control" htmlFor="search-radius">
            <span><strong>Raio</strong><output htmlFor="search-radius">{formatKilometers(props.radiusM)} km</output></span>
            <input
              id="search-radius"
              type="range"
              min={500}
              max={10_000}
              step={500}
              value={props.radiusM}
              onChange={(event) => props.onRadiusChange(Number(event.currentTarget.value))}
            />
            <span className="radius-limits"><span>0,5 km</span><span>10 km</span></span>
          </label>
        </div>
      </form>

      {props.suggestions.length > 0 ? (
        <div className="location-suggestions" role="group" aria-label="Escolha a localização">
          <strong>Escolha um resultado do mapa</strong>
          {props.suggestions.map((location) => (
            <button className="location-suggestion" type="button" key={location.id} onClick={() => props.onChooseLocation(location)}>
              <MapPin aria-hidden="true" size={16} />
              <span>{location.label}</span>
              <small>{location.city}{location.state ? `, ${location.state}` : ""}</small>
            </button>
          ))}
        </div>
      ) : null}
      {props.error ? <p className="form-error search-feedback" role="alert">{props.error}</p> : null}
      {props.message ? <p className="search-feedback search-notice" role="status">{props.message}</p> : null}
    </section>
  );
}

function formatKilometers(radiusM: number) {
  return (radiusM / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 });
}

