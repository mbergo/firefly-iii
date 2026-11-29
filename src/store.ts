import {
  Account,
  AccountTypeEnum,
  Bill,
  Budget,
  Category,
  Currency,
  DateRange,
  PiggyBank,
  RepeatFreq,
  SummaryEntry,
  TransactionJournal,
  TransactionTypeEnum,
  isLiabilityType,
} from './types.js';

export const primaryCurrency: Currency = {
  id: 1,
  code: process.env.DEFAULT_CURRENCY || 'USD',
  name: 'US Dollar',
  symbol: process.env.DEFAULT_CURRENCY_SYMBOL || '$',
  decimalPlaces: 2,
};

export function formatMoney(amount: number, currency: Currency = primaryCurrency): string {
  const abs = Math.abs(amount);
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: currency.decimalPlaces,
    maximumFractionDigits: currency.decimalPlaces,
  });
  return amount < 0 ? `-${currency.symbol}${formatted}` : `${currency.symbol}${formatted}`;
}

function getCurrentMonthRange(): DateRange {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const start = new Date(Date.UTC(year, month, 1));
  const end = new Date(Date.UTC(year, month + 1, 0));
  const label = start.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return {
    start: start.toISOString().slice(0, 10),
    end: end.toISOString().slice(0, 10),
    label,
  };
}

function dateInCurrentMonth(day: number, monthOffset = 0): string {
  const now = new Date();
  const target = new Date(Date.UTC(now.getFullYear(), now.getMonth() + monthOffset, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  const clampedDay = Math.min(Math.max(1, day), lastDay);
  const d = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), clampedDay));
  return d.toISOString().slice(0, 10);
}

class InMemoryLedgerStore {
  public accounts = new Map<number, Account>();
  public transactions = new Map<number, TransactionJournal>();
  public budgets = new Map<number, Budget>();
  public categories = new Map<number, Category>();
  public piggyBanks = new Map<number, PiggyBank>();
  public bills = new Map<number, Bill>();
  public currentRange: DateRange = getCurrentMonthRange();

  private nextIds = {
    account: 1,
    transaction: 1,
    budget: 1,
    category: 1,
    piggyBank: 1,
    bill: 1,
  };

  constructor() {
    this.seed();
  }

