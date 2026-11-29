import {
  Content,
  FunctionDeclaration,
  GoogleGenAI,
  Part,
  ThinkingLevel,
  Type,
} from '@google/genai';
import { formatMoney, primaryCurrency, store } from '../store.js';
import { AccountTypeEnum, RepeatFreq, TransactionTypeEnum } from '../types.js';

import {
  ALLOWED_MODELS,
  AllowedAiModel,
  ConcreteAiModel,
  getProviderForModel,
  PortableHistoryMessage,
  runExternalProviderTurn,
} from './providers.js';

export type { AllowedAiModel, ConcreteAiModel } from './providers.js';

export interface UiAction {
  type: 'navigate' | 'fill_form' | 'refresh';
  path?: string;
  form?: 'transaction' | 'account' | 'budget' | 'category' | 'piggy_bank' | 'bill';
  fields?: Record<string, string | number | boolean>;
  submit?: boolean;
}

export interface ExecutedActionLog {
  tool: string;
  summary: string;
  ok: boolean;
}

export type AllowedThinkingLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH';
export type InteractionMode = 'direct' | 'review';
export type AssistantRole = 'bookkeeper' | 'coach' | 'planner' | 'quick';

export interface AgentSettings {
  model: AllowedAiModel;
  thinkingLevel: AllowedThinkingLevel;
  interactionMode: InteractionMode;
  assistantRole: AssistantRole;
}

export interface AgentTurnResult {
  reply: string;
  actions: ExecutedActionLog[];
  uiActions: UiAction[];
  mutated: boolean;
  modelUsed: ConcreteAiModel;
}

const DEFAULT_MODEL: AllowedAiModel = 'auto';
const ALLOWED_ROLES: readonly AssistantRole[] = ['bookkeeper', 'coach', 'planner', 'quick'];
const MAX_TOOL_ROUNDS = 8;
const MAX_HISTORY_ENTRIES = 32;

const sessionHistories = new Map<string, Content[]>();
const sessionTextHistories = new Map<string, PortableHistoryMessage[]>();

export const ASSISTANT_ROLE_PROMPTS: Record<AssistantRole, { label: string; instruction: string }> = {
  bookkeeper: {
    label: 'Bookkeeper',
    instruction:
      'Role: Meticulous Personal Bookkeeper. Focus on accurate double-entry logging, matching merchants/accounts/categories cleanly, reconciling transactions, and confirming every dollar amount, account, and date.',
  },
  coach: {
    label: 'Budget Coach',
    instruction:
      'Role: Encouraging Budget & Savings Coach. Highlight budget headroom, spot spending trends, celebrate piggy bank milestones, and suggest practical, concrete adjustments alongside any requested actions.',
  },
  planner: {
    label: 'Cashflow Planner',
    instruction:
      'Role: Bill & Cashflow Planner. Focus on upcoming bills/subscriptions, unpaid obligations, left-to-spend runway, transfers between accounts, and net worth impact.',
  },
  quick: {
    label: 'Quick Entry',
    instruction:
      'Role: Lightning-Fast Quick Entry Assistant. Keep confirmations ultra-brief (1–2 crisp lines) while still restating exact amounts, merchants, and accounts recorded.',
  },
};

export function sanitizeAgentSettings(input?: Partial<AgentSettings>): AgentSettings {
  const model: AllowedAiModel =
    input?.model && ALLOWED_MODELS.includes(input.model) ? input.model : DEFAULT_MODEL;
  const thinkingLevel: AllowedThinkingLevel =
    input?.thinkingLevel === 'MEDIUM' ||
    input?.thinkingLevel === 'HIGH' ||
    input?.thinkingLevel === 'XHIGH'
      ? input.thinkingLevel
      : 'LOW';
  const interactionMode: InteractionMode = input?.interactionMode === 'review' ? 'review' : 'direct';
  const assistantRole: AssistantRole =
    input?.assistantRole && ALLOWED_ROLES.includes(input.assistantRole)
      ? input.assistantRole
      : 'bookkeeper';
  return { model, thinkingLevel, interactionMode, assistantRole };
}

function resolveModelForTurn(settings: AgentSettings, message: string): ConcreteAiModel {
  if (settings.model !== 'auto') return settings.model;
  // Route deeper planning, coaching, or high-reasoning tasks to Gemini 4 Hydrogen; keep fast lookups/quick-entry on Flash Lite
  const lower = message.toLowerCase();
  const needsDeeperReasoning =
    settings.thinkingLevel === 'HIGH' ||
    settings.thinkingLevel === 'XHIGH' ||
    settings.assistantRole === 'coach' ||
    settings.assistantRole === 'planner' ||
    /\b(analy[sz]e|forecast|plan|compare|why|recommend|advice|budget strategy|optimize|audit)\b/.test(lower);
  return needsDeeperReasoning ? 'gemini-4-hydrogen' : 'gemini-3.1-flash-lite';
}

