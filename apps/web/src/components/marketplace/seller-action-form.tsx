"use client";

import { useState, useTransition, type ReactNode } from "react";
import { unstable_rethrow } from "next/navigation";
import type { FormActionState } from "@/lib/marketplace";

export function SellerActionForm({ action, children, className }: {
  action: (formData: FormData) => Promise<FormActionState>;
  children: ReactNode;
  className?: string;
}) {
  const [state, setState] = useState<FormActionState>({ message: null });
  const [pending, startTransition] = useTransition();

  return <form className={className} aria-busy={pending} onSubmit={(event) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    // Submit explicitly: an unsuccessful server response must not reset entered values/files.
    startTransition(async () => {
      setState({ message: null });
      try {
        setState(await action(formData));
      } catch (error) {
        unstable_rethrow(error);
        setState({ message: "Your request could not be confirmed. Keep this page open and try again when the connection is available." });
      }
    });
  }}>
    <fieldset disabled={pending} className="contents">{children}</fieldset>
    {pending ? <p role="status" className="text-sm text-[var(--muted)]">Saving your request…</p> : null}
    {state.message ? <p role="alert" className="rounded-md border border-[var(--line)] bg-[var(--surface-strong)] p-3 text-sm text-[var(--brand-strong)]">{state.message}</p> : null}
  </form>;
}