  private seed(): void {
    const nowIso = new Date().toISOString();

    // Seed Asset, Expense, Revenue, and Liability accounts
    const checking = this.createAccount({
      name: 'Main Checking',
      type: AccountTypeEnum.ASSET,
      iban: 'US89CHKG0010482910',
      accountNumber: '****4829',
      openingBalance: 4250.0,
      virtualBalance: 0,
      includeNetWorth: true,
      active: true,
      order: 1,
      notes: 'Primary daily checking account',
    });

    const savings = this.createAccount({
      name: 'High-Yield Savings',
      type: AccountTypeEnum.ASSET,
      iban: 'US42SAVN0020994120',
      accountNumber: '****9412',
      openingBalance: 14800.0,
      virtualBalance: 0,
      includeNetWorth: true,
      active: true,
      order: 2,
      notes: 'Emergency fund and savings goals',
    });

    const wallet = this.createAccount({
      name: 'Cash Wallet',
      type: AccountTypeEnum.ASSET,
      iban: '',
      accountNumber: '',
      openingBalance: 240.0,
      virtualBalance: 0,
      includeNetWorth: true,
      active: true,
      order: 3,
      notes: 'Pocket cash',
    });

    const creditCard = this.createAccount({
      name: 'Rewards Credit Card',
      type: AccountTypeEnum.CREDITCARD,
      iban: '',
      accountNumber: '****7731',
      openingBalance: -680.0,
      virtualBalance: 0,
      includeNetWorth: true,
      active: true,
      order: 4,
      notes: 'Paid in full monthly',
    });

    const studentLoan = this.createAccount({
      name: 'Auto Loan',
      type: AccountTypeEnum.LOAN,
      iban: '',
      accountNumber: 'LN-88201',
      openingBalance: -6400.0,
      virtualBalance: 0,
      includeNetWorth: true,
      active: true,
      order: 5,
      notes: 'Fixed 4.2% APR',
    });

    // Revenue accounts
    const employer = this.createAccount({
      name: 'Acme Corp Payroll',
      type: AccountTypeEnum.REVENUE,
      iban: '',
      accountNumber: '',
      openingBalance: 0,
      virtualBalance: 0,
      includeNetWorth: false,
      active: true,
      order: 10,
      notes: 'Bi-weekly salary deposits',
    });

    const freelanceClient = this.createAccount({
      name: 'Design Consulting Client',
      type: AccountTypeEnum.REVENUE,
      iban: '',
      accountNumber: '',
      openingBalance: 0,
      virtualBalance: 0,
      includeNetWorth: false,
      active: true,
      order: 11,
      notes: 'Side project retainers',
    });

    // Expense accounts
    const landlord = this.createAccount({
      name: 'Oakridge Apartments',
      type: AccountTypeEnum.EXPENSE,
      iban: '',
      accountNumber: '',
      openingBalance: 0,
      virtualBalance: 0,
      includeNetWorth: false,
      active: true,
      order: 20,
      notes: 'Monthly rent',
    });

    const groceryStore = this.createAccount({
      name: 'FreshMarket Groceries',
      type: AccountTypeEnum.EXPENSE,
      iban: '',
      accountNumber: '',
      openingBalance: 0,
      virtualBalance: 0,
      includeNetWorth: false,
      active: true,
      order: 21,
      notes: 'Weekly groceries',
    });

    const utilities = this.createAccount({
      name: 'Metro Electric & Fiber',
      type: AccountTypeEnum.EXPENSE,
      iban: '',
      accountNumber: '',
      openingBalance: 0,
      virtualBalance: 0,
      includeNetWorth: false,
      active: true,
      order: 22,
      notes: 'Electricity and gigabit internet',
    });

    const cafe = this.createAccount({
      name: 'Roast & Crumb Bistro',
      type: AccountTypeEnum.EXPENSE,
      iban: '',
      accountNumber: '',
      openingBalance: 0,
      virtualBalance: 0,
      includeNetWorth: false,
      active: true,
      order: 23,
      notes: 'Coffee and lunch outings',
    });

    const transit = this.createAccount({
      name: 'City Transit & Fuel',
      type: AccountTypeEnum.EXPENSE,
      iban: '',
      accountNumber: '',
      openingBalance: 0,
      virtualBalance: 0,
      includeNetWorth: false,
      active: true,
      order: 24,
      notes: 'Commute and gas',
    });

    const streaming = this.createAccount({
      name: 'Cloud & Media Subscriptions',
      type: AccountTypeEnum.EXPENSE,
      iban: '',
      accountNumber: '',
      openingBalance: 0,
      virtualBalance: 0,
      includeNetWorth: false,
      active: true,
      order: 25,
      notes: 'Music, cloud storage, streaming',
    });

    // Budgets
    const bHousing = this.createBudget({ name: 'Housing & Utilities', limitAmount: 1950, active: true, order: 1, notes: 'Rent, electricity, internet' });
    const bGroceries = this.createBudget({ name: 'Groceries', limitAmount: 600, active: true, order: 2, notes: 'Supermarket & produce' });
    const bDining = this.createBudget({ name: 'Dining & Coffee', limitAmount: 250, active: true, order: 3, notes: 'Restaurants, cafes, takeout' });
    const bTransport = this.createBudget({ name: 'Transportation', limitAmount: 220, active: true, order: 4, notes: 'Transit pass & fuel' });
    const bSubs = this.createBudget({ name: 'Subscriptions', limitAmount: 100, active: true, order: 5, notes: 'Recurring digital services' });

    // Categories
    const cHome = this.createCategory({ name: 'Housing', color: '#3c8dbc', notes: 'Rent and home utilities' });
    const cFood = this.createCategory({ name: 'Food & Dining', color: '#00a65a', notes: 'Groceries and eating out' });
    const cTransport = this.createCategory({ name: 'Transport', color: '#f39c12', notes: 'Commuting and vehicle costs' });
    const cTech = this.createCategory({ name: 'Digital Services', color: '#605ca8', notes: 'Software and media' });
    const cIncome = this.createCategory({ name: 'Salary & Income', color: '#00c0ef', notes: 'Regular and freelance income' });

    // Bills / Subscriptions
    const billRent = this.createBill({
      name: 'Monthly Apartment Rent',
      match: 'rent,oakridge',
      amountMin: 1600,
      amountMax: 1700,
      date: dateInCurrentMonth(1),
      repeatFreq: 'monthly',
      active: true,
      notes: 'Due on the 1st of each month',
    });

    const billFiber = this.createBill({
      name: 'Electric & Fiber Internet',
      match: 'electric,fiber,metro',
      amountMin: 120,
      amountMax: 185,
      date: dateInCurrentMonth(12),
      repeatFreq: 'monthly',
      active: true,
      notes: 'Auto-debited mid-month',
    });

    const billMedia = this.createBill({
      name: 'Cloud & Media Bundle',
      match: 'cloud,media,subscription',
      amountMin: 30,
      amountMax: 55,
      date: dateInCurrentMonth(26),
      repeatFreq: 'monthly',
      active: true,
      notes: 'Scheduled near month end',
    });

    // Piggy Banks
    this.createPiggyBank({
      name: 'Emergency Reserve (6 Months)',
      accountId: savings.id,
      targetAmount: 15000,
      currentAmount: 11200,
      startDate: dateInCurrentMonth(1, -6),
      targetDate: dateInCurrentMonth(1, 6),
      active: true,
      notes: 'Core liquidity cushion',
    });

    this.createPiggyBank({
      name: 'Japan Autumn Trip',
      accountId: savings.id,
      targetAmount: 3500,
      currentAmount: 2150,
      startDate: dateInCurrentMonth(1, -3),
      targetDate: dateInCurrentMonth(15, 5),
      active: true,
      notes: 'Flights, rail pass, and ryokan stay',
    });

    this.createPiggyBank({
      name: 'Workstation Upgrade',
      accountId: checking.id,
      targetAmount: 1800,
      currentAmount: 650,
      startDate: dateInCurrentMonth(1, -2),
      targetDate: dateInCurrentMonth(1, 3),
      active: true,
      notes: 'Monitor and ergonomic chair',
    });

    // Seed Transactions for current month
    this.createTransaction({
      type: TransactionTypeEnum.DEPOSIT,
      date: dateInCurrentMonth(1),
      description: 'Acme Corp Monthly Salary (1/2)',
      amount: 2950.0,
      sourceAccountId: employer.id,
      destinationAccountId: checking.id,
      budgetId: null,
      categoryId: cIncome.id,
      billId: null,
      tags: ['payroll', 'salary'],
      notes: 'Direct deposit',
      reconciled: true,
    });

    this.createTransaction({
      type: TransactionTypeEnum.WITHDRAWAL,
      date: dateInCurrentMonth(2),
      description: 'Oakridge Apartments Monthly Rent',
      amount: 1650.0,
      sourceAccountId: checking.id,
      destinationAccountId: landlord.id,
      budgetId: bHousing.id,
      categoryId: cHome.id,
      billId: billRent.id,
      tags: ['rent', 'fixed'],
      notes: 'ACH transfer',
      reconciled: true,
    });

    this.createTransaction({
      type: TransactionTypeEnum.WITHDRAWAL,
      date: dateInCurrentMonth(4),
      description: 'FreshMarket Weekly Groceries',
      amount: 142.65,
      sourceAccountId: checking.id,
      destinationAccountId: groceryStore.id,
      budgetId: bGroceries.id,
      categoryId: cFood.id,
      billId: null,
      tags: ['groceries'],
      notes: 'Produce and pantry staples',
      reconciled: true,
    });

    this.createTransaction({
      type: TransactionTypeEnum.WITHDRAWAL,
      date: dateInCurrentMonth(6),
      description: 'Roast & Crumb Team Lunch',
      amount: 46.8,
      sourceAccountId: checking.id,
      destinationAccountId: cafe.id,
      budgetId: bDining.id,
      categoryId: cFood.id,
      billId: null,
      tags: ['lunch', 'coffee'],
      notes: '',
      reconciled: true,
    });

    this.createTransaction({
      type: TransactionTypeEnum.TRANSFER,
      date: dateInCurrentMonth(8),
      description: 'Automated Savings Transfer',
      amount: 600.0,
      sourceAccountId: checking.id,
      destinationAccountId: savings.id,
      budgetId: null,
      categoryId: null,
      billId: null,
      tags: ['savings'],
      notes: 'Monthly transfer to high-yield savings',
      reconciled: true,
    });

    this.createTransaction({
      type: TransactionTypeEnum.WITHDRAWAL,
      date: dateInCurrentMonth(10),
      description: 'City Transit Monthly Pass & Fuel',
      amount: 118.5,
      sourceAccountId: checking.id,
      destinationAccountId: transit.id,
      budgetId: bTransport.id,
      categoryId: cTransport.id,
      billId: null,
      tags: ['commute'],
      notes: '',
      reconciled: true,
    });

    this.createTransaction({
      type: TransactionTypeEnum.WITHDRAWAL,
      date: dateInCurrentMonth(12),
      description: 'Metro Electric & Fiber Internet Bill',
      amount: 154.2,
      sourceAccountId: checking.id,
      destinationAccountId: utilities.id,
      budgetId: bHousing.id,
      categoryId: cHome.id,
      billId: billFiber.id,
      tags: ['utilities', 'internet'],
      notes: 'Autopay',
      reconciled: true,
    });

    this.createTransaction({
      type: TransactionTypeEnum.DEPOSIT,
      date: dateInCurrentMonth(15),
      description: 'Acme Corp Monthly Salary (2/2)',
      amount: 2950.0,
      sourceAccountId: employer.id,
      destinationAccountId: checking.id,
      budgetId: null,
      categoryId: cIncome.id,
      billId: null,
      tags: ['payroll', 'salary'],
      notes: 'Direct deposit',
      reconciled: true,
    });

    this.createTransaction({
      type: TransactionTypeEnum.WITHDRAWAL,
      date: dateInCurrentMonth(16),
      description: 'FreshMarket Mid-Month Groceries',
      amount: 168.4,
      sourceAccountId: checking.id,
      destinationAccountId: groceryStore.id,
      budgetId: bGroceries.id,
      categoryId: cFood.id,
      billId: null,
      tags: ['groceries'],
      notes: '',
      reconciled: false,
    });

    this.createTransaction({
      type: TransactionTypeEnum.DEPOSIT,
      date: dateInCurrentMonth(18),
      description: 'UI Architecture Consulting Milestone',
      amount: 850.0,
      sourceAccountId: freelanceClient.id,
      destinationAccountId: checking.id,
      budgetId: null,
      categoryId: cIncome.id,
      billId: null,
      tags: ['freelance'],
      notes: 'Invoice #1042',
      reconciled: true,
    });

    this.createTransaction({
      type: TransactionTypeEnum.WITHDRAWAL,
      date: dateInCurrentMonth(20),
      description: 'Roast & Crumb Weekend Brunch',
      amount: 64.25,
      sourceAccountId: wallet.id,
      destinationAccountId: cafe.id,
      budgetId: bDining.id,
      categoryId: cFood.id,
      billId: null,
      tags: ['dining'],
      notes: 'Paid cash',
      reconciled: false,
    });

    this.createTransaction({
      type: TransactionTypeEnum.WITHDRAWAL,
      date: dateInCurrentMonth(22),
      description: 'FreshMarket Produce & Bakery',
      amount: 94.15,
      sourceAccountId: checking.id,
      destinationAccountId: groceryStore.id,
      budgetId: bGroceries.id,
      categoryId: cFood.id,
      billId: null,
      tags: ['groceries'],
      notes: '',
      reconciled: false,
    });

    this.createTransaction({
      type: TransactionTypeEnum.TRANSFER,
      date: dateInCurrentMonth(23),
      description: 'Auto Loan Monthly Principal Payment',
      amount: 320.0,
      sourceAccountId: checking.id,
      destinationAccountId: studentLoan.id,
      budgetId: null,
      categoryId: cTransport.id,
      billId: null,
      tags: ['debt-paydown'],
      notes: 'Monthly installment',
      reconciled: false,
    });

    // Previous month sample entries so changing date ranges shows history
    this.createTransaction({
      type: TransactionTypeEnum.DEPOSIT,
      date: dateInCurrentMonth(15, -1),
      description: 'Previous Month Salary',
      amount: 5900.0,
      sourceAccountId: employer.id,
      destinationAccountId: checking.id,
      budgetId: null,
      categoryId: cIncome.id,
      billId: null,
      tags: ['payroll'],
      notes: '',
      reconciled: true,
    });

    this.createTransaction({
      type: TransactionTypeEnum.WITHDRAWAL,
      date: dateInCurrentMonth(2, -1),
      description: 'Previous Month Rent',
      amount: 1650.0,
      sourceAccountId: checking.id,
      destinationAccountId: landlord.id,
      budgetId: bHousing.id,
      categoryId: cHome.id,
      billId: billRent.id,
      tags: ['rent'],
      notes: '',
      reconciled: true,
    });

    this.createTransaction({
      type: TransactionTypeEnum.WITHDRAWAL,
      date: dateInCurrentMonth(18, -1),
      description: 'Cloud & Media Subscription Bundle',
      amount: 42.99,
      sourceAccountId: creditCard.id,
      destinationAccountId: streaming.id,
      budgetId: bSubs.id,
      categoryId: cTech.id,
      billId: billMedia.id,
      tags: ['subscriptions'],
      notes: '',
      reconciled: true,
    });

    void nowIso;
  }

