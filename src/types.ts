export enum AccountTypeEnum {
  ASSET = 'Asset account',
  EXPENSE = 'Expense account',
  REVENUE = 'Revenue account',
  CASH = 'Cash account',
  LOAN = 'Loan',
  DEBT = 'Debt',
  MORTGAGE = 'Mortgage',
  CREDITCARD = 'Credit card',
}

export enum TransactionTypeEnum {
  WITHDRAWAL = 'Withdrawal',
  DEPOSIT = 'Deposit',
  TRANSFER = 'Transfer',
  OPENING_BALANCE = 'Opening balance',
  RECONCILIATION = 'Reconciliation',
}

export type RepeatFreq = 'weekly' | 'monthly' | 'quarterly' | 'half-year' | 'yearly';

export interface Currency {
  id: number;
  code: string;
  name: string;
  symbol: string;
  decimalPlaces: number;
}

export interface Account {
  id: number;
  name: string;
  type: AccountTypeEnum;
  iban: string;
  accountNumber: string;
  openingBalance: number;
  virtualBalance: number;
  includeNetWorth: boolean;
  active: boolean;
  order: number;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface TransactionJournal {
  id: number;
  type: TransactionTypeEnum;
  date: string; // YYYY-MM-DD
  description: string;
  amount: number; // Always positive magnitude
  sourceAccountId: number;
  destinationAccountId: number;
  budgetId: number | null;
  categoryId: number | null;
  billId: number | null;
  tags: string[];
  notes: string;
  reconciled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Budget {
  id: number;
  name: string;
  active: boolean;
  order: number;
  limitAmount: number; // Current period limit
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface Category {
  id: number;
  name: string;
  color: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface PiggyBank {
  id: number;
  name: string;
  accountId: number;
  targetAmount: number;
  currentAmount: number;
  startDate: string;
  targetDate: string;
  active: boolean;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface Bill {
  id: number;
  name: string;
  match: string; // comma-separated keywords
  amountMin: number;
  amountMax: number;
  date: string; // next expected / start date
  repeatFreq: RepeatFreq;
  active: boolean;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface DateRange {
  start: string; // YYYY-MM-DD
  end: string;   // YYYY-MM-DD
  label: string;
}

export interface SummaryEntry {
  key: string;
  title: string;
  monetary_value: string;
  currency_id: string;
  currency_code: string;
  currency_symbol: string;
  currency_decimal_places: number;
  value_parsed: string;
  sub_title: string;
}

export function isLiabilityType(type: AccountTypeEnum): boolean {
  return (
    type === AccountTypeEnum.LOAN ||
    type === AccountTypeEnum.DEBT ||
    type === AccountTypeEnum.MORTGAGE ||
    type === AccountTypeEnum.CREDITCARD
  );
}
