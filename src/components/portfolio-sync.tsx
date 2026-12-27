"use client";

import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";

export function PortfolioSync({ portfolio }: { portfolio: string }): null {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    const channel = new BroadcastChannel("carteira");
    channel.onmessage = (event) => {
      if (event.data !== portfolio) startTransition(() => router.refresh());
    };
    if (!pending) channel.postMessage(portfolio);
    return () => channel.close();
  }, [portfolio, pending, router]);

  return null;
}
