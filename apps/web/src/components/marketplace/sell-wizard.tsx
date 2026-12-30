"use client";
import {T} from "@/components/marketplace/language";

import {Quality} from "./quality";
import { PriceGuide } from "./insight-forms";
import { ListingCamera } from "./listing-camera";
import { SpinFields, SpinSetup } from "./product-spin";

import { attributeError } from "@/lib/listing-attributes";

import { photoUploadsEnabled, usePhotoDraft, photoValue, maxListingImages, PhotoPreview, type DraftPhoto } from "./photo-draft";
import {
  useActionState,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import {
  createListingAction,
  getListingQuotaAction,
  saveListingDraftAction,
} from "@/app/(main)/actions";
import { LocationPicker } from "@/components/marketplace/location-picker";
import {
  type AttributeField,
  type ApiListingQuota,
  type FormActionState,
  type MarketplaceCategory,
} from "@/lib/marketplace";


type DraftState = {
  spin?: boolean;
  clientDraftKey: string;
  draftListingId?: string;
  savedFingerprint?: string;
  categorySlug: string;
  title: string;
  description: string;
  price: string;
  location: string;
  latitude: number | null;
  longitude: number | null;
  attributes: Record<string, string | boolean>;
  images: DraftPhoto[];
  stepIndex?: number;
};

type CategoryNode = MarketplaceCategory & {
  nestedChildren: CategoryNode[];
};

type StepKey = "category" | "details" | "photos" | "price" | "review";

const initialState: FormActionState = {
  message: null,
};

const steps: Array<{ key: StepKey; label: string }> = [
  { key: "category", label: "Category" },
  { key: "details", label: "Details" },
  { key: "photos", label: "Photos" },
  { key: "price", label: "Price" },
  { key: "review", label: "Review" },
];

const stepDescriptions: Record<StepKey, string> = {
  category: "Place your listing in the exact branch buyers are already browsing.",
  details: "Write a sharp title, a convincing description, and all required specs.",
  photos: photoUploadsEnabled ? "Use clean photos and drag the best image into the cover position." : "Continue without adding new photos.",
  price: "Set a clear price and location so buyers can assess the offer quickly.",
  review: "Check the final listing snapshot before sending it for approval.",
};

function createDraftKey() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }

  return `draft-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function buildCategoryTree(categories: MarketplaceCategory[]) {
  const childrenByParent = new Map<string, MarketplaceCategory[]>();
  const categorySlugs = new Set(categories.map((category) => category.slug));
  const roots: MarketplaceCategory[] = [];

  for (const category of categories) {
    if (category.parentSlug && categorySlugs.has(category.parentSlug)) {
      const children = childrenByParent.get(category.parentSlug) ?? [];
      children.push(category);
      childrenByParent.set(category.parentSlug, children);
    } else {
      roots.push(category);
    }
  }

  function attach(category: MarketplaceCategory): CategoryNode {
    return {
      ...category,
      nestedChildren: (childrenByParent.get(category.slug) ?? []).map(attach),
    };
  }

  return roots.map(attach);
}

function getCategoryPath(category: MarketplaceCategory, categories: MarketplaceCategory[]) {
  const path = [category.name];
  const bySlug = new Map(categories.map((item) => [item.slug, item]));
  let parentSlug = category.parentSlug;
  const seen = new Set([category.slug]);

  while (parentSlug && !seen.has(parentSlug)) {
    const parent = bySlug.get(parentSlug);

    if (!parent) {
      break;
    }

    path.unshift(parent.name);
    seen.add(parent.slug);
    parentSlug = parent.parentSlug;
  }

  return path.join(" / ");
}

function findCategoryNode(nodes: CategoryNode[], slug?: string): CategoryNode | undefined {
  if (!slug) {
    return undefined;
  }

  for (const node of nodes) {
    if (node.slug === slug) {
      return node;
    }

    const child = findCategoryNode(node.nestedChildren, slug);

    if (child) {
      return child;
    }
  }

  return undefined;
}

function getCategoryNodePath(nodes: CategoryNode[], slug?: string): CategoryNode[] {
  if (!slug) {
    return [];
  }

  for (const node of nodes) {
    if (node.slug === slug) {
      return [node];
    }

    const childPath = getCategoryNodePath(node.nestedChildren, slug);

    if (childPath.length) {
      return [node, ...childPath];
    }
  }

  return [];
}

function buildInitialDraft(categories: MarketplaceCategory[]): DraftState {
  const firstSelectable =
    categories.find((category) => !category.parentSlug) ?? categories[0];

  return {
    clientDraftKey: createDraftKey(),
    categorySlug: firstSelectable?.slug ?? "",
    title: "",
    description: "",
    price: "",
    location: "",
    latitude: null,
    longitude: null,
    attributes: {},
    images: [],
  };
}

function hasDraftContent(draft: DraftState) {
  return Boolean(
    draft.title.trim() ||
      draft.description.trim() ||
      draft.price.trim() ||
      draft.location.trim() ||
      draft.latitude != null ||
      draft.longitude != null ||
      draft.images.length ||
      Object.values(draft.attributes).some((value) => String(value).trim())
  );
}

function buildDraftFingerprint(draft: DraftState) {
  return JSON.stringify({
    clientDraftKey: draft.clientDraftKey,
    categorySlug: draft.categorySlug,
    title: draft.title,
    description: draft.description,
    price: draft.price,
    location: draft.location,
    latitude: draft.latitude,
    longitude: draft.longitude,
    attributes: Object.entries(draft.attributes).sort(([left], [right]) =>
      left.localeCompare(right),
    ),
    images: draft.images.map((image) => ({
      id: image.id,
      assetId: image.assetId,
    })),
    spin: draft.spin,
  });
}

function moveItem<T>(items: T[], fromIndex: number, toIndex: number) {
  const nextItems = [...items];
  const [item] = nextItems.splice(fromIndex, 1);

  if (item === undefined) {
    return items;
  }

  nextItems.splice(toIndex, 0, item);
  return nextItems;
}

function HiddenListingInputs({ draft, fields }: { draft: DraftState; fields: AttributeField[] }) {
  return (
    <>
      <input type="hidden" name="clientDraftKey" value={draft.clientDraftKey} />
      {draft.spin && <SpinFields enabled count={draft.images.length}/>}
      <input type="hidden" name="draftListingId" value={draft.draftListingId ?? ""} />
      <input type="hidden" name="categorySlug" value={draft.categorySlug} />
      <input type="hidden" name="title" value={draft.title} />
      <input type="hidden" name="description" value={draft.description} />
      <input type="hidden" name="price" value={draft.price} />
      <input type="hidden" name="currency" value="AED" />
      <input type="hidden" name="location" value={draft.location} />
      <input type="hidden" name="latitude" value={draft.latitude ?? ""} />
      <input type="hidden" name="longitude" value={draft.longitude ?? ""} />
      {fields.map(({ key, type }) => (
        <span hidden key={key}>
          <input type="hidden" name={`attributeType:${key}`} value={type} />
          <input type="hidden" name={`attribute:${key}`} value={String(draft.attributes[key] ?? "")} />
        </span>
      ))}
      {draft.images.map((image) => (
        <input key={image.id} type="hidden" name="image" value={photoValue(image)} />
      ))}
    </>
  );
}

function fieldValueLabel(field: AttributeField, value: string | boolean | undefined) {
  if (typeof value === "boolean") {
    return value ? "Yes" : "No";
  }

  return value || `No ${field.label.toLowerCase()} added`;
}

function hasSelectedListingLocation(draft: DraftState) {
  return Boolean(
    draft.location.trim() ||
      (draft.latitude != null && draft.longitude != null),
  );
}

export function SellWizard({ categories, owner }: { categories: MarketplaceCategory[]; owner: string }) {
  const [publishState, publishAction, publishPending] = useActionState(
    createListingAction,
    initialState
  );
  const [draftState, draftAction, draftPending] = useActionState(
    saveListingDraftAction,
    initialState
  );
  const draftFormRef = useRef<HTMLFormElement>(null);
  const { draft, setDraft, ready, blocked: isPreparingImages, addImages: addImageFiles, status, startNew } =
    usePhotoDraft<DraftState>(owner, "sell", () => buildInitialDraft(categories), publishState.redirectTo);
  const stepIndex = draft.stepIndex ?? 0;
  const setStepIndex = (index: number) => updateDraft({ stepIndex: index });
  const submittedFingerprint = useRef("");
  const [quotaResult, setQuotaResult] = useState<{ slug: string; quota: ApiListingQuota | null; message: string | null } | null>(null);
  useEffect(() => {
    let active = true;
    void getListingQuotaAction(draft.categorySlug).then((result) => {
      if (active) setQuotaResult({ slug: draft.categorySlug, ...result });
    });
    return () => { active = false; };
  }, [draft.categorySlug]);
  const [stepMessage, setStepMessage] = useState<string | null>(null);
  const [draggingImageId, setDraggingImageId] = useState<string | null>(null);
  const [isPhotoDropActive, setIsPhotoDropActive] = useState(false);
  const [categoryBrowsePath, setCategoryBrowsePath] = useState<string[]>([]);

  const categoryTree = useMemo(() => buildCategoryTree(categories), [categories]);
  const category =
    categories.find((item) => item.slug === draft.categorySlug) ?? categories[0];
  const selectedCategoryNode = useMemo(
    () => findCategoryNode(categoryTree, category?.slug),
    [categoryTree, category?.slug]
  );
  const browsingParentSlug =
    categoryBrowsePath.length > 0
      ? categoryBrowsePath[categoryBrowsePath.length - 1]
      : undefined;
  const browsingParentNode = useMemo(
    () => findCategoryNode(categoryTree, browsingParentSlug),
    [categoryTree, browsingParentSlug]
  );
  const browsingPathNodes = useMemo(
    () => getCategoryNodePath(categoryTree, browsingParentSlug),
    [categoryTree, browsingParentSlug]
  );
  const visibleCategoryNodes = browsingParentNode
    ? browsingParentNode.nestedChildren
    : categoryTree;
  const selectedCategoryPath = category
    ? getCategoryPath(category, categories)
    : "No category selected";
  const selectedCategoryChildCount =
    selectedCategoryNode?.nestedChildren.length ?? category?.children?.length ?? 0;
  const categoryCanList = Boolean(
    category &&
      category.slug === draft.categorySlug &&
      category.isActive !== false &&
      selectedCategoryChildCount === 0,
  );
  const step = steps[stepIndex];
  const completedChecks = [
    Boolean(categoryCanList),
    Boolean(draft.title.trim() && draft.description.trim().length >= 10),
    !photoUploadsEnabled || draft.images.length > 0,
    Boolean(draft.price.trim() && hasSelectedListingLocation(draft)),
  ];
  const completedStepCount = completedChecks.filter(Boolean).length;
  const progressPercent = Math.round((completedStepCount / completedChecks.length) * 100);
  const effectiveDraft = useMemo(
    () =>
      draftState.draftListingId &&
      draftState.draftListingId !== draft.draftListingId
        ? { ...draft, draftListingId: draftState.draftListingId }
        : draft,
    [draft, draftState.draftListingId]
  );
  const draftFingerprint = useMemo(
    () => buildDraftFingerprint(effectiveDraft),
    [effectiveDraft],
  );

  useEffect(() => {
    if (!draftState.savedAt || !draftState.draftListingId) return;
    const savedFingerprint = submittedFingerprint.current;
    setDraft(current => ({ ...current, draftListingId: draftState.draftListingId, savedFingerprint }));
  }, [draftState.savedAt, draftState.draftListingId, setDraft]);

  useEffect(() => {
    const handle = window.setInterval(() => {
      if (
        publishPending ||
        draftPending ||
        isPreparingImages ||
        (!effectiveDraft.draftListingId && !hasDraftContent(effectiveDraft)) ||
        draftFingerprint === effectiveDraft.savedFingerprint
      ) {
        return;
      }

      if (draftFormRef.current) {
        draftFormRef.current?.requestSubmit();
      }
    }, 30000);

    return () => window.clearInterval(handle);
  }, [draftFingerprint, draftPending, effectiveDraft, isPreparingImages, publishPending]);

  function updateDraft(patch: Partial<DraftState>) {
    setDraft((current) => ({ ...current, ...patch }));
  }

  function updateAttribute(key: string, value: string | boolean) {
    setDraft((current) => ({
      ...current,
      attributes: {
        ...current.attributes,
        [key]: value,
      },
    }));
  }

  function handleCategoryChoice(node: CategoryNode) {
    updateDraft({ categorySlug: node.slug, attributes: {} });
    setStepMessage(null);

    if (node.nestedChildren.length) {
      setCategoryBrowsePath((current) => [...current, node.slug]);
    }
  }

  function goToCategoryPath(index: number) {
    setCategoryBrowsePath(browsingPathNodes.slice(0, index + 1).map((node) => node.slug));
  }

  function renderAttributeFieldInput(field: AttributeField) {
    if (field.type === "select") {
      return (
        <select
          value={String(draft.attributes[field.key] ?? "")}
          onChange={(event) => updateAttribute(field.key, event.target.value)}
          className="surface-input sell-wizard-form-control w-full text-sm"
        >
          <option value="">Select {field.label}</option>
          {field.options?.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      );
    }

    if (field.type === "toggle") {
      return (
        <select
          value={String(draft.attributes[field.key] ?? "")}
          onChange={(event) => {
            const value = event.target.value;
            updateAttribute(field.key, value === "" ? "" : value === "true");
          }}
          className="surface-input sell-wizard-form-control w-full text-sm"
        >
          <option value="">Select {field.label}</option>
          <option value="true"><T>Yes</T></option>
          <option value="false"><T>No</T></option>
        </select>
      );
    }

    return (
      <input
        value={String(draft.attributes[field.key] ?? "")}
        onChange={(event) => updateAttribute(field.key, event.target.value)}
        className="surface-input sell-wizard-form-control w-full text-sm"
        step={field.type === "number" ? "any" : undefined}
        type={field.type === "number" ? "number" : "text"}
      />
    );
  }

  function validateStep(targetStep = stepIndex) {
    if (targetStep === 0 && !categoryCanList) {
      return "Choose an active category with no subcategories.";
    }

    if (targetStep === 1) {
      if (draft.title.trim().length < 3) {
        return "Add a clear title before moving ahead.";
      }

      if (draft.description.trim().length < 10) {
        return "Add a short but useful description.";
      }

      return attributeError(category?.schema ?? [], draft.attributes);
    }

    if (targetStep === 3) {
      if (!draft.price.trim()) {
        return "Add the listing price.";
      }

      if (!hasSelectedListingLocation(draft)) {
        return "Add the listing location.";
      }
    }

    return null;
  }

  function goToStep(nextStepIndex: number) {
    if (nextStepIndex <= stepIndex) {
      setStepIndex(nextStepIndex);
      setStepMessage(null);
      return;
    }

    for (let index = stepIndex; index < nextStepIndex; index += 1) {
      const message = validateStep(index);

      if (message) {
        setStepMessage(message);
        return;
      }
    }

    setStepMessage(null);
    setStepIndex(nextStepIndex);
  }

  async function handleImageSelection(event: ChangeEvent<HTMLInputElement>) {
    const selectedFiles = Array.from(event.target.files ?? []);
    event.target.value = "";
    await addImageFiles(selectedFiles);
  }

  function removeImage(imageId: string) {
    setDraft((current) => ({
      ...current,
      images: current.images.filter((image) => image.id !== imageId),
    }));
  }

  function makeCover(imageId: string) {
    setDraft((current) => {
      const index = current.images.findIndex((image) => image.id === imageId);

      if (index <= 0) {
        return current;
      }

      return {
        ...current,
        images: moveItem(current.images, index, 0),
      };
    });
  }

  function moveImage(imageId: string, direction: -1 | 1) {
    setDraft((current) => {
      const index = current.images.findIndex((image) => image.id === imageId);
      const nextIndex = index + direction;

      if (index < 0 || nextIndex < 0 || nextIndex >= current.images.length) {
        return current;
      }

      return {
        ...current,
        images: moveItem(current.images, index, nextIndex),
      };
    });
  }

  function handlePhotoFileDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setIsPhotoDropActive(false);

    if (isPreparingImages) {
      return;
    }

    void addImageFiles(Array.from(event.dataTransfer.files));
  }

  function handleImageDrop(event: DragEvent<HTMLDivElement>, targetImageId: string) {
    event.preventDefault();

    if (event.dataTransfer.files.length) {
      void addImageFiles(Array.from(event.dataTransfer.files));
      setDraggingImageId(null);
      return;
    }

    if (!draggingImageId || draggingImageId === targetImageId) {
      setDraggingImageId(null);
      return;
    }

    setDraft((current) => {
      const fromIndex = current.images.findIndex((image) => image.id === draggingImageId);
      const toIndex = current.images.findIndex((image) => image.id === targetImageId);

      if (fromIndex < 0 || toIndex < 0) {
        return current;
      }

      return {
        ...current,
        images: moveItem(current.images, fromIndex, toIndex),
      };
    });
    setDraggingImageId(null);
  }

  if (!category) {
    return (
      <div className="panel">
        No active categories are available yet. Add categories in the admin area first.
      </div>
    );
  }

  if (!ready) return <p role="status">Restoring draft...</p>;

  return (
    <>
      <section className="panel grid gap-2 text-sm" aria-live="polite">
        <h2 className="font-bold">Your effective listing rule</h2>
        {!quotaResult || quotaResult.slug !== draft.categorySlug ? <p>Loading category rules…</p> : quotaResult.quota ? <>
          <p>{quotaResult.quota.tierName} · {quotaResult.quota.freeListingRemaining} of {quotaResult.quota.freeListingAllowance} free slots remaining in this category pool.</p>
          <p>Next submission: {quotaResult.quota.listingFeeCurrency} {quotaResult.quota.effectiveFeeAmount}. After free slots: {quotaResult.quota.listingFeeCurrency} {quotaResult.quota.listingFeeAmount}.</p>
          <p>Pending: {quotaResult.quota.pendingListingCount} / {quotaResult.quota.pendingListingLimit ?? "Unlimited"}. Active: {quotaResult.quota.activeListingCount} / {quotaResult.quota.activeListingLimit ?? "Unlimited"}.</p>
          <p>Monthly free slots reset on {quotaResult.quota.resetsAt?.slice(0, 10)} at 00:00 UTC. Inherited categories share the same pool. Availability is checked again when you submit.</p>
          {quotaResult.quota.canSubmit === false ? <p className="font-bold text-red-700">Your listing cap has been reached. Wait for review or upgrade your seller tier.</p> : null}
        </> : <p>{quotaResult.message}</p>}
      </section>
      <form
        id="listing-draft-form"
        ref={draftFormRef}
        action={draftAction}
        onSubmit={(event) => {
          if (draftPending || publishPending || isPreparingImages) event.preventDefault();
          else submittedFingerprint.current = draftFingerprint;
        }}
        className="hidden"
      >
        <HiddenListingInputs draft={effectiveDraft} fields={category?.schema ?? []} />
      </form>

      <form
        action={publishAction}
        onSubmit={(event) => {
          if (isPreparingImages || draftPending) return event.preventDefault();
          for (let index = 0; index < steps.length; index += 1) {
            const error = validateStep(index);
            if (error) {
              event.preventDefault();
              setStepIndex(index);
              setStepMessage(error);
              return;
            }
          }
        }}
        className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.7fr)_22rem]"
      >
        <HiddenListingInputs draft={effectiveDraft} fields={category?.schema ?? []} />

        <section className="panel sell-wizard-shell grid h-fit gap-4 self-start">
          {stepMessage ? (
            <p className="rounded-md border border-[#e7b6a9] bg-[#fff3ef] px-4 py-3 text-sm font-semibold text-[#9f321e]">
              {stepMessage}
            </p>
          ) : null}

          {step.key === "category" ? (
            <div className="sell-wizard-taxonomy-stage">
              <div className="sell-wizard-taxonomy-head">
                <p className="section-eyebrow"><T>Choose category</T></p>
                <h3><T>Select a category</T></h3>
                <p>Pick the closest branch, then continue filling the form from the right panel.</p>
              </div>

              <div className="sell-wizard-taxonomy-panel">
                <div className="sell-wizard-taxonomy-trail">
                  <button
                    type="button"
                    onClick={() => setCategoryBrowsePath([])}
                    className="sell-wizard-taxonomy-root"
                  >
                    <T>All categories</T>
                  </button>
                  <span aria-hidden="true">/</span>
                  {browsingPathNodes.length ? (
                    browsingPathNodes.map((node, index) => (
                      <button
                        key={node.slug}
                        type="button"
                        onClick={() => goToCategoryPath(index)}
                        className="sell-wizard-taxonomy-crumb"
                      >
                        {node.name}
                      </button>
                    ))
                  ) : (
                    <span className="sell-wizard-taxonomy-current">
                      {category.name}
                    </span>
                  )}
                </div>

                <div className="sell-wizard-taxonomy-status">
                  <div>
                    <span className="sell-wizard-taxonomy-status-label">
                      Current selection
                    </span>
                    <strong>{selectedCategoryPath}</strong>
                  </div>
                  <span
                    className={`sell-wizard-taxonomy-badge ${
                      categoryCanList
                        ? "sell-wizard-taxonomy-badge-ready"
                        : "sell-wizard-taxonomy-badge-pending"
                    }`}
                  >
                    {categoryCanList ? "Ready to list" : "Choose a subcategory"}
                  </span>
                </div>

                {categoryBrowsePath.length ? (
                  <button
                    type="button"
                    onClick={() =>
                      setCategoryBrowsePath((current) => current.slice(0, -1))
                    }
                    className="sell-wizard-taxonomy-back"
                  >
                    Back to previous level
                  </button>
                ) : null}

                <div className="sell-wizard-taxonomy-list" role="list">
                {visibleCategoryNodes.map((node) => {
                  const selected = node.slug === draft.categorySlug;
                  const hasChildren = node.nestedChildren.length > 0;

                  return (
                    <button
                      key={node.slug}
                      type="button"
                      onClick={() => handleCategoryChoice(node)}
                      className={`sell-wizard-taxonomy-row ${
                        selected
                          ? "sell-wizard-taxonomy-row-selected"
                          : ""
                      }`}
                      role="listitem"
                    >
                      <span className="sell-wizard-taxonomy-row-copy">
                        <strong>{node.name}</strong>
                        <span>
                          {hasChildren
                            ? `${node.nestedChildren.length} subcategories`
                            : `${node.schema.length} listing fields`}
                        </span>
                      </span>
                      <span className="sell-wizard-taxonomy-row-arrow" aria-hidden="true">
                        {hasChildren ? ">" : "+"}
                      </span>
                    </button>
                  );
                })}
                </div>
              </div>

              {!visibleCategoryNodes.length ? (
                <p className="rounded-md border border-[var(--line)] bg-[var(--surface-strong)] px-4 py-3 text-sm text-[var(--muted)]">
                  No subcategories are available here. Go back and choose another
                  category.
                </p>
              ) : null}

              {!categoryCanList ? (
                <p className="rounded-md border border-[var(--line)] bg-[var(--surface-strong)] px-4 py-3 text-sm text-[var(--muted)]">
                  This is a parent category. Choose a child category for the real
                  listing fields.
                </p>
              ) : null}
            </div>
          ) : null}

          {step.key === "details" ? (
            <div className="grid gap-5">
              <div className="sell-wizard-highlight-card text-sm font-semibold text-[var(--muted)]">
                {getCategoryPath(category, categories)} uses {category.schema.length} dynamic field{category.schema.length === 1 ? "" : "s"}.
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <label className="grid gap-2">
                  <span className="text-sm font-bold"><T>Listing title</T></span>
                  <input
                    value={draft.title}
                    onChange={(event) => updateDraft({ title: event.target.value })}
                    className="surface-input sell-wizard-form-control w-full text-sm"
                  />
                  {publishState.fieldErrors?.title ? (
                    <p className="text-sm text-red-700">{publishState.fieldErrors.title}</p>
                  ) : null}
                </label>

                <label className="grid gap-2">
                  <span className="text-sm font-bold"><T>Description</T></span>
                  <textarea
                    value={draft.description}
                    onChange={(event) => updateDraft({ description: event.target.value })}
                    className="surface-input sell-wizard-form-control sell-wizard-form-textarea w-full text-sm"
                  />
                  {publishState.fieldErrors?.description ? (
                    <p className="text-sm text-red-700">{publishState.fieldErrors.description}</p>
                  ) : null}
                </label>
              </div>

              {category.schema.length ? (
                <div className="grid gap-4 md:grid-cols-2">
                  {category.schema.map((field) => (
                    <label key={field.key} className="grid gap-2">
                      <span className="text-sm font-bold">
                        {field.label}
                        {field.required ? " *" : ""}
                      </span>
                      {renderAttributeFieldInput(field)}
                    </label>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {step.key === "photos" ? (
            <div className="grid gap-5">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h3 className="text-lg font-black"><T>Photos</T></h3>
                  <p className="mt-1 text-sm text-[var(--muted)]">
                    {photoUploadsEnabled
                      ? "Drag photos to reorder them. The first photo is the cover."
                      : "New photo uploads are temporarily paused. You can continue without photos."}
                  </p>
                </div>
                <span className="rounded-md border border-[var(--line)] bg-[var(--surface-strong)] px-3 py-2 text-sm font-bold text-[var(--muted)]">
                  {draft.images.length}/{maxListingImages}
                </span>
              </div>

              {photoUploadsEnabled && <label
                onDragEnter={(event) => {
                  event.preventDefault();
                  setIsPhotoDropActive(true);
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  setIsPhotoDropActive(true);
                }}
                onDragLeave={() => setIsPhotoDropActive(false)}
                onDrop={handlePhotoFileDrop}
                className={`sell-wizard-photo-dropzone ${
                  isPhotoDropActive
                    ? "sell-wizard-photo-dropzone-active"
                    : "sell-wizard-photo-dropzone-idle"
                } ${
                  isPreparingImages || draft.images.length >= maxListingImages
                    ? "pointer-events-none opacity-60"
                    : ""
                }`}
              >
                <span className="sell-wizard-photo-dropzone-title">
                  {isPreparingImages
                    ? "Uploading photos..."
                    : isPhotoDropActive
                      ? "Drop photos to add them"
                      : "Drag photos here"}
                </span>
                <span className="text-sm text-[var(--muted)]">
                  JPG, PNG, or WEBP. Up to 10 photos, 5 MiB each.
                </span>
                <span className="sell-wizard-photo-dropzone-button"><T>Browse files</T></span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  disabled={isPreparingImages || draft.images.length >= maxListingImages}
                  onChange={handleImageSelection}
                  className="hidden"
                />
              </label>}

              <ListingCamera count={draft.images.length} busy={isPreparingImages} add={addImageFiles} />
              <SpinSetup images={draft.images} enabled={draft.spin} onChange={spin=>updateDraft({spin})}/>
              {draft.images.length ? (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {draft.images.map((image, index) => (
                    <div
                      key={image.id}
                      draggable
                      onDragStart={() => setDraggingImageId(image.id)}
                      onDragOver={(event) => event.preventDefault()}
                      onDrop={(event) => handleImageDrop(event, image.id)}
                      onDragEnd={() => setDraggingImageId(null)}
                    className={`sell-wizard-photo-card group ${
                        draggingImageId === image.id
                          ? "sell-wizard-photo-card-dragging"
                          : "sell-wizard-photo-card-idle"
                      }`}
                    >
                      <div className="relative h-36 overflow-hidden rounded-md bg-[var(--surface-strong)]">
                        <PhotoPreview image={image} className="h-full w-full object-cover" />
                        {index === 0 ? (
                          <span className="absolute left-2 top-2 rounded-md bg-[var(--brand)] px-2 py-1 text-xs font-black text-white">
                            Cover
                          </span>
                        ) : null}
                        <span className="absolute bottom-2 right-2 rounded-md bg-white/90 px-2 py-1 text-xs font-black text-[var(--foreground)] opacity-0 transition group-hover:opacity-100">
                          Drag to reorder
                        </span>
                      </div>
                      <p className="mt-3 truncate text-sm font-bold">
                        {image.name}
                      </p>
                      <p className="text-xs text-[var(--muted)]">{image.sizeLabel}</p>
                      <div className="mt-3 grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => makeCover(image.id)}
                          className="rounded-md border border-[var(--line)] px-2 py-2 text-xs font-bold"
                        >
                          Cover
                        </button>
                        <button
                          type="button"
                          onClick={() => removeImage(image.id)}
                          className="rounded-md border border-red-200 px-2 py-2 text-xs font-bold text-red-700"
                        >
                          <T>Remove</T>
                        </button>
                        <button
                          type="button"
                          onClick={() => moveImage(image.id, -1)}
                          disabled={index === 0}
                          className="rounded-md border border-[var(--line)] px-2 py-2 text-xs font-bold disabled:opacity-40"
                        >
                          Up
                        </button>
                        <button
                          type="button"
                          onClick={() => moveImage(image.id, 1)}
                          disabled={index === draft.images.length - 1}
                          className="rounded-md border border-[var(--line)] px-2 py-2 text-xs font-bold disabled:opacity-40"
                        >
                          Down
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : photoUploadsEnabled && (
                <div className="sell-wizard-preview-empty">
                  <strong><T>No photos added yet</T></strong>
                  <p>Add your first images here. The first photo will become the cover.</p>
                </div>
              )}

              {status}

            </div>
          ) : null}

          {step.key === "price" ? (
            <div className="grid gap-4">
              <div className="sell-wizard-highlight-card sell-wizard-price-banner">
                <div>
                  <p className="section-eyebrow"><T>Pricing</T></p>
                  <h3 className="mt-2 text-xl font-black"><T>Set a clear asking price</T></h3>
                </div>
                <p className="text-sm text-[var(--muted)]">
                  Buyers respond faster when the amount and pickup area are obvious at a glance.
                </p>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <label className="grid gap-2">
                  <span className="text-sm font-bold"><T>Price</T></span>
                  <input
                    value={draft.price}
                    onChange={(event) => updateDraft({ price: event.target.value })}
                    type="number"
                    min="0"
                    step="0.01"
                    className="surface-input sell-wizard-form-control w-full text-sm"
                  />
                  {publishState.fieldErrors?.price ? (
                    <p className="text-sm text-red-700">{publishState.fieldErrors.price}</p>
                  ) : null}
                </label>

                <div className="md:col-span-2 md:row-start-2">
                  <PriceGuide price={draft.price} quote={{slug:draft.categorySlug,title:draft.title,location:draft.location,attributes:draft.attributes}}/>
                </div>
                <div className="grid gap-2">
                  <span className="text-sm font-bold"><T>Location</T></span>
                  <LocationPicker
                    location={draft.location}
                    latitude={draft.latitude}
                    longitude={draft.longitude}
                    onChange={(value) =>
                      updateDraft({
                        location: value.location,
                        latitude: value.latitude,
                        longitude: value.longitude,
                      })
                    }
                    rootClassName="grid gap-2"
                    triggerClassName="inline-flex w-fit items-center gap-2 rounded-[1.1rem] border border-[var(--line)] bg-white px-3 py-2 text-sm font-semibold text-[var(--foreground)] transition hover:border-[var(--brand)] hover:text-[var(--brand-strong)]"
                  />
                  {publishState.fieldErrors?.location ? (
                    <p className="text-sm text-red-700">{publishState.fieldErrors.location}</p>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

          {step.key === "review" ? (
            <div className="grid gap-5">
              <div className="sell-wizard-review-hero">
                <p className="section-eyebrow"><T>Review listing</T></p>
                <h3 className="mt-2 text-2xl font-black">
                  {draft.title || "Untitled listing"}
                </h3>
                <p className="mt-2 text-sm text-[var(--muted)]">
                  {getCategoryPath(category, categories)} / {draft.location || "Location missing"} / AED {draft.price || "0"}
                </p>
                <p className="mt-4 text-sm leading-7 text-[var(--muted)]">
                  {draft.description || "Description missing."}
                </p>
              </div>

              {draft.images.length ? (
                <div className="grid gap-3 sm:grid-cols-4">
                  {draft.images.slice(0, 8).map((image, index) => (
                    <div
                      key={image.id}
                      className="relative h-28 overflow-hidden rounded-md bg-[var(--surface-strong)]"
                    >
                      <PhotoPreview image={image} className="h-full w-full object-cover" />
                      {index === 0 ? (
                        <span className="absolute left-2 top-2 rounded-md bg-[var(--brand)] px-2 py-1 text-xs font-black text-white">
                          Cover
                        </span>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}

              {category.schema.length ? (
                <div className="grid gap-3 md:grid-cols-2">
                  {category.schema.map((field) => (
                    <div
                      key={field.key}
                      className="rounded-md border border-[var(--line)] bg-[var(--surface)] px-4 py-3"
                    >
                      <p className="text-xs font-black uppercase tracking-wide text-[var(--muted)]">
                        {field.label}
                      </p>
                      <p className="mt-1 text-sm font-bold">
                        {fieldValueLabel(field, draft.attributes[field.key])}
                      </p>
                    </div>
                  ))}
                </div>
              ) : null}

            </div>
          ) : null}

          <div className="sell-wizard-footer-actions">
            <button
              type="button"
              onClick={() => goToStep(Math.max(0, stepIndex - 1))}
              disabled={stepIndex === 0}
              className="sell-wizard-footer-button sell-wizard-footer-button-secondary disabled:cursor-not-allowed disabled:opacity-40"
            >
              <T>Previous</T>
            </button>

            <div className="sell-wizard-footer-button-group">
              {stepIndex < steps.length - 1 ? (
                <button
                  type="button"
                  onClick={() => goToStep(Math.min(steps.length - 1, stepIndex + 1))}
                  className="sell-wizard-footer-button sell-wizard-footer-button-primary"
                >
                  <T>Next step</T>
                </button>
              ) : null}
            </div>
          </div>
        </section>

        <aside className="sell-wizard-sidebar grid h-fit gap-4 xl:sticky xl:top-24">
          <div className="panel sell-wizard-sidebar-card sell-wizard-sidebar-workspace">
            <p className="section-eyebrow"><T>Step workspace</T></p>
            <div className="sell-wizard-sidebar-progress">
              <div className="sell-wizard-progress-bar" aria-hidden="true">
                <span style={{ width: `${progressPercent}%` }} />
              </div>
              <strong>{progressPercent}% ready to publish</strong>
            </div>
            <div className="sell-wizard-sidebar-step-meta">
              <strong><T>{step.label}</T></strong>
              <span>{stepDescriptions[step.key]}</span>
            </div>
            <div className="sell-wizard-sidebar-steps">
              {steps.map((item, index) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => goToStep(index)}
                  className={`sell-wizard-sidebar-step-item ${
                    index === stepIndex
                      ? "sell-wizard-sidebar-step-item-active"
                      : index < stepIndex
                        ? "sell-wizard-sidebar-step-item-complete"
                        : ""
                  }`}
                >
                  <span>0{index + 1}</span>
                  <strong>{item.label}</strong>
                </button>
              ))}
            </div>
            <div className="sell-wizard-sidebar-meta-grid">
              <div className="sell-wizard-sidebar-meta">
                <span><T>Category</T></span>
                <strong>{getCategoryPath(category, categories)}</strong>
              </div>
              <div className="sell-wizard-sidebar-meta">
                <span><T>Draft sync</T></span>
                <strong>
                  {draftState.savedAt
                    ? `Saved at ${new Date(draftState.savedAt).toLocaleTimeString()}`
                    : effectiveDraft.draftListingId
                      ? "Backend draft connected"
                      : "Backend draft will sync automatically"}
                </strong>
              </div>
            </div>
            <Quality title={draft.title} description={draft.description} price={draft.price} location={draft.location} photos={draft.images.length} details={categoryCanList&&!attributeError(category?.schema??[],draft.attributes)}/>
            {step.key !== "photos" ? status : null}
            <button type="submit" form="listing-draft-form"
              disabled={draftPending || publishPending || isPreparingImages || (!draft.draftListingId && !hasDraftContent(draft))}
              className="rounded-md border border-[var(--line)] px-3 py-2 text-sm font-bold disabled:opacity-50">
              {draftPending ? "Saving..." : <T>Save draft</T>}
            </button>
            {draft.draftListingId && draft.savedFingerprint === draftFingerprint ? (
              <button type="button" disabled={draftPending || publishPending || isPreparingImages}
                className="text-sm font-bold underline" onClick={startNew}>
                Keep saved draft and start a new listing
              </button>
            ) : null}
            {draftState.message && (!draftState.savedAt || draft.savedFingerprint === draftFingerprint) ? (
              <p className="text-sm font-semibold text-[var(--brand-strong)]">
                {draftState.message}
              </p>
            ) : null}
            {step.key === "review" ? (
              <div className="grid gap-4">
                <div className="sell-wizard-sidebar-note">
                  Everything looks ready here. Review the full listing on the left, then publish when you are happy.
                </div>
                {publishState.message ? (
                  <p className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                    {publishState.message}
                  </p>
                ) : null}
                <button
                  type="submit"
                  disabled={publishPending || draftPending || isPreparingImages}
                  className="action-primary w-full px-5 py-3 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {publishPending ? "Publishing..." : <T>Publish listing</T>}
                </button>
              </div>
            ) : null}
          </div>
        </aside>
      </form>
    </>
  );
}