function toThinkingEnum(model: ConcreteAiModel, level: AllowedThinkingLevel): ThinkingLevel {
  if (level === 'XHIGH') {
    // XHIGH is supported on gemini-4-hydrogen; fall back to HIGH on gemini-3.1-flash-lite
    return model === 'gemini-4-hydrogen' ? ThinkingLevel.XHIGH : ThinkingLevel.HIGH;
  }
  if (level === 'HIGH') return ThinkingLevel.HIGH;
  if (level === 'MEDIUM') return ThinkingLevel.MEDIUM;
  return model === 'gemini-3.1-flash-lite' ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW;
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    const err = new Error(
      'GEMINI_API_KEY is not configured. Please verify your API key in Settings > Secrets.'
    );
    (err as Error & { statusCode?: number }).statusCode = 500;
    throw err;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function findAccountByIdOrName(id?: unknown, name?: unknown) {
  if (id !== undefined && id !== null && id !== '') {
    const byId = store.getAccount(Number(id));
    if (byId) return byId;
  }
  if (typeof name === 'string' && name.trim()) {
    const target = name.trim().toLowerCase();
    const accounts = store.listAccounts();
    const exact = accounts.find((a) => a.name.toLowerCase() === target);
    if (exact) return exact;
    const partial = accounts.find((a) => a.name.toLowerCase().includes(target));
    if (partial) return partial;
  }
  return undefined;
}

function findBudgetByIdOrName(id?: unknown, name?: unknown) {
  if (id !== undefined && id !== null && id !== '') {
    const byId = store.budgets.get(Number(id));
    if (byId) return byId;
  }
  if (typeof name === 'string' && name.trim()) {
    const target = name.trim().toLowerCase();
    const all = store.listBudgets();
    return (
      all.find((b) => b.name.toLowerCase() === target) ||
      all.find((b) => b.name.toLowerCase().includes(target))
    );
  }
  return undefined;
}

function findCategoryByIdOrName(id?: unknown, name?: unknown) {
  if (id !== undefined && id !== null && id !== '') {
    const byId = store.categories.get(Number(id));
    if (byId) return byId;
  }
  if (typeof name === 'string' && name.trim()) {
    const target = name.trim().toLowerCase();
    const all = store.listCategories();
    return (
      all.find((c) => c.name.toLowerCase() === target) ||
      all.find((c) => c.name.toLowerCase().includes(target))
    );
  }
  return undefined;
}

function findBillByIdOrName(id?: unknown, name?: unknown) {
  if (id !== undefined && id !== null && id !== '') {
    const byId = store.bills.get(Number(id));
    if (byId) return byId;
  }
  if (typeof name === 'string' && name.trim()) {
    const target = name.trim().toLowerCase();
    const all = store.listBills();
    return (
      all.find((b) => b.name.toLowerCase() === target) ||
      all.find((b) => b.name.toLowerCase().includes(target))
    );
  }
  return undefined;
}

function findPiggyBankByIdOrName(id?: unknown, name?: unknown) {
  if (id !== undefined && id !== null && id !== '') {
    const byId = store.piggyBanks.get(Number(id));
    if (byId) return byId;
  }
  if (typeof name === 'string' && name.trim()) {
    const target = name.trim().toLowerCase();
    const all = store.listPiggyBanks();
    return (
      all.find((p) => p.name.toLowerCase() === target) ||
      all.find((p) => p.name.toLowerCase().includes(target))
    );
  }
  return undefined;
}

function normalizeAccountType(raw?: unknown): AccountTypeEnum {
  if (typeof raw !== 'string') return AccountTypeEnum.ASSET;
  const val = raw.trim().toLowerCase();
  const values = Object.values(AccountTypeEnum);
  const exact = values.find((v) => v.toLowerCase() === val);
  if (exact) return exact;
  if (val.includes('asset') || val.includes('checking') || val.includes('saving')) return AccountTypeEnum.ASSET;
  if (val.includes('expense') || val.includes('merchant') || val.includes('store')) return AccountTypeEnum.EXPENSE;
  if (val.includes('revenue') || val.includes('income') || val.includes('employer')) return AccountTypeEnum.REVENUE;
  if (val.includes('cash') || val.includes('wallet')) return AccountTypeEnum.CASH;
  if (val.includes('credit')) return AccountTypeEnum.CREDITCARD;
  if (val.includes('mortgage')) return AccountTypeEnum.MORTGAGE;
  if (val.includes('loan')) return AccountTypeEnum.LOAN;
  if (val.includes('debt')) return AccountTypeEnum.DEBT;
  return AccountTypeEnum.ASSET;
}

function normalizeTransactionType(raw?: unknown): TransactionTypeEnum {
  if (typeof raw !== 'string') return TransactionTypeEnum.WITHDRAWAL;
  const val = raw.trim().toLowerCase();
  if (val.includes('deposit') || val.includes('income') || val.includes('earning') || val.includes('salary')) {
    return TransactionTypeEnum.DEPOSIT;
  }
  if (val.includes('transfer') || val.includes('move')) {
    return TransactionTypeEnum.TRANSFER;
  }
  return TransactionTypeEnum.WITHDRAWAL;
}

export const toolDeclarations: FunctionDeclaration[] = [
  {
    name: 'get_financial_overview',
    description:
      'Read the current state of Firefly III: active date range, summary KPIs (in+out, bills, left to spend, net worth), all accounts with balances, budgets with spent/limits, categories, piggy banks, and subscriptions/bills.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        includeRecentTransactions: {
          type: Type.BOOLEAN,
          description: 'Whether to include the 15 most recent transactions in the active range.',
        },
      },
    },
  },
  {
    name: 'list_transactions',
    description: 'Search and filter transactions by type, account, budget, category, date range, or text query.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        type: { type: Type.STRING, description: 'Withdrawal, Deposit, or Transfer' },
        query: { type: Type.STRING, description: 'Text search against description, accounts, or tags' },
        accountName: { type: Type.STRING, description: 'Filter by account name' },
        budgetName: { type: Type.STRING, description: 'Filter by budget name' },
        categoryName: { type: Type.STRING, description: 'Filter by category name' },
        allDates: { type: Type.BOOLEAN, description: 'Set true to search across all dates, not just active period' },
      },
    },
  },
  {
    name: 'create_account',
    description:
      'Create a new account (Asset account, Expense account, Revenue account, Cash account, Credit card, Loan, Debt, or Mortgage).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING, description: 'Account name' },
        type: {
          type: Type.STRING,
          description:
            'One of: Asset account, Expense account, Revenue account, Cash account, Credit card, Loan, Debt, Mortgage',
        },
        openingBalance: { type: Type.NUMBER, description: 'Initial opening balance (negative for liabilities)' },
        iban: { type: Type.STRING, description: 'Optional IBAN' },
        accountNumber: { type: Type.STRING, description: 'Optional account number' },
        includeNetWorth: { type: Type.BOOLEAN, description: 'Include in net worth calculation' },
        notes: { type: Type.STRING, description: 'Optional notes' },
      },
      required: ['name'],
    },
  },
  {
    name: 'update_account',
    description: 'Update an existing account by ID or name.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        accountId: { type: Type.NUMBER, description: 'ID of account to update' },
        currentName: { type: Type.STRING, description: 'Current account name if ID is unknown' },
        name: { type: Type.STRING, description: 'New account name' },
        openingBalance: { type: Type.NUMBER, description: 'Updated opening balance' },
        iban: { type: Type.STRING, description: 'Updated IBAN' },
        accountNumber: { type: Type.STRING, description: 'Updated account number' },
        active: { type: Type.BOOLEAN, description: 'Active status' },
        notes: { type: Type.STRING, description: 'Updated notes' },
      },
    },
  },
  {
    name: 'delete_account',
    description: 'Delete an account by ID or name.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        accountId: { type: Type.NUMBER },
        name: { type: Type.STRING },
      },
    },
  },
  {
    name: 'create_transaction',
    description:
      'Record a new Withdrawal (expense), Deposit (income), or Transfer in the ledger. Automatically creates missing Expense or Revenue counterparty accounts if named.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        type: { type: Type.STRING, description: 'Withdrawal, Deposit, or Transfer' },
        description: { type: Type.STRING, description: 'Clear description of the transaction' },
        amount: { type: Type.NUMBER, description: 'Positive numeric amount' },
        date: { type: Type.STRING, description: 'YYYY-MM-DD date (defaults to today)' },
        sourceAccountName: {
          type: Type.STRING,
          description: 'Name of source account (for Withdrawal/Transfer: asset/card account; for Deposit: revenue/payer account)',
        },
        destinationAccountName: {
          type: Type.STRING,
          description: 'Name of destination account (for Withdrawal: merchant/expense account; for Deposit/Transfer: asset/liability account)',
        },
        budgetName: { type: Type.STRING, description: 'Optional budget name to assign' },
        categoryName: { type: Type.STRING, description: 'Optional category name to assign' },
        billName: { type: Type.STRING, description: 'Optional bill/subscription name to link' },
        tags: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Optional list of tags' },
        notes: { type: Type.STRING, description: 'Optional notes' },
        reconciled: { type: Type.BOOLEAN, description: 'Whether transaction is reconciled' },
      },
      required: ['description', 'amount'],
    },
  },
  {
    name: 'update_transaction',
    description: 'Update an existing transaction by ID.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        transactionId: { type: Type.NUMBER, description: 'Transaction ID' },
        description: { type: Type.STRING },
        amount: { type: Type.NUMBER },
        date: { type: Type.STRING },
        budgetName: { type: Type.STRING },
        categoryName: { type: Type.STRING },
        reconciled: { type: Type.BOOLEAN },
        tags: { type: Type.ARRAY, items: { type: Type.STRING } },
        notes: { type: Type.STRING },
      },
      required: ['transactionId'],
    },
  },
  {
    name: 'delete_transaction',
    description: 'Delete a transaction by ID.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        transactionId: { type: Type.NUMBER },
      },
      required: ['transactionId'],
    },
  },
  {
    name: 'create_budget',
    description: 'Create a new spending budget with a period limit.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING },
        limitAmount: { type: Type.NUMBER, description: 'Spending limit for the period' },
        notes: { type: Type.STRING },
      },
      required: ['name', 'limitAmount'],
    },
  },
  {
    name: 'update_budget',
    description: 'Update a budget name, period limit, active state, or notes.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        budgetId: { type: Type.NUMBER },
        currentName: { type: Type.STRING },
        name: { type: Type.STRING },
        limitAmount: { type: Type.NUMBER },
        active: { type: Type.BOOLEAN },
        notes: { type: Type.STRING },
      },
    },
  },
  {
    name: 'delete_budget',
    description: 'Delete a budget by ID or name.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        budgetId: { type: Type.NUMBER },
        name: { type: Type.STRING },
      },
    },
  },
  {
    name: 'create_category',
    description: 'Create a new transaction category with an optional hex color.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING },
        color: { type: Type.STRING, description: 'Hex color like #3c8dbc or #00a65a' },
        notes: { type: Type.STRING },
      },
      required: ['name'],
    },
  },
  {
    name: 'delete_category',
    description: 'Delete a category by ID or name.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        categoryId: { type: Type.NUMBER },
        name: { type: Type.STRING },
      },
    },
  },
  {
    name: 'create_piggy_bank',
    description: 'Create a new savings piggy bank linked to an asset account.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING },
        accountName: { type: Type.STRING, description: 'Linked asset account name (defaults to High-Yield Savings or first asset account)' },
        targetAmount: { type: Type.NUMBER },
        currentAmount: { type: Type.NUMBER, description: 'Initial saved amount' },
        targetDate: { type: Type.STRING, description: 'Optional YYYY-MM-DD target date' },
        notes: { type: Type.STRING },
      },
      required: ['name', 'targetAmount'],
    },
  },
  {
    name: 'adjust_piggy_bank',
    description: 'Add or remove money from an existing piggy bank.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        piggyBankId: { type: Type.NUMBER },
        name: { type: Type.STRING },
        amount: { type: Type.NUMBER, description: 'Positive amount to add or remove' },
        direction: { type: Type.STRING, description: 'add or remove' },
      },
      required: ['amount', 'direction'],
    },
  },
  {
    name: 'delete_piggy_bank',
    description: 'Delete a piggy bank by ID or name.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        piggyBankId: { type: Type.NUMBER },
        name: { type: Type.STRING },
      },
    },
  },
  {
    name: 'create_bill',
    description: 'Create a recurring subscription or bill for tracking and auto-matching.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING },
        match: { type: Type.STRING, description: 'Comma-separated keywords used to auto-match transactions' },
        amountMin: { type: Type.NUMBER },
        amountMax: { type: Type.NUMBER },
        repeatFreq: { type: Type.STRING, description: 'weekly, monthly, quarterly, half-year, or yearly' },
        date: { type: Type.STRING, description: 'Next expected date YYYY-MM-DD' },
        notes: { type: Type.STRING },
      },
      required: ['name', 'amountMin'],
    },
  },
  {
    name: 'delete_bill',
    description: 'Delete a bill/subscription by ID or name.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        billId: { type: Type.NUMBER },
        name: { type: Type.STRING },
      },
    },
  },
  {
    name: 'set_date_range',
    description: 'Change the active date range displayed across Firefly III.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        start: { type: Type.STRING, description: 'YYYY-MM-DD start date' },
        end: { type: Type.STRING, description: 'YYYY-MM-DD end date' },
        label: { type: Type.STRING, description: 'Optional display label like October 2026 or Year 2026' },
      },
      required: ['start', 'end'],
    },
  },
  {
    name: 'navigate_to_page',
    description:
      'Navigate the user interface to a specific Firefly III page (e.g., /, /accounts, /accounts/asset, /accounts/liabilities, /transactions, /transactions/withdrawals, /transactions/deposits, /transactions/transfers, /budgets, /categories, /piggy-banks, /bills).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: { type: Type.STRING, description: 'Target relative URL path starting with /' },
      },
      required: ['path'],
    },
  },
  {
    name: 'fill_form',
    description:
      'Open a creation modal form in the Firefly III UI (navigating to the right page automatically if needed) and populate its input fields visually so the user can review or submit it. Use this whenever the user asks you to "fill out a form", "draft", "pre-fill", or "help me fill this page".',
    parameters: {
      type: Type.OBJECT,
      properties: {
        form: {
          type: Type.STRING,
          description: 'One of: transaction, account, budget, category, piggy_bank, bill',
        },
        fields: {
          type: Type.OBJECT,
          description: 'Field values keyed by input name',
          properties: {
            name: { type: Type.STRING },
            type: { type: Type.STRING },
            date: { type: Type.STRING },
            description: { type: Type.STRING },
            amount: { type: Type.NUMBER },
            openingBalance: { type: Type.NUMBER },
            iban: { type: Type.STRING },
            accountNumber: { type: Type.STRING },
            includeNetWorth: { type: Type.BOOLEAN },
            sourceAccountId: { type: Type.NUMBER },
            destinationAccountId: { type: Type.NUMBER },
            budgetId: { type: Type.NUMBER },
            categoryId: { type: Type.NUMBER },
            billId: { type: Type.NUMBER },
            tags: { type: Type.STRING },
            limitAmount: { type: Type.NUMBER },
            color: { type: Type.STRING },
            accountId: { type: Type.NUMBER },
            targetAmount: { type: Type.NUMBER },
            currentAmount: { type: Type.NUMBER },
            targetDate: { type: Type.STRING },
            match: { type: Type.STRING },
            amountMin: { type: Type.NUMBER },
            amountMax: { type: Type.NUMBER },
            repeatFreq: { type: Type.STRING },
            notes: { type: Type.STRING },
          },
        },
        submit: {
          type: Type.BOOLEAN,
          description: 'If true, auto-submits the form after filling; if false (default), leaves the filled modal open for user review.',
        },
      },
      required: ['form', 'fields'],
    },
  },
];

