"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { it } from "@/shared/i18n/it";
import fields from "@/shared/ui/form.module.css";
import styles from "./TeamBatchReturnBanner.module.css";

type Props = {
  outcome?: string;
  batchStatus?: string | null;
};

export function TeamBatchReturnBanner({ outcome, batchStatus }: Props) {
  const router = useRouter();
  const pending = outcome === "ok" && batchStatus === "OPEN";
  const [waited, setWaited] = useState(false);

  useEffect(() => {
    if (!pending) return;
    let ticks = 0;
    const timer = window.setInterval(() => {
      ticks += 1;
      if (document.visibilityState === "visible") router.refresh();
      if (ticks >= 15) {
        window.clearInterval(timer);
        setWaited(true);
      }
    }, 2000);
    return () => window.clearInterval(timer);
  }, [pending, router]);

  if (batchStatus === "SUCCEEDED" || (outcome === "ok" && batchStatus === "SUCCEEDED")) {
    return (
      <p className={`${fields.banner} ${styles.banner} ${fields.bannerOk}`} role="status">
        {it.teamBatchReturnOk}
      </p>
    );
  }
  if (pending) {
    return (
      <p className={`${fields.banner} ${styles.banner} ${fields.bannerInfo}`} role="status">
        {waited ? it.teamBatchReturnWait : it.teamBatchReturnPending}
      </p>
    );
  }
  if (outcome === "annulla" || batchStatus === "CANCELLED") {
    return (
      <p className={`${fields.banner} ${styles.banner} ${fields.bannerInfo}`} role="status">
        {it.teamBatchReturnCancel}
      </p>
    );
  }
  if (batchStatus === "FAILED") {
    return (
      <p className={`${fields.banner} ${styles.banner} ${fields.bannerDanger}`} role="status">
        {it.teamBatchReturnFailed}
      </p>
    );
  }
  if (batchStatus === "EXPIRED") {
    return (
      <p className={`${fields.banner} ${styles.banner} ${fields.bannerInfo}`} role="status">
        {it.teamBatchReturnExpired}
      </p>
    );
  }
  return null;
}
