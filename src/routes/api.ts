import { Router, Request, Response } from 'express';
import { primaryCurrency, store } from '../store.js';
import { AccountTypeEnum, RepeatFreq, TransactionTypeEnum } from '../types.js';

export const apiRouter = Router();

function getDateRangeFromQuery(req: Request): { start: string; end: string } {
  const start = typeof req.query.start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.start)
    ? req.query.start
    : store.currentRange.start;
  const end = typeof req.query.end === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.end)
    ? req.query.end
    : store.currentRange.end;
  return { start, end };
}

// System About
apiRouter.get('/about', (_req: Request, res: Response) => {
  res.json({
    data: {
      version: '6.2.0-node',
      api_version: '2.1.0',
      runtime: `Node.js ${process.version}`,
      storage: 'in-memory',
      currency: primaryCurrency.code,
    },
  });
});

// Basic Summary (mirrors Firefly III /api/v1/summary/basic)
apiRouter.get('/summary/basic', (req: Request, res: Response) => {
  const { start, end } = getDateRangeFromQuery(req);
  res.json(store.getBasicSummary(start, end));
});

// Chart data for dashboard
apiRouter.get('/chart/account/overview', (req: Request, res: Response) => {
  const { start, end } = getDateRangeFromQuery(req);
  res.json(store.getAccountBalanceSeries(start, end));
});

// --- Accounts CRUD ---
apiRouter.get('/accounts', (req: Request, res: Response) => {
  const group = typeof req.query.type === 'string' ? req.query.type : undefined;
  const accounts = store.listAccounts(group ? { group } : undefined).map((acc) => ({
    ...acc,
    currentBalance: store.getAccountBalance(acc.id),
  }));
  res.json({ data: accounts });
});

apiRouter.get('/accounts/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const acc = store.getAccount(id);
  if (!acc) return res.status(404).json({ error: 'Account not found' });
  res.json({ data: { ...acc, currentBalance: store.getAccountBalance(acc.id) } });
});

apiRouter.post('/accounts', (req: Request, res: Response) => {
  const { name, type, iban, accountNumber, openingBalance, virtualBalance, includeNetWorth, active, notes } = req.body || {};
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(422).json({ error: 'Account name is required' });
  }
  const validTypes = Object.values(AccountTypeEnum);
  const accountType = validTypes.includes(type) ? (type as AccountTypeEnum) : AccountTypeEnum.ASSET;
  const created = store.createAccount({
    name: name.trim(),
    type: accountType,
    iban: typeof iban === 'string' ? iban.trim() : '',
    accountNumber: typeof accountNumber === 'string' ? accountNumber.trim() : '',
    openingBalance: Number(openingBalance) || 0,
    virtualBalance: Number(virtualBalance) || 0,
    includeNetWorth: includeNetWorth !== false,
    active: active !== false,
    order: store.accounts.size + 1,
    notes: typeof notes === 'string' ? notes.trim() : '',
  });
  res.status(201).json({ data: { ...created, currentBalance: store.getAccountBalance(created.id) } });
});

apiRouter.put('/accounts/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const updated = store.updateAccount(id, req.body || {});
  if (!updated) return res.status(404).json({ error: 'Account not found' });
  res.json({ data: { ...updated, currentBalance: store.getAccountBalance(updated.id) } });
});

apiRouter.delete('/accounts/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!store.deleteAccount(id)) return res.status(404).json({ error: 'Account not found' });
  res.status(204).send();
});