export function executeTool(
  name: string,
  args: Record<string, unknown>,
  uiActions: UiAction[],
  actionLogs: ExecutedActionLog[]
): { result: Record<string, unknown>; mutated: boolean } {
  const { start, end } = store.currentRange;

  try {
    switch (name) {
      case 'get_financial_overview': {
        const accounts = store.listAccounts().map((a) => ({
          id: a.id,
          name: a.name,
          type: a.type,
          balance: store.getAccountBalance(a.id, end),
          active: a.active,
        }));
        const budgets = store.listBudgets().map((b) => {
          const spent = store.getBudgetSpent(b.id, start, end);
          return {
            id: b.id,
            name: b.name,
            limitAmount: b.limitAmount,
            spent,
            left: Number((b.limitAmount - spent).toFixed(2)),
          };
        });
        const categories = store.listCategories().map((c) => ({
          id: c.id,
          name: c.name,
          color: c.color,
          ...store.getCategoryTotals(c.id, start, end),
        }));
        const piggyBanks = store.listPiggyBanks().map((pb) => ({
          id: pb.id,
          name: pb.name,
          accountId: pb.accountId,
          accountName: store.getAccount(pb.accountId)?.name ?? 'Unknown',
          currentAmount: pb.currentAmount,
          targetAmount: pb.targetAmount,
          targetDate: pb.targetDate,
        }));
        const bills = store.listBills().map((bill) => ({
          id: bill.id,
          name: bill.name,
          match: bill.match,
          amountMin: bill.amountMin,
          amountMax: bill.amountMax,
          repeatFreq: bill.repeatFreq,
          status: store.getBillPeriodStatus(bill, start, end),
        }));
        const summary = store.getBasicSummary(start, end);
        const overview: Record<string, unknown> = {
          today: new Date().toISOString().slice(0, 10),
          currency: primaryCurrency,
          dateRange: store.currentRange,
          summary,
          accounts,
          budgets,
          categories,
          piggyBanks,
          bills,
        };
        if (args.includeRecentTransactions) {
          overview.recentTransactions = store
            .listTransactions({ start, end })
            .slice(0, 15)
            .map((tx) => ({
              id: tx.id,
              date: tx.date,
              type: tx.type,
              description: tx.description,
              amount: tx.amount,
              source: store.getAccount(tx.sourceAccountId)?.name ?? 'Unknown',
              destination: store.getAccount(tx.destinationAccountId)?.name ?? 'Unknown',
              budget: tx.budgetId ? store.budgets.get(tx.budgetId)?.name : null,
              category: tx.categoryId ? store.categories.get(tx.categoryId)?.name : null,
              reconciled: tx.reconciled,
            }));
        }
        return { result: overview, mutated: false };
      }

      case 'list_transactions': {
        const account = args.accountName ? findAccountByIdOrName(undefined, args.accountName) : undefined;
        const budget = args.budgetName ? findBudgetByIdOrName(undefined, args.budgetName) : undefined;
        const category = args.categoryName ? findCategoryByIdOrName(undefined, args.categoryName) : undefined;
        const txs = store
          .listTransactions({
            start: args.allDates ? undefined : start,
            end: args.allDates ? undefined : end,
            type: args.type ? normalizeTransactionType(args.type) : undefined,
            accountId: account?.id,
            budgetId: budget?.id,
            categoryId: category?.id,
            query: typeof args.query === 'string' ? args.query : undefined,
          })
          .slice(0, 30)
          .map((tx) => ({
            id: tx.id,
            date: tx.date,
            type: tx.type,
            description: tx.description,
            amount: tx.amount,
            source: store.getAccount(tx.sourceAccountId)?.name ?? 'Unknown',
            destination: store.getAccount(tx.destinationAccountId)?.name ?? 'Unknown',
            budget: tx.budgetId ? store.budgets.get(tx.budgetId)?.name : null,
            category: tx.categoryId ? store.categories.get(tx.categoryId)?.name : null,
            tags: tx.tags,
            reconciled: tx.reconciled,
          }));
        return { result: { count: txs.length, transactions: txs }, mutated: false };
      }

      case 'create_account': {
        const accName = String(args.name || '').trim();
        if (!accName) return { result: { error: 'Account name is required' }, mutated: false };
        const accType = normalizeAccountType(args.type);
        const created = store.createAccount({
          name: accName,
          type: accType,
          iban: typeof args.iban === 'string' ? args.iban.trim() : '',
          accountNumber: typeof args.accountNumber === 'string' ? args.accountNumber.trim() : '',
          openingBalance: Number(args.openingBalance) || 0,
          virtualBalance: 0,
          includeNetWorth:
            args.includeNetWorth !== undefined
              ? Boolean(args.includeNetWorth)
              : accType !== AccountTypeEnum.EXPENSE && accType !== AccountTypeEnum.REVENUE,
          active: true,
          order: store.accounts.size + 1,
          notes: typeof args.notes === 'string' ? args.notes.trim() : '',
        });
        actionLogs.push({
          tool: name,
          summary: `Created ${created.type}: ${created.name} (${formatMoney(created.openingBalance)})`,
          ok: true,
        });
        return { result: { created }, mutated: true };
      }

      case 'update_account': {
        const acc = findAccountByIdOrName(args.accountId, args.currentName);
        if (!acc) return { result: { error: 'Account not found' }, mutated: false };
        const patch: Record<string, unknown> = {};
        if (typeof args.name === 'string' && args.name.trim()) patch.name = args.name.trim();
        if (args.openingBalance !== undefined) patch.openingBalance = Number(args.openingBalance);
        if (typeof args.iban === 'string') patch.iban = args.iban.trim();
        if (typeof args.accountNumber === 'string') patch.accountNumber = args.accountNumber.trim();
        if (typeof args.active === 'boolean') patch.active = args.active;
        if (typeof args.notes === 'string') patch.notes = args.notes.trim();
        const updated = store.updateAccount(acc.id, patch);
        actionLogs.push({ tool: name, summary: `Updated account: ${updated?.name}`, ok: true });
        return { result: { updated }, mutated: true };
      }

      case 'delete_account': {
        const acc = findAccountByIdOrName(args.accountId, args.name);
        if (!acc) return { result: { error: 'Account not found' }, mutated: false };
        store.deleteAccount(acc.id);
        actionLogs.push({ tool: name, summary: `Deleted account: ${acc.name}`, ok: true });
        return { result: { deleted: acc.name }, mutated: true };
      }

      case 'create_transaction': {
        const desc = String(args.description || '').trim();
        const amount = Math.abs(Number(args.amount));
        if (!desc || !Number.isFinite(amount) || amount <= 0) {
          return { result: { error: 'Valid description and positive amount are required' }, mutated: false };
        }
        const txType = normalizeTransactionType(args.type);
        const assetAccounts = store.listAccounts({ group: 'asset' });
        const defaultAsset = assetAccounts[0];

        let src = findAccountByIdOrName(undefined, args.sourceAccountName);
        let dst = findAccountByIdOrName(undefined, args.destinationAccountName);

        if (txType === TransactionTypeEnum.WITHDRAWAL) {
          if (!src) src = defaultAsset;
          if (!dst) {
            const expName =
              typeof args.destinationAccountName === 'string' && args.destinationAccountName.trim()
                ? args.destinationAccountName.trim()
                : desc;
            dst = store.createAccount({
              name: expName,
              type: AccountTypeEnum.EXPENSE,
              iban: '',
              accountNumber: '',
              openingBalance: 0,
              virtualBalance: 0,
              includeNetWorth: false,
              active: true,
              order: store.accounts.size + 1,
              notes: 'Auto-created by Firefly AI',
            });
            actionLogs.push({ tool: 'create_account', summary: `Created Expense account: ${dst.name}`, ok: true });
          }
        } else if (txType === TransactionTypeEnum.DEPOSIT) {
          if (!dst) dst = defaultAsset;
          if (!src) {
            const revName =
              typeof args.sourceAccountName === 'string' && args.sourceAccountName.trim()
                ? args.sourceAccountName.trim()
                : desc;
            src = store.createAccount({
              name: revName,
              type: AccountTypeEnum.REVENUE,
              iban: '',
              accountNumber: '',
              openingBalance: 0,
              virtualBalance: 0,
              includeNetWorth: false,
              active: true,
              order: store.accounts.size + 1,
              notes: 'Auto-created by Firefly AI',
            });
            actionLogs.push({ tool: 'create_account', summary: `Created Revenue account: ${src.name}`, ok: true });
          }
        } else {
          // Transfer
          if (!src) src = assetAccounts[0];
          if (!dst) dst = assetAccounts.find((a) => a.id !== src?.id) || assetAccounts[1];
        }

        if (!src || !dst || src.id === dst.id) {
          return {
            result: { error: 'Could not resolve two distinct source and destination accounts' },
            mutated: false,
          };
        }

        const budget = args.budgetName ? findBudgetByIdOrName(undefined, args.budgetName) : undefined;
        const category = args.categoryName ? findCategoryByIdOrName(undefined, args.categoryName) : undefined;
        const bill = args.billName ? findBillByIdOrName(undefined, args.billName) : undefined;

        const dateStr =
          typeof args.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date)
            ? args.date
            : new Date().toISOString().slice(0, 10);

        const created = store.createTransaction({
          type: txType,
          date: dateStr,
          description: desc,
          amount,
          sourceAccountId: src.id,
          destinationAccountId: dst.id,
          budgetId: budget?.id ?? null,
          categoryId: category?.id ?? null,
          billId: bill?.id ?? null,
          tags: Array.isArray(args.tags) ? args.tags.map(String) : [],
          notes: typeof args.notes === 'string' ? args.notes.trim() : '',
          reconciled: Boolean(args.reconciled),
        });

        actionLogs.push({
          tool: name,
          summary: `${created.type}: ${created.description} (${formatMoney(created.amount)})`,
          ok: true,
        });
        return {
          result: {
            created: {
              ...created,
              sourceAccountName: src.name,
              destinationAccountName: dst.name,
              budgetName: budget?.name ?? null,
              categoryName: category?.name ?? null,
            },
          },
          mutated: true,
        };
      }

      case 'update_transaction': {
        const id = Number(args.transactionId);
        const existing = store.getTransaction(id);
        if (!existing) return { result: { error: 'Transaction not found' }, mutated: false };
        const patch: Record<string, unknown> = {};
        if (typeof args.description === 'string' && args.description.trim()) patch.description = args.description.trim();
        if (args.amount !== undefined) patch.amount = Math.abs(Number(args.amount));
        if (typeof args.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date)) patch.date = args.date;
        if (typeof args.reconciled === 'boolean') patch.reconciled = args.reconciled;
        if (Array.isArray(args.tags)) patch.tags = args.tags.map(String);
        if (typeof args.notes === 'string') patch.notes = args.notes.trim();
        if (typeof args.budgetName === 'string') {
          const b = findBudgetByIdOrName(undefined, args.budgetName);
          if (b) patch.budgetId = b.id;
        }
        if (typeof args.categoryName === 'string') {
          const c = findCategoryByIdOrName(undefined, args.categoryName);
          if (c) patch.categoryId = c.id;
        }
        const updated = store.updateTransaction(id, patch);
        actionLogs.push({ tool: name, summary: `Updated transaction #${id}: ${updated?.description}`, ok: true });
        return { result: { updated }, mutated: true };
      }

      case 'delete_transaction': {
        const id = Number(args.transactionId);
        const tx = store.getTransaction(id);
        if (!tx) return { result: { error: 'Transaction not found' }, mutated: false };
        store.deleteTransaction(id);
        actionLogs.push({ tool: name, summary: `Deleted transaction: ${tx.description}`, ok: true });
        return { result: { deleted: tx.description }, mutated: true };
      }

      case 'create_budget': {
        const bName = String(args.name || '').trim();
        if (!bName) return { result: { error: 'Budget name is required' }, mutated: false };
        const created = store.createBudget({
          name: bName,
          limitAmount: Math.max(0, Number(args.limitAmount) || 0),
          active: true,
          order: store.budgets.size + 1,
          notes: typeof args.notes === 'string' ? args.notes.trim() : '',
        });
        actionLogs.push({
          tool: name,
          summary: `Created budget: ${created.name} (${formatMoney(created.limitAmount)})`,
          ok: true,
        });
        return { result: { created }, mutated: true };
      }

      case 'update_budget': {
        const b = findBudgetByIdOrName(args.budgetId, args.currentName);
        if (!b) return { result: { error: 'Budget not found' }, mutated: false };
        const patch: Record<string, unknown> = {};
        if (typeof args.name === 'string' && args.name.trim()) patch.name = args.name.trim();
        if (args.limitAmount !== undefined) patch.limitAmount = Math.max(0, Number(args.limitAmount) || 0);
        if (typeof args.active === 'boolean') patch.active = args.active;
        if (typeof args.notes === 'string') patch.notes = args.notes.trim();
        const updated = store.updateBudget(b.id, patch);
        actionLogs.push({
          tool: name,
          summary: `Updated budget: ${updated?.name} (${formatMoney(updated?.limitAmount ?? 0)})`,
          ok: true,
        });
        return { result: { updated }, mutated: true };
      }

      case 'delete_budget': {
        const b = findBudgetByIdOrName(args.budgetId, args.name);
        if (!b) return { result: { error: 'Budget not found' }, mutated: false };
        store.deleteBudget(b.id);
        actionLogs.push({ tool: name, summary: `Deleted budget: ${b.name}`, ok: true });
        return { result: { deleted: b.name }, mutated: true };
      }

      case 'create_category': {
        const cName = String(args.name || '').trim();
        if (!cName) return { result: { error: 'Category name is required' }, mutated: false };
        const color =
          typeof args.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(args.color) ? args.color : '#3c8dbc';
        const created = store.createCategory({
          name: cName,
          color,
          notes: typeof args.notes === 'string' ? args.notes.trim() : '',
        });
        actionLogs.push({ tool: name, summary: `Created category: ${created.name}`, ok: true });
        return { result: { created }, mutated: true };
      }

      case 'delete_category': {
        const c = findCategoryByIdOrName(args.categoryId, args.name);
        if (!c) return { result: { error: 'Category not found' }, mutated: false };
        store.deleteCategory(c.id);
        actionLogs.push({ tool: name, summary: `Deleted category: ${c.name}`, ok: true });
        return { result: { deleted: c.name }, mutated: true };
      }

      case 'create_piggy_bank': {
        const pbName = String(args.name || '').trim();
        if (!pbName) return { result: { error: 'Piggy bank name is required' }, mutated: false };
        const assetAccounts = store.listAccounts({ group: 'asset' });
        const acc =
          findAccountByIdOrName(undefined, args.accountName) ||
          assetAccounts.find((a) => a.name.toLowerCase().includes('saving')) ||
          assetAccounts[0];
        const created = store.createPiggyBank({
          name: pbName,
          accountId: acc?.id ?? 1,
          targetAmount: Math.max(1, Number(args.targetAmount) || 100),
          currentAmount: Math.max(0, Number(args.currentAmount) || 0),
          startDate: new Date().toISOString().slice(0, 10),
          targetDate: typeof args.targetDate === 'string' ? args.targetDate : '',
          active: true,
          notes: typeof args.notes === 'string' ? args.notes.trim() : '',
        });
        actionLogs.push({
          tool: name,
          summary: `Created piggy bank: ${created.name} (goal ${formatMoney(created.targetAmount)})`,
          ok: true,
        });
        return { result: { created }, mutated: true };
      }

      case 'adjust_piggy_bank': {
        const pb = findPiggyBankByIdOrName(args.piggyBankId, args.name);
        if (!pb) return { result: { error: 'Piggy bank not found' }, mutated: false };
        const amt = Math.abs(Number(args.amount) || 0);
        const dir = String(args.direction || 'add').toLowerCase() === 'remove' ? -1 : 1;
        const updated = store.adjustPiggyBankAmount(pb.id, amt * dir);
        actionLogs.push({
          tool: name,
          summary: `${dir > 0 ? 'Added' : 'Removed'} ${formatMoney(amt)} ${dir > 0 ? 'to' : 'from'} ${pb.name}`,
          ok: true,
        });
        return { result: { updated }, mutated: true };
      }

      case 'delete_piggy_bank': {
        const pb = findPiggyBankByIdOrName(args.piggyBankId, args.name);
        if (!pb) return { result: { error: 'Piggy bank not found' }, mutated: false };
        store.deletePiggyBank(pb.id);
        actionLogs.push({ tool: name, summary: `Deleted piggy bank: ${pb.name}`, ok: true });
        return { result: { deleted: pb.name }, mutated: true };
      }

      case 'create_bill': {
        const billName = String(args.name || '').trim();
        if (!billName) return { result: { error: 'Bill name is required' }, mutated: false };
        const min = Math.max(0, Number(args.amountMin) || 0);
        const max = Math.max(min, Number(args.amountMax) || min);
        const validFreqs: RepeatFreq[] = ['weekly', 'monthly', 'quarterly', 'half-year', 'yearly'];
        const freq = validFreqs.includes(args.repeatFreq as RepeatFreq)
          ? (args.repeatFreq as RepeatFreq)
          : 'monthly';
        const created = store.createBill({
          name: billName,
          match: typeof args.match === 'string' && args.match.trim() ? args.match.trim() : billName.toLowerCase(),
          amountMin: min,
          amountMax: max,
          date:
            typeof args.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date)
              ? args.date
              : new Date().toISOString().slice(0, 10),
          repeatFreq: freq,
          active: true,
          notes: typeof args.notes === 'string' ? args.notes.trim() : '',
        });
        actionLogs.push({
          tool: name,
          summary: `Created bill: ${created.name} (${formatMoney(created.amountMin)}–${formatMoney(created.amountMax)} / ${created.repeatFreq})`,
          ok: true,
        });
        return { result: { created }, mutated: true };
      }

      case 'delete_bill': {
        const bill = findBillByIdOrName(args.billId, args.name);
        if (!bill) return { result: { error: 'Bill not found' }, mutated: false };
        store.deleteBill(bill.id);
        actionLogs.push({ tool: name, summary: `Deleted bill: ${bill.name}`, ok: true });
        return { result: { deleted: bill.name }, mutated: true };
      }

      case 'set_date_range': {
        const s = String(args.start || '');
        const e = String(args.end || '');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !/^\d{4}-\d{2}-\d{2}$/.test(e)) {
          return { result: { error: 'start and end must be YYYY-MM-DD' }, mutated: false };
        }
        const startDate = new Date(`${s}T00:00:00Z`);
        const label =
          typeof args.label === 'string' && args.label.trim()
            ? args.label.trim()
            : s.slice(0, 7) === e.slice(0, 7)
              ? startDate.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
              : `${s} to ${e}`;
        store.currentRange = { start: s, end: e, label };
        actionLogs.push({ tool: name, summary: `Switched period to ${label}`, ok: true });
        return { result: { dateRange: store.currentRange }, mutated: true };
      }

      case 'navigate_to_page': {
        const rawPath = String(args.path || '/').trim();
        const safePath = rawPath.startsWith('/') && !rawPath.startsWith('//') ? rawPath : '/';
        uiActions.push({ type: 'navigate', path: safePath });
        actionLogs.push({ tool: name, summary: `Navigated to ${safePath}`, ok: true });
        return { result: { navigatedTo: safePath }, mutated: false };
      }

      case 'fill_form': {
        const form = String(args.form || '') as UiAction['form'];
        const formToPath: Record<string, string> = {
          transaction: '/transactions',
          account: '/accounts',
          budget: '/budgets',
          category: '/categories',
          piggy_bank: '/piggy-banks',
          bill: '/bills',
        };
        if (!form || !formToPath[form]) {
          return { result: { error: 'Unknown form type' }, mutated: false };
        }
        const fields = (args.fields && typeof args.fields === 'object' ? args.fields : {}) as Record<
          string,
          string | number | boolean
        >;
        uiActions.push({
          type: 'fill_form',
          path: formToPath[form],
          form,
          fields,
          submit: Boolean(args.submit),
        });
        actionLogs.push({
          tool: name,
          summary: `Filled ${form.replace('_', ' ')} form${args.submit ? ' and submitted' : ' for review'}`,
          ok: true,
        });
        return { result: { openedForm: form, targetPath: formToPath[form], fields }, mutated: false };
      }

      default:
        return { result: { error: `Unknown tool: ${name}` }, mutated: false };
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Tool execution error';
    actionLogs.push({ tool: name, summary: `${name} failed: ${message}`, ok: false });
    return { result: { error: message }, mutated: false };
  }
}

