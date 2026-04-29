const Transaction = require('../models/Transaction');

function parseTransactionBody(body) {
  const { type, transactionKind, amount, category, date, description } = body;
  if (!type || !['income', 'expense'].includes(type)) {
    return { error: 'type must be income or expense' };
  }
  const normalizedKind = String(transactionKind || 'one_time').trim().toLowerCase();
  if (!['recurring', 'one_time'].includes(normalizedKind)) {
    return { error: 'transactionKind must be recurring or one_time' };
  }
  if (amount === undefined || amount === null || Number(amount) < 0 || Number.isNaN(Number(amount))) {
    return { error: 'amount must be a non-negative number' };
  }
  if (!category || String(category).trim() === '') {
    return { error: 'category is required' };
  }
  if (!date) {
    return { error: 'date is required' };
  }
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) {
    return { error: 'invalid date' };
  }
  return {
    data: {
      type,
      transactionKind: normalizedKind,
      amount: Number(amount),
      category: String(category).trim(),
      date: d,
      description: description != null ? String(description).trim() : '',
    },
  };
}

async function list(req, res, next) {
  try {
    const items = await Transaction.find({ user: req.user._id }).sort({ date: -1 });
    res.json(items);
  } catch (err) {
    next(err);
  }
}

async function summary(req, res, next) {
  try {
    const items = await Transaction.find({ user: req.user._id });
    let totalIncome = 0;
    let totalExpense = 0;
    const byMonth = {};
    for (const t of items) {
      if (t.type === 'income') totalIncome += t.amount;
      else totalExpense += t.amount;
      const key = `${t.date.getFullYear()}-${String(t.date.getMonth() + 1).padStart(2, '0')}`;
      if (!byMonth[key]) {
        byMonth[key] = { month: key, income: 0, expense: 0 };
      }
      if (t.type === 'income') byMonth[key].income += t.amount;
      else byMonth[key].expense += t.amount;
    }
    const monthly = Object.values(byMonth).sort((a, b) => a.month.localeCompare(b.month));
    res.json({
      totalIncome,
      totalExpense,
      netSavings: totalIncome - totalExpense,
      monthly,
    });
  } catch (err) {
    next(err);
  }
}

async function getOne(req, res, next) {
  try {
    const doc = await Transaction.findOne({ _id: req.params.id, user: req.user._id });
    if (!doc) {
      return res.status(404).json({ message: 'Transaction not found' });
    }
    res.json(doc);
  } catch (err) {
    next(err);
  }
}

async function create(req, res, next) {
  try {
    const parsed = parseTransactionBody(req.body);
    if (parsed.error) {
      return res.status(400).json({ message: parsed.error });
    }
    const doc = await Transaction.create({
      ...parsed.data,
      user: req.user._id,
    });
    res.status(201).json(doc);
  } catch (err) {
    next(err);
  }
}

async function update(req, res, next) {
  try {
    const parsed = parseTransactionBody(req.body);
    if (parsed.error) {
      return res.status(400).json({ message: parsed.error });
    }
    const doc = await Transaction.findOneAndUpdate(
      { _id: req.params.id, user: req.user._id },
      { $set: parsed.data },
      { new: true, runValidators: true }
    );
    if (!doc) {
      return res.status(404).json({ message: 'Transaction not found' });
    }
    res.json(doc);
  } catch (err) {
    next(err);
  }
}

async function remove(req, res, next) {
  try {
    const doc = await Transaction.findOneAndDelete({ _id: req.params.id, user: req.user._id });
    if (!doc) {
      return res.status(404).json({ message: 'Transaction not found' });
    }
    res.json({ message: 'Transaction removed', id: doc._id });
  } catch (err) {
    next(err);
  }
}

async function bulkCreate(req, res, next) {
  try {
    if (!Array.isArray(req.body)) {
      return res.status(400).json({ message: 'Request body must be an array of transactions' });
    }
    const validTransactions = [];
    const errors = [];
    for (let i = 0; i < req.body.length; i++) {
      const parsed = parseTransactionBody(req.body[i]);
      if (parsed.error) {
        errors.push({ index: i, error: parsed.error });
      } else {
        validTransactions.push({
          ...parsed.data,
          user: req.user._id,
        });
      }
    }
    if (validTransactions.length > 0) {
      await Transaction.insertMany(validTransactions);
    }
    res.status(201).json({
      message: `Successfully added ${validTransactions.length} transactions.`,
      errors: errors.length > 0 ? errors : undefined,
    });
  } catch (err) {
    next(err);
  }
}

module.exports = { list, summary, getOne, create, update, remove, bulkCreate };