  // --- Accounts ---
  public listAccounts(filter?: { type?: AccountTypeEnum; group?: string }): Account[] {
    let list = Array.from(this.accounts.values());
    if (filter?.type) {
      list = list.filter((a) => a.type === filter.type);
    } else if (filter?.group) {
      const g = filter.group.toLowerCase();
      if (g === 'asset') {
        list = list.filter((a) => a.type === AccountTypeEnum.ASSET || a.type === AccountTypeEnum.CASH);
      } else if (g === 'expense') {
        list = list.filter((a) => a.type === AccountTypeEnum.EXPENSE);
      } else if (g === 'revenue') {
        list = list.filter((a) => a.type === AccountTypeEnum.REVENUE);
      } else if (g === 'liabilities' || g === 'liability') {
        list = list.filter((a) => isLiabilityType(a.type));
      }
    }
    return list.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  }

  public getAccount(id: number): Account | undefined {
    return this.accounts.get(id);
  }

  public createAccount(data: Omit<Account, 'id' | 'createdAt' | 'updatedAt'>): Account {
    const now = new Date().toISOString();
    const account: Account = {
      ...data,
      id: this.nextIds.account++,
      createdAt: now,
      updatedAt: now,
    };
    this.accounts.set(account.id, account);
    return account;
  }