export function buildCompactLedgerContext(): string {
  const { start, end } = store.currentRange;
  const c = primaryCurrency.code;
  const summary = store.getBasicSummary(start, end);
  const accounts = store.listAccounts().map((a) => ({
    id: a.id,
    name: a.name,
    type: a.type,
    bal: store.getAccountBalance(a.id, end),
  }));
  const budgets = store.listBudgets().map((b) => ({
    id: b.id,
    name: b.name,
    limit: b.limitAmount,
    spent: store.getBudgetSpent(b.id, start, end),
  }));
  const categories = store.listCategories().map((cat) => ({ id: cat.id, name: cat.name }));
  const piggyBanks = store.listPiggyBanks().map((pb) => ({
    id: pb.id,
    name: pb.name,
    saved: pb.currentAmount,
    target: pb.targetAmount,
  }));
  const bills = store.listBills().map((bill) => {
    const st = store.getBillPeriodStatus(bill, start, end);
    return {
      id: bill.id,
      name: bill.name,
      range: `${bill.amountMin}-${bill.amountMax}`,
      paid: st.paid,
    };
  });

  return JSON.stringify({
    kpis: {
      inOut: summary[`balance-in-${c}`]?.value_parsed,
      spent: summary[`spent-in-${c}`]?.value_parsed,
      earned: summary[`earned-in-${c}`]?.value_parsed,
      leftToSpend: summary[`left-to-spend-in-${c}`]?.value_parsed,
      netWorth: summary[`net-worth-in-${c}`]?.value_parsed,
      billsPaid: summary[`bills-paid-in-${c}`]?.value_parsed,
      billsUnpaid: summary[`bills-unpaid-in-${c}`]?.value_parsed,
    },
    accounts,
    budgets,
    categories,
    piggyBanks,
    bills,
  });
}

