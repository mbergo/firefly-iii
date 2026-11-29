import { Router, Request, Response } from 'express';
import { formatMoney, primaryCurrency, store } from '../store.js';
import { AccountTypeEnum, RepeatFreq, TransactionTypeEnum, isLiabilityType } from '../types.js';

export const webRouter = Router();

function getPresetRanges(): { label: string; start: string; end: string }[] {
  const now = new Date();
  const makeMonth = (offset: number) => {
    const start = new Date(Date.UTC(now.getFullYear(), now.getMonth() + offset, 1));
    const end = new Date(Date.UTC(now.getFullYear(), now.getMonth() + offset + 1, 0));
    return {
      label: start.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
      start: start.toISOString().slice(0, 10),
      end: end.toISOString().slice(0, 10),
    };
  };
  const ytdStart = new Date(Date.UTC(now.getFullYear(), 0, 1)).toISOString().slice(0, 10);
  const ytdEnd = new Date(Date.UTC(now.getFullYear(), 11, 31)).toISOString().slice(0, 10);
  return [
    makeMonth(0),
    makeMonth(-1),
    { label: `Year ${now.getFullYear()}`, start: ytdStart, end: ytdEnd },
  ];
}

function commonLocals(req: Request, activeNav: string, pageTitle: string) {
  const msg = typeof req.query.msg === 'string' ? req.query.msg : '';
  const err = typeof req.query.err === 'string' ? req.query.err : '';
  return {
    appName: process.env.APP_NAME || 'Firefly III',
    activeNav,
    pageTitle,
    currency: primaryCurrency,
    range: store.currentRange,
    presetRanges: getPresetRanges(),
    formatMoney,
    flashMsg: msg,
    flashErr: err,
  };
}

// Health check (mirrors HealthcheckController.php)
webRouter.get('/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok', version: '6.2.0-node', uptime: Math.round(process.uptime()) });
});

// Date range switcher (mirrors HomeController::dateRange)
webRouter.post('/daterange', (req: Request, res: Response) => {
  const { start, end, label, redirect } = req.body || {};
  if (typeof start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(start) && typeof end === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(end)) {
    const startDate = new Date(`${start}T00:00:00Z`);
    const computedLabel =
      typeof label === 'string' && label.trim()
        ? label.trim()
        : start.slice(0, 7) === end.slice(0, 7)
          ? startDate.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
          : `${start} to ${end}`;
    store.currentRange = { start, end, label: computedLabel };
  }
  const safeRedirect = typeof redirect === 'string' && redirect.startsWith('/') && !redirect.startsWith('//') ? redirect : '/';
  res.redirect(safeRedirect);
});

// Dashboard (mirrors HomeController::indexV1)
webRouter.get('/', (req: Request, res: Response) => {
  const { start, end } = store.currentRange;
  const summary = store.getBasicSummary(start, end);
  const c = primaryCurrency.code;

  const assetAccounts = store.listAccounts({ group: 'asset' }).map((acc) => ({
    ...acc,
    balance: store.getAccountBalance(acc.id, end),
    recentTransactions: store.listTransactions({ start, end, accountId: acc.id }).slice(0, 6).map((tx) => ({
      ...tx,
      sourceName: store.getAccount(tx.sourceAccountId)?.name ?? 'Unknown',
      destinationName: store.getAccount(tx.destinationAccountId)?.name ?? 'Unknown',
      budgetName: tx.budgetId ? store.budgets.get(tx.budgetId)?.name ?? '' : '',
      categoryName: tx.categoryId ? store.categories.get(tx.categoryId)?.name ?? '' : '',
    })),
  }));

  const budgets = store.listBudgets().filter((b) => b.active).map((b) => {
    const spent = store.getBudgetSpent(b.id, start, end);
    const pct = b.limitAmount > 0 ? Math.round((spent / b.limitAmount) * 100) : 0;
    return { ...b, spent, left: Number((b.limitAmount - spent).toFixed(2)), pct };
  });

  const bills = store.listBills().filter((b) => b.active).map((b) => ({
    ...b,
    status: store.getBillPeriodStatus(b, start, end),
  }));

  const piggyBanks = store.listPiggyBanks().filter((pb) => pb.active).map((pb) => ({
    ...pb,
    accountName: store.getAccount(pb.accountId)?.name ?? 'Unknown',
    pct: Math.min(100, Math.round((pb.currentAmount / pb.targetAmount) * 100)),
  }));

  const chartData = store.getAccountBalanceSeries(start, end);

  const categoryBreakdown = store
    .listCategories()
    .map((cat) => ({
      ...cat,
      ...store.getCategoryTotals(cat.id, start, end),
    }))
    .filter((cat) => cat.spent > 0)
    .sort((a, b) => b.spent - a.spent);

  res.render('dashboard', {
    ...commonLocals(req, 'dashboard', 'Dashboard'),
    summaryBoxes: {
      balance: summary[`balance-in-${c}`],
      spent: summary[`spent-in-${c}`],
      earned: summary[`earned-in-${c}`],
      billsPaid: summary[`bills-paid-in-${c}`],
      billsUnpaid: summary[`bills-unpaid-in-${c}`],
      leftToSpend: summary[`left-to-spend-in-${c}`],
      netWorth: summary[`net-worth-in-${c}`],
    },
    assetAccounts,
    budgets,
    bills,
    piggyBanks,
    chartData,
    categoryBreakdown,
  });
});

