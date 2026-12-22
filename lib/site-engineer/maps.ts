import type { SiteSpec } from "./spec";
export const MAP_SCRIPT = `document.querySelectorAll('[data-map-url]').forEach(function(button){button.addEventListener('click',function(){var frame=document.createElement('iframe');frame.src=button.dataset.mapUrl;frame.title='Localização no Google Maps';frame.width='600';frame.height='360';frame.loading='lazy';frame.referrerPolicy='strict-origin-when-cross-origin';frame.allowFullscreen=true;button.parentElement.appendChild(frame);button.remove();},{once:true});});`;
export function embedUrl(spec: SiteSpec) {
  if (!spec.source.embedApiKey || (!spec.contact.address && spec.contact.latitude === undefined)) return "";
  const query = spec.contact.latitude !== undefined ? `${spec.contact.latitude},${spec.contact.longitude}` : `${spec.contact.address}, ${spec.meta.city}`;
  return `https://www.google.com/maps/embed/v1/place?key=${encodeURIComponent(spec.source.embedApiKey)}&q=${encodeURIComponent(query)}`;
}