// --- Transactions CRUD ---
apiRouter.get('/transactions', (req: Request, res: Response) => {
  const start = typeof req.query.start === 'string' ? req.query.start : undefined;
  const end = typeof req.query.end === 'string' ? req.query.end : undefined;
  const query = typeof req.query.query === 'string' ? req.query.query : undefined;
  const typeParam = typeof req.query.type === 'string' ? req.query.type.toLowerCase() : undefined;
  let type: TransactionTypeEnum | undefined;
  if (typeParam === 'withdrawal' || typeParam === 'withdrawals') type = TransactionTypeEnum.WITHDRAWAL;
  if (typeParam === 'deposit' || typeParam === 'deposits') type = TransactionTypeEnum.DEPOSIT;
  if (typeParam === 'transfer' || typeParam === 'transfers') type = TransactionTypeEnum.TRANSFER;

  const data = store.listTransactions({ start, end, type, query }).map((tx) => ({
    ...tx,
    sourceAccountName: store.getAccount(tx.sourceAccountId)?.name ?? 'Unknown',
    destinationAccountName: store.getAccount(tx.destinationAccountId)?.name ?? 'Unknown',
    budgetName: tx.budgetId ? store.budgets.get(tx.budgetId)?.name ?? null : null,
    categoryName: tx.categoryId ? store.categories.get(tx.categoryId)?.name ?? null : null,
  }));
  res.json({ data });
});

apiRouter.post('/transactions', (req: Request, res: Response) => {
  const body = req.body || {};
  if (!body.description || !String(body.description).trim()) {
    return res.status(422).json({ error: 'Description is required' });
  }
  const amount = Math.abs(Number(body.amount));
  if (!Number.isFinite(amount) || amount <= 0) {
    return res.status(422).json({ error: 'Amount must be greater than zero' });
  }
  const validTypes = Object.values(TransactionTypeEnum);
  const type = validTypes.includes(body.type) ? (body.type as TransactionTypeEnum) : TransactionTypeEnum.WITHDRAWAL;
  const created = store.createTransaction({
    type,
    date: typeof body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date)
      ? body.date
      : new Date().toISOString().slice(0, 10),
    description: String(body.description).trim(),
    amount,
    sourceAccountId: Number(body.sourceAccountId),
    destinationAccountId: Number(body.destinationAccountId),
    budgetId: body.budgetId ? Number(body.budgetId) : null,
    categoryId: body.categoryId ? Number(body.categoryId) : null,
    billId: body.billId ? Number(body.billId) : null,
    tags: Array.isArray(body.tags) ? body.tags.map(String) : [],
    notes: typeof body.notes === 'string' ? body.notes.trim() : '',
    reconciled: Boolean(body.reconciled),
  });
  res.status(201).json({ data: created });
});

apiRouter.delete('/transactions/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!store.deleteTransaction(id)) return res.status(404).json({ error: 'Transaction not found' });
  res.status(204).send();
});

// --- Budgets CRUD ---
apiRouter.get('/budgets', (req: Request, res: Response) => {
  const { start, end } = getDateRangeFromQuery(req);
  const data = store.listBudgets().map((b) => {
    const spent = store.getBudgetSpent(b.id, start, end);
    return { ...b, spent, remaining: Number((b.limitAmount - spent).toFixed(2)) };
  });
  res.json({ data });
});

apiRouter.post('/budgets', (req: Request, res: Response) => {
  const { name, limitAmount, active, notes } = req.body || {};
  if (!name || !String(name).trim()) return res.status(422).json({ error: 'Budget name is required' });
  const created = store.createBudget({
    name: String(name).trim(),
    limitAmount: Number(limitAmount) || 0,
    active: active !== false,
    order: store.budgets.size + 1,
    notes: typeof notes === 'string' ? notes.trim() : '',
  });
  res.status(201).json({ data: created });
});

apiRouter.delete('/budgets/:id', (req: Request, res: Response) => {
  if (!store.deleteBudget(Number(req.params.id))) return res.status(404).json({ error: 'Budget not found' });
  res.status(204).send();
});

// --- Categories CRUD ---
apiRouter.get('/categories', (req: Request, res: Response) => {
  const { start, end } = getDateRangeFromQuery(req);
  const data = store.listCategories().map((c) => ({
    ...c,
    ...store.getCategoryTotals(c.id, start, end),
  }));
  res.json({ data });
});

apiRouter.post('/categories', (req: Request, res: Response) => {
  const { name, color, notes } = req.body || {};
  if (!name || !String(name).trim()) return res.status(422).json({ error: 'Category name is required' });
  const created = store.createCategory({
    name: String(name).trim(),
    color: typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#3c8dbc',
    notes: typeof notes === 'string' ? notes.trim() : '',
  });
  res.status(201).json({ data: created });
});

