"use client";
import {useTranslate} from "./language";

import { useEffect, useId, useState } from "react";
import { useRouter } from "next/navigation";

type Suggestion = {
  id: string;
  type: "listing" | "user" | "area";
  metadata?: { bounds?: string };
  label: string;
  subtitle?: string;
};

export function SearchKeyword({
  value,
  onChange,
  onSelect,
  onArea,
  placeholder,
  className,
}: {
  value?: string;
  onChange?: (value: string) => void;
  onSelect?: (value: string) => void;
  onArea?: (bounds: string, label: string) => void;
  placeholder: string;
  className?: string;
}) {
  const router = useRouter();
  const t=useTranslate();
  const id = useId();
  const [local, setLocal] = useState("");
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(-1);
  const [result, setResult] = useState<{ query: string; rows: Suggestion[] }>({
    query: "",
    rows: [],
  });
  const query = (value ?? local).trim();
  const options = focused && result.query === query ? result.rows : [];
  useEffect(() => {
    if (!focused || query.length < 2 || query.length > 100) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(
          "/api/search/suggestions?q=" + encodeURIComponent(query),
          { signal: controller.signal },
        );
        const { data } = (await response.json()) as { data: Suggestion[] };
        if (!controller.signal.aborted)
          setResult({ query, rows: data.filter((row) => row.label && row.id) });
      } catch {
        /* Keep normal search available. */
      }
    }, 220);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [focused, query]);

  function change(text: string) {
    setLocal(text);
    onChange?.(text);
    setActive(-1);
  }
  function choose(item: Suggestion) {
    setFocused(false);
    if (item.type === "area" && item.metadata?.bounds) {
      const bounds = item.metadata.bounds;
      if (onArea) onArea(bounds, item.label);
      else {
        const [s,w,n,e] = bounds.split(",").map(Number);
        router.push("/search?" + new URLSearchParams({bounds, location: item.label, lat: String((s+n)/2), lng: String((w+e)/2)}));
      }
      return;
    }
    if (item.type === "user") {
      router.push("/sellers/" + encodeURIComponent(item.id));
      return;
    }
    change(item.label);
    if (onSelect) onSelect(item.label);
    else router.push("/listings/" + encodeURIComponent(item.id));
  }
  return (
    <div className="relative min-w-0 flex-1">
      <input
        name="q"
        type="search"
        role="combobox"
        aria-label={t("Search listings")}
        aria-controls={id}
        aria-expanded={options.length > 0}
        aria-autocomplete="list"
        aria-activedescendant={options[active] ? id + "-" + active : undefined}
        autoComplete="off"
        placeholder={t(placeholder)}
        className={"w-full " + (className ?? "")}
        value={value ?? local}
        onChange={(event) => {
          change(event.target.value);
          setFocused(true);
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          setActive(-1);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") {
            event.preventDefault();
            setFocused(false);
            setActive(-1);
          }
          if (!options.length) return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setActive(
              event.key === "ArrowDown"
                ? (active + 1) % options.length
                : active <= 0
                  ? options.length - 1
                  : active - 1,
            );
          } else if (event.key === "Enter" && options[active]) {
            event.preventDefault();
            choose(options[active]);
          }
        }}
      />
      {options.length > 0 && (
        <ul
          id={id}
          role="listbox"
          aria-label="Search suggestions"
          className="absolute inset-x-0 top-full z-50 mt-1 max-h-72 overflow-auto rounded-xl border border-slate-200 bg-white p-1.5 text-left text-sm text-slate-900 shadow-xl"
        >
          {options.map((item, index) => (
            <li
              key={item.type + item.id}
              id={id + "-" + index}
              role="option"
              aria-selected={active === index}
              className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-3 py-2.5 hover:bg-slate-100 aria-selected:bg-violet-100"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(item)}
            >
              <span dir="auto" className="truncate font-semibold">{item.label}</span>
              <span className="max-w-[36%] truncate text-xs text-slate-500">
                {item.type === "user" ? "Profile" : item.type === "area" ? "Area · " + item.subtitle : item.subtitle || "Listing"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
