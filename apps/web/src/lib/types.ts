export type AccountKind = 'CASH' | 'BANK' | 'EWALLET' | 'SECURITIES' | 'GOLD';
export type AssetClass = 'STOCK' | 'GOLD' | 'FOREIGN_CURRENCY' | 'SAVINGS';

export interface Account { id: number; name: string; kind: AccountKind; group: 'MONEY' | 'INVESTMENT'; openingBalance: number; balance: number }
export interface Category { id: number; name: string; kind: 'INCOME' | 'EXPENSE'; system: string | null; archived: boolean }
export interface Transaction { id: number; accountId: number; categoryId: number; type: 'INCOME' | 'EXPENSE'; amount: number; date: string; note: string | null }
export interface Page<T> { items: T[]; total: number; page: number; pageSize: number; totalPages: number }
export interface Transfer { id: number; fromAccountId: number; toAccountId: number; amount: number; date: string; note: string | null }
export interface HoldingChange {
  id: number; accountId: number; cashAccountId: number; asset: string; assetClass: AssetClass; type: 'BUY' | 'SELL'; date: string;
  quantity: number; price: number; fee: number; tax: number; annualRate: number | null; interest: number | null; cashAmount: number; note: string | null;
}
export interface Position {
  asset: string; assetClass: AssetClass; quantity: number; cost: number; avgCost: number; realizedPnl: number; income: number; estimatedInterest: number;
  price: number | null; priceStatus: 'fresh' | 'stale' | 'none' | 'notApplicable'; priceSource: string | null; priceLabel: string | null; priceAsOf: string | null;
  priceManual: boolean; marketValue: number | null; unrealizedPnl: number | null; weight: number | null;
}
export interface Portfolio { totalCost: number; totalMarketValue: number; totalUnrealizedPnl: number; unpricedAssets: string[]; positions: Position[] }
export interface PortfolioPoint { date: string; totalCost: number; totalMarketValue: number | null; totalUnrealizedPnl: number; unpricedAssets: string[] }
export interface Overview {
  asOf: string;
  netWorth: { cash: number; portfolioValue: number; total: number; unpricedAssets: string[] };
  allocation: { assetClass: AssetClass; value: number; weightPercent: number | null }[];
  history: { from: string; to: string; points: { date: string; totalMarketValue: number | null }[]; changePercent: number | null };
}
export interface MonthRow { month: string; income: number; investmentIncome: number; expense: number; net: number; savingsRate: number | null }
export interface Spending { total: number; categories: { categoryId: number; name: string; amount: number; share: number }[] }
export interface Insufficient { status: 'insufficient_data'; message: string }
export type EmergencyFund = Insufficient | { status: 'ok'; months: number; targetMonths: number; cashBalance: number; savingsValue: number; note: string; definition: string };
export type InvestableCash = Insufficient | { status: 'ok'; investableCash: number; note: string; definition: string };
export interface BudgetLine { categoryId: number; name: string; limit: number; spent: number; remaining: number; percentUsed: number | null; over: boolean }
export interface Budgets { month: string; copiedFrom: string | null; budgets: BudgetLine[] }

// ---- Agent chat (ticket 19/20) ----
export interface AgentModels { models: string[]; default: string | null }
export type Citation =
  | { type: 'ledger'; label: string; asOf: string; tool: string }
  | { type: 'price'; asset: string; source: string; label: string; asOf: string | null; stale: boolean; manual: boolean }
  | { type: 'news'; title: string; url: string; publishedDate: string | null; label: string };
export interface FigureRow { tool: string; path: string; value: number | string; definition: string | null }
export interface ChatMessage {
  id: number; role: 'user' | 'assistant'; content: string;
  status: 'complete' | 'error' | 'unverified' | 'refused'; model: string | null; advice: boolean;
  citations: Citation[] | null; numbers: FigureRow[] | null; error: string | null;
}
export interface Conversation { id: number; title: string | null; updatedAt: string }
export interface MemorySuggestion { id: number; conversationId: number | null; text: string; status: string; messageId: number | null; usedExternal: boolean; question: string | null }
export type AgentEvent =
  | { type: 'start'; conversationId: number; messageId: number; model: string }
  | { type: 'thinking'; text: string }
  | { type: 'tool_call'; id: string; name: string; args: unknown }
  | { type: 'tool_result'; id: string; name: string; ok: boolean; result?: unknown }  | { type: 'regenerating'; attempt: number }
  | { type: 'text'; text: string }
  | { type: 'memory_suggestion'; id: number; text: string; messageId: number; usedExternal: boolean }
  | { type: 'fallback'; reason: 'unverified' | 'refused'; message: string; numbers: FigureRow[] }
  | { type: 'done'; messageId: number; model: string; advice: boolean; citations: Citation[] }
  | { type: 'error'; message: string; retryable: boolean; messageId: number; userMessageId: number };

// ---- Import (ticket 21) ----
export interface ColumnMapping { date: number; description?: number; amount?: number; debit?: number; credit?: number; dateFormat?: 'DMY' | 'MDY' | 'YMD'; headerRow?: number }
export interface ImportRow { id: number; date: string; type: 'INCOME' | 'EXPENSE'; amount: number; note: string | null; categoryId: number | null; skip: boolean; duplicate: boolean }
export interface ImportView {
  id: number; accountId: number; kind: string; filename: string; status: 'needs_mapping' | 'review' | 'confirmed';
  preview: string[][] | null; proposedMapping: ColumnMapping | null; rows: ImportRow[]; created?: number;
  readFromImage: boolean; droppedRows: number; summary: { count: number; income: number; expense: number };
}

// ---- Digest (ticket 22) ----
export interface DigestListItem { id: number; kind: 'week' | 'month'; periodStart: string; periodEnd: string; label: string; generatedAt: string; narrativeStatus: string }
export interface DigestPosition { asset: string; assetClass: AssetClass; marketValue: number | null; priceStatus: string; priceLabel: string | null; priceManual?: boolean; note: string | null }
export interface DigestNumbers {
  cashflow: { income: number; investmentIncome: number; expense: number; net: number; topCategories: { categoryId: number; name: string; amount: number; share: number }[] };
  portfolio: {
    status: 'ok' | 'partial' | 'no_price' | 'no_holdings'; totalMarketValue: number | null; totalCost: number; note: string | null;
    staleAssets?: string[]; manualAssets?: string[];
    positions: DigestPosition[]; change: { value: number; percent: number | null } | null; comparisonNote: string | null;
  };
  budget?: Budgets;
  emergencyFund?: EmergencyFund;
  investableCash?: InvestableCash;
}
export interface Digest extends DigestListItem {
  narrative: string | null; model: string | null;
  news: { asset: string; title: string; url: string; publishedDate: string | null; ageDays: number | null }[];
  numbers: DigestNumbers;
}
export interface DigestEnsure { week: Digest | null; month: Digest | null; generated: string[]; skipped: Record<string, string> }
