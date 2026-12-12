"use client";

import { useState, useSyncExternalStore } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import {
  APP_STORE_URL,
  AppleLogo,
  PLAY_URL,
  PlayLogo,
} from "@/components/landing/store-badges";

type MobileOs = "ios" | "android" | null;

const DISMISSED_KEY = "app-banner-dismissed";
const noop = () => () => {};

function detectOs(): MobileOs {
  const ua = navigator.userAgent;
  if (/android/i.test(ua)) return "android";
  if (/iphone|ipad|ipod/i.test(ua)) return "ios";
  if (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1) return "ios";
  return null;
}

function readDismissed() {
  try {
    return localStorage.getItem(DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

export function AppDownloadBanner() {
  const os = useSyncExternalStore(noop, detectOs, () => null);
  const stored = useSyncExternalStore(noop, readDismissed, () => true);
  const [dismissed, setDismissed] = useState(false);

  if (!os || stored || dismissed) return null;

  const ios = os === "ios";

  const dismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISSED_KEY, "1");
    } catch {}
  };

  return (
    <div className="flex w-full max-w-sm items-center gap-3 rounded-xl border bg-card p-3 shadow-sm">
      <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-black text-white">
        {ios ? <AppleLogo /> : <PlayLogo />}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">Get the Magic Agent app</p>
        <p className="text-xs text-muted-foreground">
          {ios ? "Download on the App Store" : "Get it on Google Play"}
        </p>
      </div>
      <a
        href={ios ? APP_STORE_URL : PLAY_URL}
        target="_blank"
        rel="noreferrer"
        className="shrink-0 rounded-full bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground"
      >
        {ios ? "Download" : "Install"}
      </a>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={dismiss}
        className="shrink-0 text-muted-foreground hover:text-foreground"
      >
        <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} className="size-4" />
      </button>
    </div>
  );
}