// --- Accounts Pages ---
webRouter.get(['/accounts', '/accounts/:group'], (req: Request, res: Response) => {
  const group = (req.params.group || 'all').toLowerCase();
  const allowedGroups = ['all', 'asset', 'expense', 'revenue', 'liabilities'];
  const activeGroup = allowedGroups.includes(group) ? group : 'all';

  const accounts = store.listAccounts(activeGroup === 'all' ? undefined : { group: activeGroup }).map((acc) => ({
    ...acc,
    balance: store.getAccountBalance(acc.id),
    isLiability: isLiabilityType(acc.type),
    txCount: store.listTransactions({ accountId: acc.id }).length,
  }));

  const totalBalance = accounts.reduce((sum, a) => sum + a.balance, 0);

  res.render('accounts', {
    ...commonLocals(req, `accounts-${activeGroup}`, 'Accounts'),
    activeGroup,
    accounts,
    totalBalance,
    accountTypes: Object.values(AccountTypeEnum),
  });
});

webRouter.post('/accounts/create', (req: Request, res: Response) => {
  const { name, type, iban, accountNumber, openingBalance, includeNetWorth, notes, returnGroup } = req.body || {};
  const back = returnGroup && returnGroup !== 'all' ? `/accounts/${returnGroup}` : '/accounts';
  if (!name || !String(name).trim()) {
    return res.redirect(`${back}?err=${encodeURIComponent('Account name is required.')}`);
  }
  const validTypes = Object.values(AccountTypeEnum);
  const accType = validTypes.includes(type) ? (type as AccountTypeEnum) : AccountTypeEnum.ASSET;
  store.createAccount({
    name: String(name).trim(),
    type: accType,
    iban: typeof iban === 'string' ? iban.trim() : '',
    accountNumber: typeof accountNumber === 'string' ? accountNumber.trim() : '',
    openingBalance: Number(openingBalance) || 0,
    virtualBalance: 0,
    includeNetWorth: includeNetWorth === 'on' || includeNetWorth === 'true',
    active: true,
    order: store.accounts.size + 1,
    notes: typeof notes === 'string' ? notes.trim() : '',
  });
  res.redirect(`${back}?msg=${encodeURIComponent(`Account "${String(name).trim()}" created.`)}`);
});

webRouter.post('/accounts/:id/delete', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const acc = store.getAccount(id);
  store.deleteAccount(id);
  res.redirect(`/accounts?msg=${encodeURIComponent(acc ? `Account "${acc.name}" deleted.` : 'Account deleted.')}`);
});