async function generateWithRetry(
  ai: GoogleGenAI,
  contents: Content[],
  systemInstruction: string,
  preferredModel: ConcreteAiModel,
  thinkingLevel: AllowedThinkingLevel
): Promise<{ response: Awaited<ReturnType<GoogleGenAI['models']['generateContent']>>; modelUsed: ConcreteAiModel }> {
  const candidates: ConcreteAiModel[] =
    preferredModel === 'gemini-4-hydrogen'
      ? ['gemini-4-hydrogen', 'gemini-3.1-flash-lite']
      : [preferredModel];

  let lastError: unknown;
  for (let i = 0; i < candidates.length; i++) {
    const model = candidates[i];
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents,
          config: {
            systemInstruction,
            tools: [{ functionDeclarations: toolDeclarations }],
            thinkingConfig: { thinkingLevel: toThinkingEnum(model, thinkingLevel) },
          },
        });
        return { response, modelUsed: model };
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        const isTransient =
          msg.includes('503') ||
          msg.includes('UNAVAILABLE') ||
          msg.includes('high demand') ||
          msg.includes('fetch failed');
        if (isTransient) {
          if (attempt === 0 && i === candidates.length - 1) {
            await new Promise((r) => setTimeout(r, 500));
            continue;
          }
          // Immediately move to fallback model if available
          if (i < candidates.length - 1) {
            console.warn(`[Firefly AI] ${model} unavailable (503), falling back to ${candidates[i + 1]}`);
            break;
          }
        }
        throw err;
      }
    }
  }
  throw lastError;
}

