-- Conversational Data Analyst — banking sample schema
-- Four related tables covering customers/branches, onboarding, and transactions.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS branches (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  region TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY,
  customer_number TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  segment TEXT NOT NULL CHECK (segment IN ('Retail', 'SME', 'Corporate')),
  branch_id INTEGER NOT NULL REFERENCES branches (id),
  onboarded_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('Active', 'Dormant', 'Closed'))
);

CREATE TABLE IF NOT EXISTS onboarding_applications (
  id INTEGER PRIMARY KEY,
  application_number TEXT NOT NULL UNIQUE,
  applicant_name TEXT NOT NULL,
  segment TEXT NOT NULL CHECK (segment IN ('Retail', 'SME', 'Corporate')),
  branch_id INTEGER NOT NULL REFERENCES branches (id),
  submitted_at TEXT NOT NULL,
  decided_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('approved', 'rejected', 'pending')),
  rejection_reason TEXT
);

CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY,
  transaction_ref TEXT NOT NULL UNIQUE,
  customer_id INTEGER NOT NULL REFERENCES customers (id),
  branch_id INTEGER NOT NULL REFERENCES branches (id),
  amount REAL NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  txn_type TEXT NOT NULL CHECK (txn_type IN ('credit', 'debit', 'transfer')),
  channel TEXT NOT NULL CHECK (channel IN ('branch', 'mobile', 'online', 'atm')),
  occurred_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_customers_segment ON customers (segment);
CREATE INDEX IF NOT EXISTS idx_customers_branch ON customers (branch_id);
CREATE INDEX IF NOT EXISTS idx_customers_status ON customers (status);

CREATE INDEX IF NOT EXISTS idx_onboarding_submitted ON onboarding_applications (submitted_at);
CREATE INDEX IF NOT EXISTS idx_onboarding_segment ON onboarding_applications (segment);
CREATE INDEX IF NOT EXISTS idx_onboarding_branch ON onboarding_applications (branch_id);
CREATE INDEX IF NOT EXISTS idx_onboarding_status ON onboarding_applications (status);
CREATE INDEX IF NOT EXISTS idx_onboarding_segment_submitted ON onboarding_applications (segment, submitted_at);
CREATE INDEX IF NOT EXISTS idx_onboarding_branch_status ON onboarding_applications (branch_id, status);

CREATE INDEX IF NOT EXISTS idx_txn_customer ON transactions (customer_id);
CREATE INDEX IF NOT EXISTS idx_txn_branch ON transactions (branch_id);
CREATE INDEX IF NOT EXISTS idx_txn_occurred ON transactions (occurred_at);
CREATE INDEX IF NOT EXISTS idx_txn_channel ON transactions (channel);
CREATE INDEX IF NOT EXISTS idx_txn_customer_amount ON transactions (customer_id, amount);