  public updateAccount(id: number, patch: Partial<Omit<Account, 'id' | 'createdAt'>>): Account | null {
    const existing = this.accounts.get(id);
    if (!existing) return null;
    const updated: Account = { ...existing, ...patch, updatedAt: new Date().toISOString() };
    this.accounts.set(id, updated);
    return updated;
  }

  public deleteAccount(id: number): boolean {
    return this.accounts.delete(id);
  }

  public getAccountBalance(accountId: number, upToDate?: string): number {
    const account = this.accounts.get(accountId);
    if (!account) return 0;
    let balance = account.openingBalance;
    for (const tx of this.transactions.values()) {
      if (upToDate && tx.date > upToDate) continue;
      if (tx.destinationAccountId === accountId) {
        balance += tx.amount;
      }
      if (tx.sourceAccountId === accountId) {
        balance -= tx.amount;
      }
    }
    return Number(balance.toFixed(2));
  }

  // --- Transactions ---
  public listTransactions(filter?: {
    start?: string;
    end?: string;
    type?: TransactionTypeEnum;
    accountId?: number;
    budgetId?: number;
    categoryId?: number;
    billId?: number;
    query?: string;
  }): TransactionJournal[] {
    let list = Array.from(this.transactions.values());
    if (filter?.start) list = list.filter((t) => t.date >= filter.start!);
    if (filter?.end) list = list.filter((t) => t.date <= filter.end!);
    if (filter?.type) list = list.filter((t) => t.type === filter.type);
    if (filter?.accountId) {
      list = list.filter(
        (t) => t.sourceAccountId === filter.accountId || t.destinationAccountId === filter.accountId
      );
    }
    if (filter?.budgetId) list = list.filter((t) => t.budgetId === filter.budgetId);
    if (filter?.categoryId) list = list.filter((t) => t.categoryId === filter.categoryId);
    if (filter?.billId) list = list.filter((t) => t.billId === filter.billId);
    if (filter?.query) {
      const q = filter.query.toLowerCase();
      list = list.filter((t) => {
        const src = this.accounts.get(t.sourceAccountId)?.name.toLowerCase() || '';
        const dst = this.accounts.get(t.destinationAccountId)?.name.toLowerCase() || '';
        return (
          t.description.toLowerCase().includes(q) ||
          src.includes(q) ||
          dst.includes(q) ||
          t.tags.some((tag) => tag.toLowerCase().includes(q))
        );
      });
    }
    return list.sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  }

