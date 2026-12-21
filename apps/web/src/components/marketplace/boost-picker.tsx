"use client";

import { type FormEvent, useId, useRef, useState } from "react";
import { boostListingAction } from "@/app/(main)/actions";
import {
  humanizeBoostPlacement,
  type ApiBoostPackage,
} from "@/lib/marketplace";

import { BoostIcon, PlacementIcon, duration, money } from "./boost-ui";
import s from "./boost.module.css";

type PurchaseResult = Awaited<ReturnType<typeof boostListingAction>>;

export function BoostPicker({
  listingId,
  title,
  packages,
  balance,
  currency,
}: {
  listingId: string;
  title: string;
  packages: ApiBoostPackage[];
  balance: number;
  currency: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const [selected, setSelected] = useState(packages[0].id);
  const [method, setMethod] = useState("WALLET");
  const requestId = useRef<string | null>(null);
  const submitting = useRef(false);
  const [result, setResult] = useState<PurchaseResult | null>(null);
  const [pending, setPending] = useState(false);
  const [slow, setSlow] = useState(false);
  const [expired, setExpired] = useState(false);
  const uncertain = result?.kind === "unknown";
  const plan = packages.find((item) => item.id === selected) ?? packages[0];
  const cost = Number(plan.price);
  const wallet = method === "WALLET";
  const mismatch = currency !== plan.currency;
  const limited = ["TOP_LISTING", "CATEGORY_PRIORITY", "CATEGORY_TOP"].includes(
    plan.placement,
  );
  async function purchase(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || result?.kind === "paid") return;
    const data = new FormData(event.currentTarget);
    // Disabled controls are omitted on a retry. Keep the original selection.
    data.set("listingId", listingId);
    data.set("packageId", plan.id);
    data.set("expectedPrice", String(cost));
    data.set("expectedCurrency", plan.currency);
    data.set("paymentMethod", method);
    requestId.current ??= crypto.randomUUID();
    data.set("requestId", requestId.current);
    submitting.current = true;
    setPending(true);
    setExpired(false);
    setSlow(false);
    setResult(null);
    const timer = window.setTimeout(() => setSlow(true), 6000);
    const limit = window.setTimeout(() => {
      setExpired(true);
      setResult({ kind: "unknown" });
      setPending(false);
    }, 35000);
    try {
      const response = await boostListingAction(data);
      setResult(response);
      if (response.kind === "error") requestId.current = null;
      if (response.kind === "checkout" && dialog.current?.open) {
        window.location.assign(response.receipt);
      }
    } catch {
      setResult({ kind: "unknown" });
    } finally {
      window.clearTimeout(timer);
      window.clearTimeout(limit);
      setExpired(false);
      submitting.current = false;
      setPending(false);
      setSlow(false);
    }
  }
  const price = money(cost, plan.currency);
  const complete = result?.kind === "paid" || result?.kind === "checkout";
  return (
    <>
      <button
        type="button"
        className="action-primary px-3 py-2 text-sm font-bold"
        onClick={() => dialog.current?.showModal()}
      >
        {result?.kind === "paid"
          ? "View promotion"
          : pending || uncertain
            ? "Check payment"
            : "Promote ad"}
      </button>
      <dialog ref={dialog} aria-labelledby={heading} className={s.picker}>
        <header className={s.head}>
          <div className={s.identity}>
            <span className={s.bolt}>
              <BoostIcon name="bolt" size={24} />
            </span>
            <div>
              <h2 id={heading}>
                {complete ? "Promotion details" : "Promote your ad"}
              </h2>
              <small>{title}</small>
            </div>
          </div>
          <button
            type="button"
            onClick={() => dialog.current?.close()}
            aria-label="Close"
            className={s.square}
          >
            <BoostIcon name="close" />
          </button>
        </header>
        {complete ? (
          <div className={s.empty} role="status">
            <span className={s.bolt}>
              <BoostIcon name="check" size={26} />
            </span>
            <h3>
              {result.kind === "checkout"
                ? "Checkout ready"
                : result.status === "ACTIVE"
                  ? "Your promotion is active"
                  : result.status === "SCHEDULED"
                    ? "Your promotion is queued"
                    : "Payment received"}
            </h3>
            <p>
              {plan.name} &middot; {price}
            </p>
            <a className={s.primary} href={result.receipt}>
              {result.kind === "paid" ? "View receipt" : "Continue to checkout"}
            </a>
            <a className={s.secondary} href="/my-listings">
              Refresh my listings
            </a>
          </div>
        ) : (
          <form className={s.purchase} onSubmit={purchase}>
            <div className={s.body}>
              <fieldset className={s.plans} disabled={pending || uncertain}>
                <legend>Choose a package</legend>
                {packages.map((p) => (
                  <label key={p.id} className={s.plan}>
                    <PlacementIcon placement={p.placement} />
                    <span>
                      <strong>{p.name}</strong>
                      <small>
                        {humanizeBoostPlacement(p.placement)} &middot;{" "}
                        {duration(p.durationDays)}
                      </small>
                    </span>
                    <b>{money(p.price, p.currency)}</b>
                    <input
                      type="radio"
                      name="packageId"
                      value={p.id}
                      checked={plan.id === p.id}
                      onChange={() => {
                        setSelected(p.id);
                        setResult(null);
                      }}
                    />
                  </label>
                ))}
              </fieldset>
              <div className={s.summary}>
                <div aria-live="polite" className={s.summaryCopy}>
                  <span className={s.kicker}>Selected package</span>
                  <h3>{plan.name}</h3>
                  <p>
                    {plan.description || humanizeBoostPlacement(plan.placement)}
                  </p>
                  <div className={s.line}>
                    <span>Duration</span>
                    <strong>{duration(plan.durationDays)}</strong>
                  </div>
                  {limited && (
                    <p className={s.notice}>
                      <BoostIcon name="TIME_BASED_BOOST" size={16} />
                      If slots are full, your ad joins the queue. Your time
                      starts at activation.
                    </p>
                  )}
                </div>
                <fieldset disabled={pending || uncertain} className={s.payment}>
                  <legend>Payment method</legend>
                  <div className={s.segment}>
                    {(["WALLET", "GATEWAY"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        aria-pressed={method === m}
                        onClick={() => {
                          setMethod(m);
                          setResult(null);
                        }}
                      >
                        <BoostIcon name={m === "WALLET" ? "wallet" : "card"} />
                        {m === "WALLET" ? "Wallet" : "Gateway"}
                      </button>
                    ))}
                  </div>
                  {wallet ? (
                    <>
                      <div className={s.line}>
                        <span>Wallet balance</span>
                        <strong>{money(balance, currency)}</strong>
                      </div>
                      {mismatch || cost > balance ? (
                        <p className={s.issue} role="status">
                          {mismatch
                            ? "Choose the gateway for this currency."
                            : "Insufficient balance. Top up or select gateway checkout."}
                        </p>
                      ) : (
                        <div className={s.line}>
                          <span>After purchase</span>
                          <strong>{money(balance - cost, currency)}</strong>
                        </div>
                      )}
                    </>
                  ) : (
                    <small>Review the payment on the next screen.</small>
                  )}
                </fieldset>
              </div>
            </div>
            <div className={s.bottom}>
              {result?.kind === "error" ? (
                <p role="alert" className="text-sm text-red-600">
                  {result.message}
                </p>
              ) : null}
              {pending && slow ? (
                <p role="status" className="text-sm">
                  Waiting for confirmation. Please do not pay again.
                </p>
              ) : null}
              {uncertain ? (
                <div role="alert" className="grid gap-2 text-sm">
                  <p>
                    Payment status is unconfirmed. Check your purchase history
                    before trying again.
                  </p>
                  <a
                    className="font-bold underline"
                    href="/transactions"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Check purchase history
                  </a>
                  <a className="font-bold underline" href="/my-listings">
                    Reload my listings
                  </a>
                </div>
              ) : null}
              <div className={s.total}>
                <div>
                  <small>Total</small>
                  <strong>{price}</strong>
                </div>
                {(!uncertain || (wallet && !expired)) && (
                  <button
                    type="submit"
                    disabled={
                      pending || (wallet && (mismatch || balance < cost))
                    }
                    className={s.primary}
                  >
                    {pending
                      ? "Processing..."
                      : uncertain
                        ? "Retry same wallet payment"
                        : wallet
                          ? "Pay " + price + " from wallet"
                          : "Continue to checkout · " + price}
                  </button>
                )}
              </div>
            </div>
          </form>
        )}
      </dialog>
    </>
  );
}
