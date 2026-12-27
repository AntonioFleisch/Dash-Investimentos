"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

export function PortfolioSync({ portfolio }: { portfolio: string }): null {
  const router = useRouter();

  useEffect(() => {
    const channel = new BroadcastChannel("carteira");
    channel.onmessage = (event) => {
      if (event.data !== portfolio) router.refresh();
    };
    channel.postMessage(portfolio);
    return () => channel.close();
  }, [portfolio, router]);

  return null;
}
