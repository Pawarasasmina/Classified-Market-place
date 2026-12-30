export type Estimate = {
  low: number;
  high: number;
  median: number;
  count: number;
  currency: string;
  local: boolean;
};
export type Quote = {
  slug: string;
  title: string;
  location: string;
  attributes: Record<string, unknown>;
};
export type Rules = {
  threshold: number;
  urgent: number;
  keywords: string[];
  weights: Record<string, number>;
};
type EventRow = {
  id: string;
  action: string;
  note: string;
  actorId: string;
  createdAt: string;
  listing?: { title: string };
  evidence: { score?: number; rejection?: string };
};
export type Queue = {
  rules: Rules;
  total: number;
  history: EventRow[];
  cleared: number;
  confirmed: number;
  rows: {
    spin?: boolean;
    evidenceId: string;
    dismissed: boolean;
    id: string;
    status: string;
    createdAt: string;
    openReports: {
      id: string;
      reason: string;
      details?: string;
      photo?: string;
    }[];
    matches: {
      id: string;
      title: string;
      description: string;
      currency: string;
      price: string;
      status: string;
      sameSeller: boolean;
      createdAt: string;
      titlePercent: number;
      descriptionPercent: number;
      photo?: string;
      original?: string;
      cover?: string;
      kind?: string;
    }[];
    title: string;
    description: string;
    location: string;
    images: string[];
    version: string;
    score: number;
    price: string;
    currency: string;
    market: Estimate | null;
    reports: number;
    level: string;
    appeal: string | null;
    history: EventRow[];
    flags: {
      key: string;
      points: number;
      reason: string;
      match?: string;
      photo?: string;
      original?: string;
    }[];
  }[];
};