  public getTransaction(id: number): TransactionJournal | undefined {
    return this.transactions.get(id);
  }

  public createTransaction(data: Omit<TransactionJournal, 'id' | 'createdAt' | 'updatedAt'>): TransactionJournal {
    const now = new Date().toISOString();
    let billId = data.billId;
    if (!billId && data.type === TransactionTypeEnum.WITHDRAWAL) {
      billId = this.autoMatchBill(data.description, data.amount);
    }
    const tx: TransactionJournal = {
      ...data,
      billId,
      amount: Math.abs(Number(data.amount) || 0),
      id: this.nextIds.transaction++,
      createdAt: now,
      updatedAt: now,
    };
    this.transactions.set(tx.id, tx);
    return tx;
  }

  public updateTransaction(
    id: number,
    patch: Partial<Omit<TransactionJournal, 'id' | 'createdAt'>>
  ): TransactionJournal | null {
    const existing = this.transactions.get(id);
    if (!existing) return null;
    const updated: TransactionJournal = {
      ...existing,
      ...patch,
      amount: patch.amount !== undefined ? Math.abs(Number(patch.amount) || 0) : existing.amount,
      updatedAt: new Date().toISOString(),
    };
    this.transactions.set(id, updated);
    return updated;
  }

  public deleteTransaction(id: number): boolean {
    return this.transactions.delete(id);
  }

