"use client";

import { usePreviewMarket } from "./preview-market";
import { useLiveMarket } from "./live-market";
import { useEffect, useState } from "react";

export type { MarketEvent } from "./market-types";

const localMode = process.env.NEXT_PUBLIC_KANIS_MODE === "local";
const canSwitchMode = process.env.NEXT_PUBLIC_KANIS_MODE === "testnet";

export function useMarket() {
  const [showTestnet, setShowTestnet] = useState(false);
  useEffect(() => {
    if (canSwitchMode) setShowTestnet(new URLSearchParams(window.location.search).get("zincir") === "1");
  }, []);
  const chainMode = localMode || (canSwitchMode && showTestnet);
  const preview = usePreviewMarket(!chainMode);
  const live = useLiveMarket(chainMode);
  const current = chainMode ? live : preview;
  function switchMode() {
    if (!canSwitchMode || current.pending) return;
    const url = new URL(window.location.href);
    if (showTestnet) url.searchParams.delete("zincir");
    else url.searchParams.set("zincir", "1");
    history.replaceState(null, "", url);
    setShowTestnet(!showTestnet);
  }
  return { ...current, canSwitchMode, switchMode };
}
