"use client";

import { RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";

export function RefreshButton() {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  return (
    <button
      className="refresh-button"
      disabled={isPending}
      onClick={() => {
        startTransition(() => {
          router.refresh();
        });
      }}
      type="button"
    >
      <RefreshCw aria-hidden="true" className={isPending ? "is-spinning" : ""} size={15} />
      {isPending ? "Refreshing" : "Refresh"}
    </button>
  );
}
