"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import {
  createBoostPackageAction,
  updateBoostPackageAction,
  deleteBoostPackageAction,
} from "@/app/(main)/actions";
import {
  humanizeBoostPlacement,
  type ApiBoostPackage,
  type ApiBoostPlacement,
} from "@/lib/marketplace";
import { AdminSubmitButton } from "./admin-form-feedback";
import { AdminPageHeader } from "./admin-page-header";
import { BoostIcon, PlacementIcon, duration, money } from "./boost-ui";
import s from "./boost.module.css";

type Package = ApiBoostPackage & { weight: number; ranking: boolean };
type Category = { id: string; label: string };
const placements: ApiBoostPlacement[] = [
  "TOP_LISTING",
  "HIGHLIGHTED_LISTING",
  "CATEGORY_PRIORITY",
  "HOMEPAGE_PROMOTION",
  "TIME_BASED_BOOST",
];
type Filter = "All" | "Active" | "Inactive";

export function BoostCatalog({
  packages,
  categories,
}: {
  packages: Package[];
  categories: Category[];
}) {
  const [filter, setFilter] = useState<Filter>("All");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Package | null>(null);
  const [revision, setRevision] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  function open(item: Package | null) {
    setEditing(item);
    setRevision((n) => n + 1);
    dialog.current?.showModal();
  }
  const active = packages.filter((p) => p.isActive).length;
  const counts = {
    All: packages.length,
    Active: active,
    Inactive: packages.length - active,
  };
  const rows = packages.filter(
    (p) =>
      (filter === "All" || p.isActive === (filter === "Active")) &&
      [
        p.name,
        p.slug,
        humanizeBoostPlacement(p.placement),
        ...(p.categories ?? []).map((c) => c.category.name),
      ]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  return (
    <>
      <AdminPageHeader
        eyebrow="Promotions"
        title="Boost packages"
        description="Manage seller prices, placement and availability."
        actions={
          <>
            <Link href="/admin/boosts" className={s.secondary}>
              Manage slots
            </Link>
            <button className={s.primary} onClick={() => open(null)}>
              <BoostIcon name="add" />
              New package
            </button>
          </>
        }
      />
      <section className={s.catalog} aria-label="Package catalog">
        <div className={s.toolbar}>
          <div className={s.tabs}>
            {(["All", "Active", "Inactive"] as const).map((key) => (
              <button
                key={key}
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
              >
                {key} <span>{counts[key]}</span>
              </button>
            ))}
          </div>
          <label className={s.search}>
            <BoostIcon name="search" />
            <input
              type="search"
              aria-label="Search packages"
              placeholder="Search packages or categories"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </div>
        <div className={s.columnHead} aria-hidden="true">
          <span>Package</span>
          <span>Price & duration</span>
          <span>Availability</span>
          <span>Ranking</span>
          <span>Status</span>
          <span>Actions</span>
        </div>
        {rows.map((p) => {
          const names = (p.categories ?? []).map((c) => c.category.name);
          return (
            <article className={s.row} key={p.id}>
              <div className={s.identity}>
                <PlacementIcon placement={p.placement} />
                <div>
                  <strong>{p.name}</strong>
                  <small>{humanizeBoostPlacement(p.placement)}</small>
                </div>
              </div>
              <div className={s.rate}>
                <strong>{money(p.price, p.currency)}</strong>
                <small>{duration(p.durationDays)}</small>
              </div>
              <div className={s.scope} title={names.join(", ")}>
                {names.length === 0
                  ? "All categories"
                  : names.length === 1
                    ? names[0]
                    : names.length + " categories"}
                {names.length > 1 && <small>{names.join(", ")}</small>}
              </div>
              <div className={s.rank}>
                {p.ranking ? "Weight " + p.weight : "Off"}
                <small>Order {p.sortOrder}</small>
              </div>
              <span className={s.status} data-active={p.isActive}>
                {p.isActive ? "Active" : "Inactive"}
              </span>
              <div className={s.actions}>
                <button
                  type="button"
                  className={s.secondary}
                  aria-label={"Edit " + p.name}
                  onClick={() => open(p)}
                >
                  <BoostIcon name="edit" size={15} />
                  Edit
                </button>
                {p.isActive && (
                  <form action={deleteBoostPackageAction}>
                    <input type="hidden" name="packageId" value={p.id} />
                    <AdminSubmitButton
                      className={s.square}
                      title="Disable package"
                      aria-label={"Disable " + p.name}
                      pendingText="…"
                      confirmMessage={
                        'Disable "' +
                        p.name +
                        '"? Sellers will no longer be able to buy it.'
                      }
                    >
                      <BoostIcon name="pause" size={16} />
                    </AdminSubmitButton>
                  </form>
                )}
              </div>
            </article>
          );
        })}
        {!rows.length && (
          <div className={s.empty}>
            <strong>
              {packages.length
                ? "No matching packages"
                : "Create your first boost package"}
            </strong>
            <button
              className={s.secondary}
              onClick={() => {
                setFilter("All");
                setQuery("");
                if (!packages.length) open(null);
              }}
            >
              {packages.length ? "Clear filters" : "New package"}
            </button>
          </div>
        )}
      </section>
      <dialog
        ref={dialog}
        className={s.editor}
        aria-labelledby="package-heading"
      >
        <PackageEditor
          key={revision}
          item={editing}
          categories={categories}
          close={() => dialog.current?.close()}
        />
      </dialog>
    </>
  );
}

function PackageEditor({
  item,
  categories,
  close,
}: {
  item: Package | null;
  categories: Category[];
  close: () => void;
}) {
  const [selected, setSelected] = useState(
    () => item?.categories?.map((c) => c.categoryId) ?? [],
  );
  const [limited, setLimited] = useState(selected.length > 0);
  const [query, setQuery] = useState("");
  const [placement, setPlacement] = useState<ApiBoostPlacement>(
    item?.placement ?? "TOP_LISTING",
  );
  const [name, setName] = useState(item?.name ?? "");
  const [price, setPrice] = useState(String(item?.price ?? 25));
  const [currency, setCurrency] = useState(item?.currency ?? "AED");
  const [days, setDays] = useState(String(item?.durationDays ?? 7));
  const available = categories.filter((c) =>
    c.label.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <form
      action={item ? updateBoostPackageAction : createBoostPackageAction}
      className={s.editForm}
    >
      {item && <input type="hidden" name="packageId" value={item.id} />}
      <header className={s.head}>
        <div>
          <span className={s.kicker}>Boost packages</span>
          <h2 id="package-heading">{item ? "Edit package" : "New package"}</h2>
        </div>
        <button
          type="button"
          aria-label="Close editor"
          className={s.square}
          onClick={close}
        >
          <BoostIcon name="close" />
        </button>
      </header>
      <div className={s.scroll}>
        <div className={s.preview}>
          <div className={s.identity}>
            <PlacementIcon placement={placement} />
            <div>
              <strong>
                {name.trim() || humanizeBoostPlacement(placement)}
              </strong>
              <small>{humanizeBoostPlacement(placement)}</small>
            </div>
          </div>
          <div className={s.rate}>
            <strong>{money(price, currency)}</strong>
            <small>{duration(Number(days))}</small>
          </div>
        </div>
        <div className={s.fields}>
          <label>
            Package name
            <input
              name="name"
              required
              minLength={2}
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Premium top ad"
            />
          </label>
          <label>
            Placement
            <select
              name="placement"
              value={placement}
              onChange={(e) =>
                setPlacement(e.target.value as ApiBoostPlacement)
              }
            >
              {placements.map((p) => (
                <option key={p} value={p}>
                  {humanizeBoostPlacement(p)}
                </option>
              ))}
            </select>
          </label>
          <label className={s.full}>
            Description
            <textarea
              name="description"
              rows={2}
              maxLength={300}
              defaultValue={item?.description ?? ""}
              placeholder="Describe the benefit sellers will see"
            />
          </label>
          <div className={s.pricing}>
            <label>
              Price
              <input
                name="price"
                type="number"
                min="0"
                step="0.01"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                required
              />
            </label>
            <label>
              Currency
              <input
                name="currency"
                pattern="[A-Za-z]{3}"
                maxLength={3}
                value={currency}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                required
              />
            </label>
            <label>
              Duration (days)
              <input
                name="durationDays"
                type="number"
                min="1"
                max="90"
                value={days}
                onChange={(e) => setDays(e.target.value)}
                required
              />
            </label>
          </div>
        </div>
        <div className={s.block}>
          <h3>Category availability</h3>
          <div className={s.segment}>
            {[false, true].map((value) => (
              <button
                type="button"
                key={String(value)}
                aria-pressed={limited === value}
                onClick={() => setLimited(value)}
              >
                {value ? "Selected categories" : "All categories"}
              </button>
            ))}
          </div>
          {limited && (
            <>
              <label className={s.search}>
                <BoostIcon name="search" />
                <input
                  aria-label="Search categories"
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Find a category"
                />
              </label>
              <div className={s.choices}>
                {available.map((c) => (
                  <label key={c.id}>
                    <input
                      type="checkbox"
                      checked={selected.includes(c.id)}
                      onChange={(e) =>
                        setSelected(
                          e.target.checked
                            ? [...selected, c.id]
                            : selected.filter((id) => id !== c.id),
                        )
                      }
                    />
                    {c.label}
                  </label>
                ))}
                {!available.length && <small>No matching categories</small>}
              </div>
              <div className={s.line}>
                <b>{selected.length} selected</b>
                <button type="button" onClick={() => setSelected([])}>
                  Clear selection
                </button>
              </div>
              {selected.map((id) => (
                <input type="hidden" key={id} name="categoryIds" value={id} />
              ))}
              <small>
                Choose at least one category. For the same placement and
                duration, its price takes precedence over parent and global
                prices.
              </small>
            </>
          )}
        </div>
        <div className={s.block}>
          <label className={s.toggle}>
            <span>
              Available to sellers
              <small>Switch off to stop new purchases.</small>
            </span>
            <input
              type="checkbox"
              role="switch"
              name="isActive"
              value="true"
              defaultChecked={item?.isActive ?? true}
            />
          </label>
          <label className={s.toggle}>
            <span>
              Apply ranking weight
              <small>Use this package’s weight in recommended results.</small>
            </span>
            <input
              type="checkbox"
              role="switch"
              name="priorityEnabled"
              value="true"
              defaultChecked={item?.ranking ?? true}
            />
          </label>
          <div className={s.fields}>
            <label>
              Priority weight
              <input
                name="priorityWeight"
                type="number"
                min="0"
                max="10000"
                defaultValue={item?.weight ?? 0}
              />
            </label>
            <label>
              Display order
              <input
                name="sortOrder"
                type="number"
                min="0"
                defaultValue={item?.sortOrder ?? 0}
              />
            </label>
          </div>
        </div>
      </div>
      <footer className={s.foot}>
        <button className={s.secondary} onClick={close} type="button">
          Cancel
        </button>
        <AdminSubmitButton
          className={s.primary}
          disabled={(limited && !selected.length) || name.trim().length < 2}
          pendingText="Saving…"
        >
          {item ? "Save changes" : "Create package"}
        </AdminSubmitButton>
      </footer>
    </form>
  );
}