  private autoMatchBill(description: string, amount: number): number | null {
    const desc = description.toLowerCase();
    for (const bill of this.bills.values()) {
      if (!bill.active) continue;
      const keywords = bill.match
        .split(',')
        .map((k) => k.trim().toLowerCase())
        .filter(Boolean);
      const matchesKeyword = keywords.some((kw) => desc.includes(kw));
      const inRange = amount >= bill.amountMin && amount <= bill.amountMax;
      if (matchesKeyword && inRange) {
        return bill.id;
      }
    }
    return null;
  }

  // --- Budgets ---
  public listBudgets(): Budget[] {
    return Array.from(this.budgets.values()).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  }

  public createBudget(data: Omit<Budget, 'id' | 'createdAt' | 'updatedAt'>): Budget {
    const now = new Date().toISOString();
    const budget: Budget = {
      ...data,
      limitAmount: Math.max(0, Number(data.limitAmount) || 0),
      id: this.nextIds.budget++,
      createdAt: now,
      updatedAt: now,
    };
    this.budgets.set(budget.id, budget);
    return budget;
  }

  public updateBudget(id: number, patch: Partial<Omit<Budget, 'id' | 'createdAt'>>): Budget | null {
    const existing = this.budgets.get(id);
    if (!existing) return null;
    const updated: Budget = {
      ...existing,
      ...patch,
      limitAmount: patch.limitAmount !== undefined ? Math.max(0, Number(patch.limitAmount) || 0) : existing.limitAmount,
      updatedAt: new Date().toISOString(),
    };
    this.budgets.set(id, updated);
    return updated;
  }

  public deleteBudget(id: number): boolean {
    for (const tx of this.transactions.values()) {
      if (tx.budgetId === id) tx.budgetId = null;
    }
    return this.budgets.delete(id);
  }

  public getBudgetSpent(budgetId: number, start: string, end: string): number {
    const txs = this.listTransactions({ start, end, type: TransactionTypeEnum.WITHDRAWAL, budgetId });
    return Number(txs.reduce((sum, tx) => sum + tx.amount, 0).toFixed(2));
  }

  // --- Categories ---
  public listCategories(): Category[] {
    return Array.from(this.categories.values()).sort((a, b) => a.name.localeCompare(b.name));
  }

  public createCategory(data: Omit<Category, 'id' | 'createdAt' | 'updatedAt'>): Category {
    const now = new Date().toISOString();
    const cat: Category = {
      ...data,
      id: this.nextIds.category++,
      createdAt: now,
      updatedAt: now,
    };
    this.categories.set(cat.id, cat);
    return cat;
  }

  public updateCategory(id: number, patch: Partial<Omit<Category, 'id' | 'createdAt'>>): Category | null {
    const existing = this.categories.get(id);
    if (!existing) return null;
    const updated: Category = { ...existing, ...patch, updatedAt: new Date().toISOString() };
    this.categories.set(id, updated);
    return updated;
  }

  public deleteCategory(id: number): boolean {
    for (const tx of this.transactions.values()) {
      if (tx.categoryId === id) tx.categoryId = null;
    }
    return this.categories.delete(id);
  }

  public getCategoryTotals(categoryId: number, start: string, end: string): { spent: number; earned: number } {
    const txs = this.listTransactions({ start, end, categoryId });
    let spent = 0;
    let earned = 0;
    for (const tx of txs) {
      if (tx.type === TransactionTypeEnum.WITHDRAWAL) spent += tx.amount;
      if (tx.type === TransactionTypeEnum.DEPOSIT) earned += tx.amount;
    }
    return { spent: Number(spent.toFixed(2)), earned: Number(earned.toFixed(2)) };
  }

  // --- Piggy Banks ---
  public listPiggyBanks(): PiggyBank[] {
    return Array.from(this.piggyBanks.values()).sort((a, b) => a.name.localeCompare(b.name));
  }

