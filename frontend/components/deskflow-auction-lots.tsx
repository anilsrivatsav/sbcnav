'use client';

import { useEffect, useState } from 'react';
import { deskflowError, deskflowResponse } from '../lib/deskflow-errors';

export type AuctionLot = {
  catalogue: string;
  lot: string;
  start: string;
  category: string;
  description: string;
  time_known?: boolean;
  current?: boolean;
  events?: ({ at: string } & (
    { kind: 'schedule'; data: { start: string; time_known?: boolean } } |
    { kind: 'review'; data: { proposal?: { status?: string; formula?: string } } }
  ))[];
  ireps_status?: string;
  status: 'ready' | 'pending' | 'reviewed' | 'saved';
  reasons: string[];
  review: {
    rate_unit?: string;
    proposal?: { value?: string | number; justification?: string };
    workbook?: { value?: string | number; notes?: string };
  };
};

type AuctionResult = { lots: AuctionLot[]; checked_at?: string };
type Result = { data?: AuctionResult; error?: string };

export function useAuctionLots(token: string, history = false) {
  const [result, setResult] = useState<Result>({});
  const query = history ? '?history=true' : '';

  useEffect(() => {
    const controller = new AbortController();
    let busy = false;
    async function load() {
      if (document.hidden || busy) return;
      busy = true;
      try {
        const response = await fetch(`/api/deskflow/auction-lots${query}`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(18000)]),
        });
        const data = await deskflowResponse<AuctionResult>(response, 'Auction list is unavailable.');
        if (!controller.signal.aborted) setResult({ data });
      } catch (error) {
        if (!controller.signal.aborted) {
          setResult(previous => ({ ...previous, error: deskflowError(error, 'Auction list is unavailable.') }));
        }
      } finally {
        busy = false;
      }
    }

    void load();
    const timer = window.setInterval(load, history ? 120000 : 20000);
    document.addEventListener('visibilitychange', load);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', load);
    };
  }, [token, query, history]);

  return result;
}
