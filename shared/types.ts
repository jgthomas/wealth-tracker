export type SheetCell = string | number | boolean | null;
export type SheetRows = SheetCell[][];

export interface Rates {
  platform: number;
  fund: number;
  bundled: number;
  share: number;
  allIn: boolean;
}

export interface Holding {
  owner: string;
  theme: string;
  order: number;
  wrapper: string;
  accountId: string;
  provider: string;
  type: string;
  portfolio: string;
  symbol: string;
  displayName: string;
  showPortfolio: boolean;
  platformColour: string;
  fundColour: string;
  date: string;
  status: string;
  manual: boolean;
  missing?: boolean;
  units: number | null;
  price: number | null;
  value: number | null;
  fees: Rates | null;
}

export interface CashAccount {
  accountId: string;
  name: string;
  owner: string;
  date: string;
  value: number;
  platformColour: string;
}

export interface House {
  local?: { checked: string; sales: { date: string; type: string; price: number }[] };
  scenarios?: { scenario: number; sale: number; equity: number; selected: boolean }[];
  equity: number;
  owners: string[];
  date: string | null;
}

export interface Token {
  owner: string;
  symbol: string;
  id: string;
  units: number;
  price: number;
  stamp: string;
  status: string;
  target: string;
  rate: number | null;
  error?: false;
}

export type CryptoRow =
  | Token
  | (Pick<Token, "owner" | "id" | "symbol"> & {
      error: true;
      units?: undefined;
      stamp?: undefined;
      target?: undefined;
      status?: undefined;
      rate?: undefined;
    });

export interface Check {
  id: string;
  result: string;
  attempt: string;
  success: string;
  changed: string;
  date: string;
  fullAttempt?: string;
  etf?: boolean;
  reason?: string;
  movement?: number;
}

export interface Snapshot {
  income?: string[];
  rows: Holding[];
  cash: CashAccount[];
  monthlyExpenses: number | null;
  cutBackExpenses: number | null;
  billsOnlyExpenses: number | null;
  crypto: CryptoRow[] | null;
  house: House | null;
  refresh: { full: string; etfs: string; since: string };
  quality: {
    investments: Map<string, Check>;
    crypto: Map<string, Check>;
    pending: { name: string; message: string }[];
  } | null;
}