  public createPiggyBank(data: Omit<PiggyBank, 'id' | 'createdAt' | 'updatedAt'>): PiggyBank {
    const now = new Date().toISOString();
    const pb: PiggyBank = {
      ...data,
      targetAmount: Math.max(0.01, Number(data.targetAmount) || 0.01),
      currentAmount: Math.max(0, Number(data.currentAmount) || 0),
      id: this.nextIds.piggyBank++,
      createdAt: now,
      updatedAt: now,
    };
    this.piggyBanks.set(pb.id, pb);
    return pb;
  }

  public updatePiggyBank(id: number, patch: Partial<Omit<PiggyBank, 'id' | 'createdAt'>>): PiggyBank | null {
    const existing = this.piggyBanks.get(id);
    if (!existing) return null;
    const updated: PiggyBank = {
      ...existing,
      ...patch,
      targetAmount: patch.targetAmount !== undefined ? Math.max(0.01, Number(patch.targetAmount) || 0.01) : existing.targetAmount,
      currentAmount: patch.currentAmount !== undefined ? Math.max(0, Number(patch.currentAmount) || 0) : existing.currentAmount,
      updatedAt: new Date().toISOString(),
    };
    this.piggyBanks.set(id, updated);
    return updated;
  }

  public adjustPiggyBankAmount(id: number, delta: number): PiggyBank | null {
    const existing = this.piggyBanks.get(id);
    if (!existing) return null;
    const nextAmount = Math.max(0, Number((existing.currentAmount + delta).toFixed(2)));
    return this.updatePiggyBank(id, { currentAmount: nextAmount });
  }

  public deletePiggyBank(id: number): boolean {
    return this.piggyBanks.delete(id);
  }

  // --- Bills / Subscriptions ---
  public listBills(): Bill[] {
    return Array.from(this.bills.values()).sort((a, b) => a.name.localeCompare(b.name));
  }

  public createBill(data: Omit<Bill, 'id' | 'createdAt' | 'updatedAt'>): Bill {
    const now = new Date().toISOString();
    const min = Math.max(0, Number(data.amountMin) || 0);
    const max = Math.max(min, Number(data.amountMax) || min);
    const bill: Bill = {
      ...data,
      amountMin: min,
      amountMax: max,
      repeatFreq: (data.repeatFreq || 'monthly') as RepeatFreq,
      id: this.nextIds.bill++,
      createdAt: now,
      updatedAt: now,
    };
    this.bills.set(bill.id, bill);
    return bill;
  }

  public updateBill(id: number, patch: Partial<Omit<Bill, 'id' | 'createdAt'>>): Bill | null {
    const existing = this.bills.get(id);
    if (!existing) return null;
    const min = patch.amountMin !== undefined ? Math.max(0, Number(patch.amountMin) || 0) : existing.amountMin;
    const max = patch.amountMax !== undefined ? Math.max(min, Number(patch.amountMax) || min) : Math.max(min, existing.amountMax);
    const updated: Bill = {
      ...existing,
      ...patch,
      amountMin: min,
      amountMax: max,
      updatedAt: new Date().toISOString(),
    };
    this.bills.set(id, updated);
    return updated;
  }

  public deleteBill(id: number): boolean {
    for (const tx of this.transactions.values()) {
      if (tx.billId === id) tx.billId = null;
    }
    return this.bills.delete(id);
  }

  public getBillPeriodStatus(bill: Bill, start: string, end: string): { paid: boolean; paidAmount: number; expectedAvg: number; matchedCount: number } {
    const matched = this.listTransactions({ start, end, billId: bill.id });
    const paidAmount = Number(matched.reduce((s, t) => s + t.amount, 0).toFixed(2));
    const expectedAvg = Number(((bill.amountMin + bill.amountMax) / 2).toFixed(2));
    return {
      paid: matched.length > 0,
      paidAmount,
      expectedAvg,
      matchedCount: matched.length,
    };
  }