apiRouter.delete('/categories/:id', (req: Request, res: Response) => {
  if (!store.deleteCategory(Number(req.params.id))) return res.status(404).json({ error: 'Category not found' });
  res.status(204).send();
});

// --- Piggy Banks CRUD ---
apiRouter.get('/piggy-banks', (_req: Request, res: Response) => {
  const data = store.listPiggyBanks().map((pb) => ({
    ...pb,
    accountName: store.getAccount(pb.accountId)?.name ?? 'Unknown',
    percentage: Math.min(100, Math.round((pb.currentAmount / pb.targetAmount) * 100)),
  }));
  res.json({ data });
});

apiRouter.post('/piggy-banks', (req: Request, res: Response) => {
  const { name, accountId, targetAmount, currentAmount, startDate, targetDate, notes } = req.body || {};
  if (!name || !String(name).trim()) return res.status(422).json({ error: 'Piggy bank name is required' });
  const created = store.createPiggyBank({
    name: String(name).trim(),
    accountId: Number(accountId) || store.listAccounts({ group: 'asset' })[0]?.id || 1,
    targetAmount: Number(targetAmount) || 100,
    currentAmount: Number(currentAmount) || 0,
    startDate: typeof startDate === 'string' && startDate ? startDate : new Date().toISOString().slice(0, 10),
    targetDate: typeof targetDate === 'string' ? targetDate : '',
    active: true,
    notes: typeof notes === 'string' ? notes.trim() : '',
  });
  res.status(201).json({ data: created });
});

apiRouter.delete('/piggy-banks/:id', (req: Request, res: Response) => {
  if (!store.deletePiggyBank(Number(req.params.id))) return res.status(404).json({ error: 'Piggy bank not found' });
  res.status(204).send();
});

// --- Bills / Subscriptions CRUD ---
apiRouter.get('/bills', (req: Request, res: Response) => {
  const { start, end } = getDateRangeFromQuery(req);
  const data = store.listBills().map((b) => ({
    ...b,
    status: store.getBillPeriodStatus(b, start, end),
  }));
  res.json({ data });
});

apiRouter.post('/bills', (req: Request, res: Response) => {
  const { name, match, amountMin, amountMax, date, repeatFreq, active, notes } = req.body || {};
  if (!name || !String(name).trim()) return res.status(422).json({ error: 'Bill name is required' });
  const created = store.createBill({
    name: String(name).trim(),
    match: typeof match === 'string' ? match.trim() : String(name).trim().toLowerCase(),
    amountMin: Number(amountMin) || 0,
    amountMax: Number(amountMax) || Number(amountMin) || 0,
    date: typeof date === 'string' && date ? date : new Date().toISOString().slice(0, 10),
    repeatFreq: (repeatFreq || 'monthly') as RepeatFreq,
    active: active !== false,
    notes: typeof notes === 'string' ? notes.trim() : '',
  });
  res.status(201).json({ data: created });
});

apiRouter.delete('/bills/:id', (req: Request, res: Response) => {
  if (!store.deleteBill(Number(req.params.id))) return res.status(404).json({ error: 'Bill not found' });
  res.status(204).send();
});

// --- Unmigrated Firefly III API v1 endpoints (501 stubs) ---
const unmigratedPrefixes = [
  '/rules',
  '/rule-groups',
  '/recurrences',
  '/webhooks',
  '/attachments',
  '/object-groups',
  '/links',
  '/link-types',
  '/currency-exchange-rates',
  '/currencies',
  '/insight',
  '/data',
  '/cron',
  '/preferences',
  '/user-groups',
  '/autocomplete',
  '/search',
];

for (const prefix of unmigratedPrefixes) {
  apiRouter.all([prefix, `${prefix}/*`], (req: Request, res: Response) => {
    res.status(501).json({
      error: 'Not yet migrated',
      endpoint: req.originalUrl,
    });
  });
}
