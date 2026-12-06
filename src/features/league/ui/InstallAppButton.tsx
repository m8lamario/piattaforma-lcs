"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/shared/ui/Button";
import { it } from "@/shared/i18n/it";
import styles from "./league.module.css";

const DISMISS_KEY = "lcs-install-dismissed";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

const listeners = new Set<(event: BeforeInstallPromptEvent) => void>();
let captured: BeforeInstallPromptEvent | null = null;

function isStandalone() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    window.matchMedia("(display-mode: fullscreen)").matches ||
    ("standalone" in navigator &&
      Boolean((navigator as Navigator & { standalone?: boolean }).standalone))
  );
}

function isIos() {
  const ua = window.navigator.userAgent;
  const classic = /iPad|iPhone|iPod/.test(ua);
  const ipadOs = navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
  return classic || ipadOs;
}

function shouldOfferInstall() {
  return !isStandalone() && window.sessionStorage.getItem(DISMISS_KEY) !== "1";
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    if (!shouldOfferInstall()) return;
    event.preventDefault();
    captured = event as BeforeInstallPromptEvent;
    for (const listener of listeners) listener(captured);
  });
}

export function InstallAppButton() {
  const [promptEvent, setPromptEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [mode, setMode] = useState<"unknown" | "hidden" | "waiting" | "install" | "ios">("unknown");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }

    const listener = (event: BeforeInstallPromptEvent) => {
      setPromptEvent(event);
      setMode("install");
    };
    listeners.add(listener);

    const frame = window.requestAnimationFrame(() => {
      if (!shouldOfferInstall()) {
        setMode("hidden");
        return;
      }
      if (captured) {
        listener(captured);
        return;
      }
      setMode(isIos() ? "ios" : "waiting");
    });

    return () => {
      listeners.delete(listener);
      window.cancelAnimationFrame(frame);
    };
  }, []);

  if (mode !== "install" && mode !== "ios") return null;

  function dismiss() {
    window.sessionStorage.setItem(DISMISS_KEY, "1");
    dialogRef.current?.close();
    setMode("hidden");
    setPromptEvent(null);
  }

  async function install() {
    if (!promptEvent) {
      dialogRef.current?.showModal();
      return;
    }
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    captured = null;
    setPromptEvent(null);
    setMode(choice.outcome === "accepted" ? "hidden" : "waiting");
  }

  return (
    <>
      <div className={styles.installActions}>
        <Button type="button" variant="secondary" icon="save" onClick={() => void install()}>
          {it.leagueInstallButton}
        </Button>
        <Button type="button" variant="quiet" onClick={dismiss}>
          {it.leagueInstallDismiss}
        </Button>
      </div>
      <dialog ref={dialogRef} className={styles.installDialog} aria-labelledby={titleId}>
        <h2 id={titleId} className={styles.installTitle}>
          {it.leagueInstallIosTitle}
        </h2>
        <ol className={styles.installSteps}>
          <li>{it.leagueInstallIosShare}</li>
          <li>{it.leagueInstallIosAdd}</li>
        </ol>
        <div className={styles.actions}>
          <Button type="button" variant="secondary" onClick={() => dialogRef.current?.close()}>
            {it.leagueInstallClose}
          </Button>
        </div>
      </dialog>
    </>
  );
}