  // --- Summary & Dashboard Calculations (mirroring BasicController.php) ---
  public getBasicSummary(start: string, end: string): Record<string, SummaryEntry> {
    const deposits = this.listTransactions({ start, end, type: TransactionTypeEnum.DEPOSIT });
    const withdrawals = this.listTransactions({ start, end, type: TransactionTypeEnum.WITHDRAWAL });

    const earned = Number(deposits.reduce((s, t) => s + t.amount, 0).toFixed(2));
    const spent = Number((-withdrawals.reduce((s, t) => s + t.amount, 0)).toFixed(2));
    const balance = Number((earned + spent).toFixed(2));

    // Bills paid & unpaid in period
    let billsPaid = 0;
    let billsUnpaid = 0;
    for (const bill of this.bills.values()) {
      if (!bill.active) continue;
      const st = this.getBillPeriodStatus(bill, start, end);
      if (st.paid) {
        billsPaid += st.paidAmount;
      } else {
        billsUnpaid += st.expectedAvg;
      }
    }

    // Left to spend across active budgets
    const activeBudgets = this.listBudgets().filter((b) => b.active);
    const totalBudgeted = activeBudgets.reduce((s, b) => s + b.limitAmount, 0);
    const totalBudgetedSpent = activeBudgets.reduce((s, b) => s + this.getBudgetSpent(b.id, start, end), 0);
    const leftToSpend = Number((totalBudgeted - totalBudgetedSpent).toFixed(2));
    const todayStr = new Date().toISOString().slice(0, 10);
    const endMs = new Date(`${end}T00:00:00Z`).getTime();
    const refMs = Math.max(new Date(`${start}T00:00:00Z`).getTime(), new Date(`${todayStr}T00:00:00Z`).getTime());
    const remainingDays = Math.max(1, Math.round((endMs - refMs) / 86400000) + 1);
    const perDay = leftToSpend > 0 ? Number((leftToSpend / remainingDays).toFixed(2)) : 0;

    // Net worth (assets + liabilities included in net worth)
    const netWorthAccounts = this.listAccounts().filter(
      (a) =>
        a.active &&
        a.includeNetWorth &&
        (a.type === AccountTypeEnum.ASSET || a.type === AccountTypeEnum.CASH || isLiabilityType(a.type))
    );
    const netWorth = Number(
      netWorthAccounts.reduce((s, a) => s + this.getAccountBalance(a.id, end), 0).toFixed(2)
    );

    const c = primaryCurrency;
    const makeEntry = (key: string, title: string, value: number, subTitle = ''): SummaryEntry => ({
      key,
      title,
      monetary_value: value.toFixed(c.decimalPlaces),
      currency_id: String(c.id),
      currency_code: c.code,
      currency_symbol: c.symbol,
      currency_decimal_places: c.decimalPlaces,
      value_parsed: formatMoney(value, c),
      sub_title: subTitle,
    });

    const entries: SummaryEntry[] = [
      makeEntry(`balance-in-${c.code}`, `In + out (${c.symbol})`, balance, `${formatMoney(spent, c)} + ${formatMoney(earned, c)}`),
      makeEntry(`spent-in-${c.code}`, `Spent (${c.symbol})`, spent),
      makeEntry(`earned-in-${c.code}`, `Earned (${c.symbol})`, earned),
      makeEntry(`bills-paid-in-${c.code}`, `Bills paid (${c.symbol})`, -billsPaid),
      makeEntry(`bills-unpaid-in-${c.code}`, `Bills to pay (${c.symbol})`, -billsUnpaid),
      makeEntry(
        `left-to-spend-in-${c.code}`,
        `Left to spend (${c.symbol})`,
        leftToSpend,
        `${formatMoney(perDay, c)} / day`
      ),
      makeEntry(`net-worth-in-${c.code}`, `Net worth (${c.symbol})`, netWorth),
    ];

    const record: Record<string, SummaryEntry> = {};
    for (const entry of entries) {
      record[entry.key] = entry;
    }
    return record;
  }

  public getAccountBalanceSeries(start: string, end: string): {
    labels: string[];
    series: { name: string; color: string; points: number[] }[];
  } {
    const assetAccounts = this.listAccounts({ group: 'asset' }).filter((a) => a.active);
    const startDate = new Date(`${start}T00:00:00Z`);
    const endDate = new Date(`${end}T00:00:00Z`);
    const totalDays = Math.max(1, Math.round((endDate.getTime() - startDate.getTime()) / 86400000));
    const step = Math.max(1, Math.ceil(totalDays / 10));

    const sampleDates: string[] = [];
    for (let d = 0; d <= totalDays; d += step) {
      const dt = new Date(startDate.getTime() + d * 86400000);
      sampleDates.push(dt.toISOString().slice(0, 10));
    }
    if (sampleDates[sampleDates.length - 1] !== end) {
      sampleDates.push(end);
    }

    const palette = ['#3c8dbc', '#00a65a', '#f39c12', '#605ca8', '#dd4b39'];
    const series = assetAccounts.map((acc, idx) => ({
      name: acc.name,
      color: palette[idx % palette.length],
      points: sampleDates.map((d) => this.getAccountBalance(acc.id, d)),
    }));

    return {
      labels: sampleDates.map((d) => d.slice(5)),
      series,
    };
  }
}

export const store = new InMemoryLedgerStore();
