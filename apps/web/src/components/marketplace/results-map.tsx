"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet.markercluster";
import "leaflet/dist/leaflet.css";
import "leaflet.markercluster/dist/MarkerCluster.css";
import { defaultMapCenter } from "./google-maps-loader";
import type { MarketplaceListing } from "@/lib/marketplace";
import type { SearchCriteria } from "@/lib/saved-searches";
import { ListingImage } from "./listing-image";
import { getListingMedia } from "@/lib/listing-media";

function hasPin(row: MarketplaceListing): row is MarketplaceListing & {latitude:number; longitude:number} {
  return row.latitude != null && row.longitude != null && Math.abs(row.latitude) <= 90 && Math.abs(row.longitude) <= 180;
}

export default function ResultsMap({listings, criteria, onArea, customerPreview}: {
  listings: MarketplaceListing[];
  criteria: SearchCriteria;
  onArea: (box:string, name:string)=>void;
  customerPreview:boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const [selected, select] = useState("");
  const [offline, setOffline] = useState(false);
  const current = listings.find(row => row.id === selected);
  const missing = listings.filter(row => !hasPin(row));
  const href = (id:string) => "/listings/"+id+(customerPreview?"?view=customer":"");

  useEffect(() => {
    if (!host.current) return;
    const view = L.map(host.current, { maxZoom:19, minZoom:2, maxBounds:[[-85,-180],[85,180]] });
    map.current = view;
    L.tileLayer(process.env.NEXT_PUBLIC_MAP_TILE_URL || "https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      noWrap:true, maxZoom:19,
    }).on("tileerror",()=>setOffline(true)).on("tileload",()=>setOffline(false)).addTo(view);
    const markers = L.markerClusterGroup({
      maxClusterRadius: zoom => zoom < 12 ? 55 : 30,
      showCoverageOnHover:false,
      iconCreateFunction: group => L.divIcon({
        className:"", iconSize:[42,42],
        html:'<div class="grid h-full place-items-center rounded-full border-4 border-white bg-violet-700 font-bold text-white shadow-lg">'+group.getChildCount()+'</div>'
      })
    });
    const pins = listings.filter(hasPin);
    for (const row of pins) {
      const icon = L.divIcon({className:"",iconSize:[26,26],html:'<div class="h-full rounded-full border-4 border-white bg-violet-700 shadow-lg"></div>'});
      const text = document.createElement("span");
      text.textContent = row.priceLabel;
      markers.addLayer(L.marker([row.latitude,row.longitude], { icon, title:row.title,alt:row.title })
        .bindTooltip(text).on("click",()=>select(row.id)));
    }
    view.addLayer(markers);
    if (criteria.bounds) {
      const [s,w,n,e]=criteria.bounds.split(",").map(Number);
      const box=L.latLngBounds([s,w],[n,e]);
      L.rectangle(box,{color:"#6d46ff",weight:2,fillOpacity:0.04,interactive:false}).addTo(view);
      view.fitBounds(box,{padding:[16,16]});
    } else if (criteria.centerLatitude!=null && criteria.centerLongitude!=null && criteria.radiusKilometers) {
      const circle=L.circle([criteria.centerLatitude, criteria.centerLongitude],{radius:criteria.radiusKilometers*1000,weight:2,color:"#6d46ff",fillOpacity:0.05}).addTo(view);
      view.fitBounds(circle.getBounds());
    } else if(pins.length) view.fitBounds(markers.getBounds(),{padding:[30,30],maxZoom:15});
    else view.setView([defaultMapCenter.lat,defaultMapCenter.lng],10);
    const observer=new ResizeObserver(()=>view.invalidateSize());
    observer.observe(host.current);
    return ()=>{observer.disconnect();view.remove();map.current=null;};
  }, [criteria, listings]);

  function searchHere(){
    const b=map.current?.getBounds();
    if(b)onArea([Math.max(-90,b.getSouth()),Math.max(-180,b.getWest()),Math.min(90,b.getNorth()),Math.min(180,b.getEast())].join(","),"Map area");
  }

  return <div className="grid gap-3">
    <div className="relative isolate overflow-hidden rounded-2xl border border-[var(--line)]">
      <div ref={host} className="relative z-0 h-[55vh] min-h-80" aria-label="Listing locations" />
      <button type="button" className="absolute top-3 left-1/2 z-10 -translate-x-1/2 rounded-full bg-white px-4 py-2 text-sm font-bold whitespace-nowrap text-violet-800 shadow-md" onClick={searchHere}>Search this area</button>
    </div>
    <p role="status" className="text-sm text-[var(--muted)]">
      {offline ? "Map tiles unavailable. Switch to list view for all results." : listings.length ? `${listings.length-missing.length} of ${listings.length} results pinned. Choose a pin for details.` : "No matches here. Move the map and search again."}
    </p>
    {current && <Link className="flex items-center gap-4 rounded-xl border border-[var(--line)] p-3" href={href(current.id)}>
      <ListingImage className="h-20 w-24 rounded-lg object-cover" src={getListingMedia(current,true).src} alt="" />
      <div><strong>{current.title}</strong><p>{current.priceLabel} · {current.location}</p></div>
    </Link>}
    {!!missing.length && <section className="panel"><h3 className="font-bold">No map pin provided</h3>
      {missing.map(row=><Link key={row.id} className="block py-2 text-sm" href={href(row.id)}>{row.title} · {row.priceLabel}</Link>)}
    </section>}
  </div>;
}