export async function runAgentTurn(params: {
  sessionId: string;
  message: string;
  currentPath: string;
  pageTitle: string;
  settings?: Partial<AgentSettings>;
  onProgress?: (evt: { type: 'status' | 'action'; text?: string; action?: ExecutedActionLog }) => void;
}): Promise<AgentTurnResult> {
  const { sessionId, message, currentPath, pageTitle, onProgress } = params;
  const settings = sanitizeAgentSettings(params.settings);
  const roleMeta = ASSISTANT_ROLE_PROMPTS[settings.assistantRole];

  const today = new Date().toISOString().slice(0, 10);

  const modeInstruction =
    settings.interactionMode === 'review'
      ? '- Interaction Mode: REVIEW FIRST. Whenever the user asks to create a single transaction, account, budget, category, piggy bank, or bill, use the IDs from the live ledger snapshot below and call fill_form (with submit=false) so the user can inspect and click Store — unless they explicitly ask you to save/record it immediately or batch multiple items.'
      : '- Interaction Mode: EXECUTE DIRECTLY. When the user asks to log/add/record/create/update/set up items (including multi-item messy notes, receipts, or full financial setups), execute all needed tool calls directly in one turn instead of asking unnecessary follow-up questions. Still use fill_form whenever the user explicitly asks to "fill out the form", "draft", or "pre-fill".';

  const systemInstruction = [
    'You are Firefly Copilot, an embedded AI financial operations agent inside Firefly III.',
    roleMeta.instruction,
    'Your purpose is to eliminate manual typing and form entry: you can read, create, edit, and delete ANY data in Firefly III (accounts, transactions, budgets, categories, piggy banks, subscriptions/bills, date ranges) AND navigate pages or visually open and pre-fill forms on screen.',
    `Today's date is ${today}. Active viewing period: ${store.currentRange.start} to ${store.currentRange.end} (${store.currentRange.label}). Currency: ${primaryCurrency.code} (${primaryCurrency.symbol}).`,
    `The user is currently viewing page "${pageTitle}" at path "${currentPath}".`,
    `Live ledger snapshot (already up to date — no need to call get_financial_overview unless you specifically need recent transactions): ${buildCompactLedgerContext()}`,
    'Guidelines:',
    modeInstruction,
    '- ALWAYS confirm what the user said first: clearly restate the key details you understood (exact amounts, descriptions/merchants, accounts, categories, dates, or targets) so the user can immediately verify nothing was misread or missed.',
    '- Be conversational and helpful so entering finances feels effortless. If an important detail is ambiguous or missing (for example, an amount or which account to transfer between), confirm what you understood so far and ask a brief, easy follow-up question.',
    '- Keep replies concise, clear, and scannable (2-4 short sentences or a compact bullet list). Confirm what you did with exact amounts and names.',
  ].join('\n');

  const userPromptText = `[Current page: ${currentPath} (${pageTitle})]\n${message}`;
  const uiActions: UiAction[] = [];
  const actionLogs: ExecutedActionLog[] = [];
  let mutated = false;
  let finalReply = '';
  let activeModel: ConcreteAiModel = resolveModelForTurn(settings, message);
  const provider = getProviderForModel(activeModel);
  const portableHistory = sessionTextHistories.get(sessionId) ?? [];

  if (provider !== 'gemini') {
    const extResult = await runExternalProviderTurn({
      provider,
      modelId: activeModel,
      systemInstruction,
      history: portableHistory.slice(-MAX_HISTORY_ENTRIES),
      userText: userPromptText,
      toolDeclarations,
      maxToolRounds: MAX_TOOL_ROUNDS,
      onExecuteTool: (toolName, toolArgs) => {
        const prevLen = actionLogs.length;
        const exec = executeTool(toolName, toolArgs, uiActions, actionLogs);
        for (let k = prevLen; k < actionLogs.length; k++) {
          onProgress?.({ type: 'action', action: actionLogs[k], text: actionLogs[k].summary });
        }
        return exec;
      },
      onStatus: (text) => onProgress?.({ type: 'status', text }),
    });
    finalReply = extResult.reply;
    mutated = extResult.mutated;

    if (!finalReply) {
      finalReply = actionLogs.length
        ? `Completed ${actionLogs.length} action${actionLogs.length === 1 ? '' : 's'}.`
        : 'Done.';
    }

    const updatedPortable: PortableHistoryMessage[] = [
      ...portableHistory.slice(-(MAX_HISTORY_ENTRIES - 2)),
      { role: 'user', text: userPromptText },
      { role: 'assistant', text: finalReply },
    ];
    sessionTextHistories.set(sessionId, updatedPortable);

    const prevGeminiHistory = sessionHistories.get(sessionId) ?? [];
    sessionHistories.set(
      sessionId,
      [
        ...prevGeminiHistory.slice(-(MAX_HISTORY_ENTRIES - 2)),
        { role: 'user', parts: [{ text: userPromptText }] },
        { role: 'model', parts: [{ text: finalReply }] },
      ]
    );
  } else {
    const ai = getGeminiClient();
    const history = sessionHistories.get(sessionId) ?? [];
    const workingContents: Content[] = [
      ...history.slice(-MAX_HISTORY_ENTRIES),
      {
        role: 'user',
        parts: [{ text: userPromptText }],
      },
    ];

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const { response, modelUsed } = await generateWithRetry(
        ai,
        workingContents,
        systemInstruction,
        activeModel,
        settings.thinkingLevel
      );
      activeModel = modelUsed;
      const modelContent = response.candidates?.[0]?.content;
      if (modelContent) {
        workingContents.push(modelContent);
      }

      const calls = response.functionCalls;
      if (!calls || calls.length === 0) {
        finalReply = (response.text || '').trim();
        break;
      }

      const responseParts: Part[] = [];
      for (const call of calls) {
        const toolName = call.name || '';
        const toolArgs = (call.args || {}) as Record<string, unknown>;
        const prevLen = actionLogs.length;
        const exec = executeTool(toolName, toolArgs, uiActions, actionLogs);
        if (exec.mutated) mutated = true;
        for (let k = prevLen; k < actionLogs.length; k++) {
          onProgress?.({ type: 'action', action: actionLogs[k], text: actionLogs[k].summary });
        }
        responseParts.push({
          functionResponse: {
            id: call.id,
            name: toolName,
            response: exec.result,
          },
        });
      }

      onProgress?.({ type: 'status', text: 'Finalizing...' });
      workingContents.push({
        role: 'user',
        parts: responseParts,
      });
    }

    if (!finalReply) {
      finalReply = actionLogs.length
        ? `Completed ${actionLogs.length} action${actionLogs.length === 1 ? '' : 's'}.`
        : 'Done.';
    }

    sessionHistories.set(sessionId, workingContents.slice(-MAX_HISTORY_ENTRIES));
    sessionTextHistories.set(sessionId, [
      ...portableHistory.slice(-(MAX_HISTORY_ENTRIES - 2)),
      { role: 'user', text: userPromptText },
      { role: 'assistant', text: finalReply },
    ]);
  }

  // If data mutated and no navigate/fill_form was scheduled, tell UI to refresh so changes appear immediately
  if (mutated && !uiActions.some((a) => a.type === 'navigate' || a.type === 'fill_form')) {
    uiActions.push({ type: 'refresh' });
  }

  return {
    reply: finalReply,
    actions: actionLogs,
    uiActions,
    mutated,
    modelUsed: activeModel,
  };
}

export function clearAgentSession(sessionId: string): void {
  sessionHistories.delete(sessionId);
  sessionTextHistories.delete(sessionId);
}