// --- Transactions Pages ---
webRouter.get(['/transactions', '/transactions/:type'], (req: Request, res: Response) => {
  const typeSlug = (req.params.type || 'all').toLowerCase();
  let filterType: TransactionTypeEnum | undefined;
  if (typeSlug === 'withdrawal' || typeSlug === 'withdrawals') filterType = TransactionTypeEnum.WITHDRAWAL;
  if (typeSlug === 'deposit' || typeSlug === 'deposits') filterType = TransactionTypeEnum.DEPOSIT;
  if (typeSlug === 'transfer' || typeSlug === 'transfers') filterType = TransactionTypeEnum.TRANSFER;

  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const showAllDates = req.query.scope === 'all';
  const accountId = req.query.accountId ? Number(req.query.accountId) : undefined;
  const budgetId = req.query.budgetId ? Number(req.query.budgetId) : undefined;
  const categoryId = req.query.categoryId ? Number(req.query.categoryId) : undefined;

  const transactions = store
    .listTransactions({
      start: showAllDates ? undefined : store.currentRange.start,
      end: showAllDates ? undefined : store.currentRange.end,
      type: filterType,
      accountId,
      budgetId,
      categoryId,
      query: q || undefined,
    })
    .map((tx) => ({
      ...tx,
      sourceName: store.getAccount(tx.sourceAccountId)?.name ?? 'Unknown',
      destinationName: store.getAccount(tx.destinationAccountId)?.name ?? 'Unknown',
      budgetName: tx.budgetId ? store.budgets.get(tx.budgetId)?.name ?? '' : '',
      categoryName: tx.categoryId ? store.categories.get(tx.categoryId)?.name ?? '' : '',
      categoryColor: tx.categoryId ? store.categories.get(tx.categoryId)?.color ?? '#3c8dbc' : '',
      billName: tx.billId ? store.bills.get(tx.billId)?.name ?? '' : '',
    }));

  const sumWithdrawals = transactions
    .filter((t) => t.type === TransactionTypeEnum.WITHDRAWAL)
    .reduce((s, t) => s + t.amount, 0);
  const sumDeposits = transactions
    .filter((t) => t.type === TransactionTypeEnum.DEPOSIT)
    .reduce((s, t) => s + t.amount, 0);

  res.render('transactions', {
    ...commonLocals(req, `transactions-${typeSlug}`, 'Transactions'),
    typeSlug,
    q,
    showAllDates,
    transactions,
    sumWithdrawals,
    sumDeposits,
    allAccounts: store.listAccounts(),
    budgets: store.listBudgets(),
    categories: store.listCategories(),
    bills: store.listBills(),
    todayIso: new Date().toISOString().slice(0, 10),
  });
});

webRouter.post('/transactions/create', (req: Request, res: Response) => {
  const {
    type,
    date,
    description,
    amount,
    sourceAccountId,
    destinationAccountId,
    budgetId,
    categoryId,
    billId,
    tags,
    notes,
  } = req.body || {};

  if (!description || !String(description).trim()) {
    return res.redirect(`/transactions?err=${encodeURIComponent('Description is required.')}`);
  }
  const numericAmount = Math.abs(Number(amount));
  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    return res.redirect(`/transactions?err=${encodeURIComponent('Amount must be greater than zero.')}`);
  }
  const srcId = Number(sourceAccountId);
  const dstId = Number(destinationAccountId);
  if (!srcId || !dstId || srcId === dstId) {
    return res.redirect(`/transactions?err=${encodeURIComponent('Select two different source and destination accounts.')}`);
  }

  const validTypes = Object.values(TransactionTypeEnum);
  const txType = validTypes.includes(type) ? (type as TransactionTypeEnum) : TransactionTypeEnum.WITHDRAWAL;

  store.createTransaction({
    type: txType,
    date: typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : new Date().toISOString().slice(0, 10),
    description: String(description).trim(),
    amount: numericAmount,
    sourceAccountId: srcId,
    destinationAccountId: dstId,
    budgetId: budgetId ? Number(budgetId) : null,
    categoryId: categoryId ? Number(categoryId) : null,
    billId: billId ? Number(billId) : null,
    tags: typeof tags === 'string'
      ? tags.split(',').map((t) => t.trim()).filter(Boolean)
      : [],
    notes: typeof notes === 'string' ? notes.trim() : '',
    reconciled: false,
  });

  res.redirect(`/transactions?msg=${encodeURIComponent(`Transaction "${String(description).trim()}" recorded.`)}`);
});

webRouter.post('/transactions/:id/reconcile', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const tx = store.getTransaction(id);
  if (tx) {
    store.updateTransaction(id, { reconciled: !tx.reconciled });
  }
  res.redirect('/transactions');
});

webRouter.post('/transactions/:id/delete', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  store.deleteTransaction(id);
  res.redirect(`/transactions?msg=${encodeURIComponent('Transaction deleted.')}`);
});

// --- Budgets Page ---
webRouter.get('/budgets', (req: Request, res: Response) => {
  const { start, end } = store.currentRange;
  const budgets = store.listBudgets().map((b) => {
    const spent = store.getBudgetSpent(b.id, start, end);
    const left = Number((b.limitAmount - spent).toFixed(2));
    const pct = b.limitAmount > 0 ? Math.round((spent / b.limitAmount) * 100) : 0;
    return { ...b, spent, left, pct };
  });

  const totalBudgeted = budgets.reduce((s, b) => s + (b.active ? b.limitAmount : 0), 0);
  const totalSpent = budgets.reduce((s, b) => s + b.spent, 0);
  const unbudgetedSpent = store
    .listTransactions({ start, end, type: TransactionTypeEnum.WITHDRAWAL })
    .filter((tx) => tx.budgetId === null)
    .reduce((s, tx) => s + tx.amount, 0);

  res.render('budgets', {
    ...commonLocals(req, 'budgets', 'Budgets'),
    budgets,
    totalBudgeted,
    totalSpent,
    totalLeft: Number((totalBudgeted - totalSpent).toFixed(2)),
    unbudgetedSpent: Number(unbudgetedSpent.toFixed(2)),
  });
});

webRouter.post('/budgets/create', (req: Request, res: Response) => {
  const { name, limitAmount, notes } = req.body || {};
  if (!name || !String(name).trim()) {
    return res.redirect(`/budgets?err=${encodeURIComponent('Budget name is required.')}`);
  }
  store.createBudget({
    name: String(name).trim(),
    limitAmount: Number(limitAmount) || 0,
    active: true,
    order: store.budgets.size + 1,
    notes: typeof notes === 'string' ? notes.trim() : '',
  });
  res.redirect(`/budgets?msg=${encodeURIComponent(`Budget "${String(name).trim()}" created.`)}`);
});

webRouter.post('/budgets/:id/limit', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const limitAmount = Math.max(0, Number(req.body?.limitAmount) || 0);
  store.updateBudget(id, { limitAmount });
  res.redirect(`/budgets?msg=${encodeURIComponent('Budget limit updated.')}`);
});

webRouter.post('/budgets/:id/delete', (req: Request, res: Response) => {
  store.deleteBudget(Number(req.params.id));
  res.redirect(`/budgets?msg=${encodeURIComponent('Budget deleted.')}`);
});

// --- Categories Page ---
webRouter.get('/categories', (req: Request, res: Response) => {
  const { start, end } = store.currentRange;
  const categories = store.listCategories().map((cat) => {
    const totals = store.getCategoryTotals(cat.id, start, end);
    const txCount = store.listTransactions({ start, end, categoryId: cat.id }).length;
    return { ...cat, ...totals, txCount };
  });

  res.render('categories', {
    ...commonLocals(req, 'categories', 'Categories'),
    categories,
  });
});

webRouter.post('/categories/create', (req: Request, res: Response) => {
  const { name, color, notes } = req.body || {};
  if (!name || !String(name).trim()) {
    return res.redirect(`/categories?err=${encodeURIComponent('Category name is required.')}`);
  }
  store.createCategory({
    name: String(name).trim(),
    color: typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#3c8dbc',
    notes: typeof notes === 'string' ? notes.trim() : '',
  });
  res.redirect(`/categories?msg=${encodeURIComponent(`Category "${String(name).trim()}" created.`)}`);
});

webRouter.post('/categories/:id/delete', (req: Request, res: Response) => {
  store.deleteCategory(Number(req.params.id));
  res.redirect(`/categories?msg=${encodeURIComponent('Category deleted.')}`);
});

// --- Piggy Banks Page ---
webRouter.get('/piggy-banks', (req: Request, res: Response) => {
  const piggyBanks = store.listPiggyBanks().map((pb) => {
    const pct = Math.min(100, Math.round((pb.currentAmount / pb.targetAmount) * 100));
    const leftToSave = Math.max(0, Number((pb.targetAmount - pb.currentAmount).toFixed(2)));
    return {
      ...pb,
      accountName: store.getAccount(pb.accountId)?.name ?? 'Unknown',
      pct,
      leftToSave,
    };
  });

  const totalSaved = piggyBanks.reduce((s, p) => s + p.currentAmount, 0);
  const totalTarget = piggyBanks.reduce((s, p) => s + p.targetAmount, 0);

  res.render('piggy-banks', {
    ...commonLocals(req, 'piggy-banks', 'Piggy Banks'),
    piggyBanks,
    totalSaved,
    totalTarget,
    assetAccounts: store.listAccounts({ group: 'asset' }),
  });
});

webRouter.post('/piggy-banks/create', (req: Request, res: Response) => {
  const { name, accountId, targetAmount, currentAmount, targetDate, notes } = req.body || {};
  if (!name || !String(name).trim()) {
    return res.redirect(`/piggy-banks?err=${encodeURIComponent('Piggy bank name is required.')}`);
  }
  store.createPiggyBank({
    name: String(name).trim(),
    accountId: Number(accountId) || store.listAccounts({ group: 'asset' })[0]?.id || 1,
    targetAmount: Math.max(1, Number(targetAmount) || 100),
    currentAmount: Math.max(0, Number(currentAmount) || 0),
    startDate: new Date().toISOString().slice(0, 10),
    targetDate: typeof targetDate === 'string' ? targetDate : '',
    active: true,
    notes: typeof notes === 'string' ? notes.trim() : '',
  });
  res.redirect(`/piggy-banks?msg=${encodeURIComponent(`Piggy bank "${String(name).trim()}" created.`)}`);
});

webRouter.post('/piggy-banks/:id/adjust', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const amount = Math.abs(Number(req.body?.amount) || 0);
  const direction = req.body?.direction === 'remove' ? -1 : 1;
  if (amount > 0) {
    store.adjustPiggyBankAmount(id, amount * direction);
  }
  res.redirect(`/piggy-banks?msg=${encodeURIComponent(direction > 0 ? 'Added money to piggy bank.' : 'Removed money from piggy bank.')}`);
});

webRouter.post('/piggy-banks/:id/delete', (req: Request, res: Response) => {
  store.deletePiggyBank(Number(req.params.id));
  res.redirect(`/piggy-banks?msg=${encodeURIComponent('Piggy bank deleted.')}`);
});

// --- Bills / Subscriptions Page ---
webRouter.get('/bills', (req: Request, res: Response) => {
  const { start, end } = store.currentRange;
  const bills = store.listBills().map((b) => ({
    ...b,
    status: store.getBillPeriodStatus(b, start, end),
  }));

  const totalPaid = bills.filter((b) => b.status.paid).reduce((s, b) => s + b.status.paidAmount, 0);
  const totalUnpaid = bills.filter((b) => b.active && !b.status.paid).reduce((s, b) => s + b.status.expectedAvg, 0);

  res.render('bills', {
    ...commonLocals(req, 'bills', 'Subscriptions & Bills'),
    bills,
    totalPaid,
    totalUnpaid,
    todayIso: new Date().toISOString().slice(0, 10),
  });
});

webRouter.post('/bills/create', (req: Request, res: Response) => {
  const { name, match, amountMin, amountMax, date, repeatFreq, notes } = req.body || {};
  if (!name || !String(name).trim()) {
    return res.redirect(`/bills?err=${encodeURIComponent('Subscription name is required.')}`);
  }
  store.createBill({
    name: String(name).trim(),
    match: typeof match === 'string' && match.trim() ? match.trim() : String(name).trim().toLowerCase(),
    amountMin: Number(amountMin) || 0,
    amountMax: Number(amountMax) || Number(amountMin) || 0,
    date: typeof date === 'string' && date ? date : new Date().toISOString().slice(0, 10),
    repeatFreq: (repeatFreq || 'monthly') as RepeatFreq,
    active: true,
    notes: typeof notes === 'string' ? notes.trim() : '',
  });
  res.redirect(`/bills?msg=${encodeURIComponent(`Subscription "${String(name).trim()}" created.`)}`);
});

webRouter.post('/bills/:id/delete', (req: Request, res: Response) => {
  store.deleteBill(Number(req.params.id));
  res.redirect(`/bills?msg=${encodeURIComponent('Subscription deleted.')}`);
});
