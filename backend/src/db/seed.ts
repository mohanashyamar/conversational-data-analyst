import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { config } from '../config.js';

type Segment = 'Retail' | 'SME' | 'Corporate';
type AppStatus = 'approved' | 'rejected' | 'pending';
type Channel = 'branch' | 'mobile' | 'online' | 'atm';
type TxnType = 'credit' | 'debit' | 'transfer';

interface BranchSeed {
  code: string;
  name: string;
  city: string;
  region: string;
  rejectionBias: number;
  volumeWeight: number;
}

const BRANCHES: BranchSeed[] = [
  {
    code: 'MUM-FOR',
    name: 'Mumbai Fort',
    city: 'Mumbai',
    region: 'West',
    rejectionBias: 0.08,
    volumeWeight: 1.35,
  },
  {
    code: 'MUM-AND',
    name: 'Mumbai Andheri',
    city: 'Mumbai',
    region: 'West',
    rejectionBias: 0.12,
    volumeWeight: 1.2,
  },
  {
    code: 'DEL-CP',
    name: 'Delhi Connaught Place',
    city: 'Delhi',
    region: 'North',
    rejectionBias: 0.11,
    volumeWeight: 1.25,
  },
  {
    code: 'BLR-MGR',
    name: 'Bengaluru MG Road',
    city: 'Bengaluru',
    region: 'South',
    rejectionBias: 0.09,
    volumeWeight: 1.3,
  },
  {
    code: 'HYD-BAN',
    name: 'Hyderabad Banjara Hills',
    city: 'Hyderabad',
    region: 'South',
    rejectionBias: 0.14,
    volumeWeight: 1.05,
  },
  {
    code: 'CHE-TNG',
    name: 'Chennai T Nagar',
    city: 'Chennai',
    region: 'South',
    rejectionBias: 0.13,
    volumeWeight: 1.0,
  },
  {
    code: 'PUN-FCR',
    name: 'Pune FC Road',
    city: 'Pune',
    region: 'West',
    rejectionBias: 0.16,
    volumeWeight: 0.95,
  },
  {
    code: 'KOL-PAR',
    name: 'Kolkata Park Street',
    city: 'Kolkata',
    region: 'East',
    rejectionBias: 0.18,
    volumeWeight: 0.85,
  },
  {
    code: 'AMD-CGR',
    name: 'Ahmedabad CG Road',
    city: 'Ahmedabad',
    region: 'West',
    rejectionBias: 0.21,
    volumeWeight: 0.8,
  },
  {
    code: 'JAI-MIR',
    name: 'Jaipur MI Road',
    city: 'Jaipur',
    region: 'North',
    rejectionBias: 0.27,
    volumeWeight: 0.7,
  },
];

const FIRST_NAMES = [
  'Aarav',
  'Vivaan',
  'Aditya',
  'Vihaan',
  'Arjun',
  'Sai',
  'Reyansh',
  'Ayaan',
  'Krishna',
  'Ishaan',
  'Ananya',
  'Aadhya',
  'Diya',
  'Myra',
  'Sara',
  'Ira',
  'Anika',
  'Navya',
  'Kiara',
  'Pari',
  'Rohan',
  'Kabir',
  'Dev',
  'Neil',
  'Rahul',
  'Priya',
  'Neha',
  'Meera',
  'Kavya',
  'Sneha',
  'Farhan',
  'Zara',
  'Imran',
  'Aisha',
  'Nikhil',
  'Pooja',
  'Suresh',
  'Lakshmi',
  'Vikram',
  'Deepa',
];

const LAST_NAMES = [
  'Sharma',
  'Patel',
  'Reddy',
  'Iyer',
  'Nair',
  'Khan',
  'Singh',
  'Gupta',
  'Mehta',
  'Joshi',
  'Das',
  'Banerjee',
  'Kulkarni',
  'Pillai',
  'Chopra',
  'Malhotra',
  'Verma',
  'Rao',
  'Desai',
  'Kapoor',
];

const SME_NAMES = [
  'Lotus Textiles',
  'Nimbus Logistics',
  'Saffron Foods',
  'Peak Analytics',
  'Orbit Packaging',
  'Cedar Clinics',
  'Harbor Marine',
  'Indigo Studios',
  'Maple Interiors',
  'Zenith Tools',
  'Coral Exports',
  'Apex Auto Parts',
  'Riverstone Hotels',
  'BrightPath Tutors',
  'Kite Renewables',
];

const CORP_NAMES = [
  'Northstar Steel Ltd',
  'Helios Power Corp',
  'Vanguard Ports Ltd',
  'Summit Pharma Ltd',
  'Trident Shipping Ltd',
  'Aether Telecom Ltd',
  'Pinnacle Infra Ltd',
  'Cascade Chemicals Ltd',
];

const REJECTION_REASONS = [
  'Incomplete KYC',
  'Insufficient documents',
  'Failed identity verification',
  'Credit policy decline',
  'Duplicate application',
  'Address mismatch',
];

const CHANNELS: Channel[] = ['branch', 'mobile', 'online', 'atm'];
const TXN_TYPES: TxnType[] = ['credit', 'debit', 'transfer'];

/** Deterministic PRNG so seed output is stable across machines. */
function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, items: readonly T[]): T {
  const item = items[Math.floor(rng() * items.length)];
  if (item === undefined) {
    throw new Error('Cannot pick from an empty list');
  }
  return item;
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

function isoDate(year: number, month: number, day: number): string {
  return `${year}-${pad(month, 2)}-${pad(day, 2)}`;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function monthSeasonality(month: number): number {
  // Indian FY effects: March close and festive Oct-Nov lift volumes.
  const factors = [0.92, 0.88, 1.28, 1.05, 0.98, 0.94, 0.97, 1.02, 1.08, 1.22, 1.18, 1.1];
  return factors[month - 1] ?? 1;
}

function pickSegment(rng: () => number): Segment {
  const roll = rng();
  if (roll < 0.62) return 'Retail';
  if (roll < 0.88) return 'SME';
  return 'Corporate';
}

function applicantName(rng: () => number, segment: Segment): string {
  if (segment === 'Corporate') return pick(rng, CORP_NAMES);
  if (segment === 'SME') return `${pick(rng, SME_NAMES)} ${pick(rng, ['Pvt Ltd', 'LLP', '& Co'])}`;
  return `${pick(rng, FIRST_NAMES)} ${pick(rng, LAST_NAMES)}`;
}

function pickBranchIndex(rng: () => number): number {
  const total = BRANCHES.reduce((sum, branch) => sum + branch.volumeWeight, 0);
  let ticket = rng() * total;
  for (let i = 0; i < BRANCHES.length; i += 1) {
    const branch = BRANCHES[i];
    if (!branch) continue;
    ticket -= branch.volumeWeight;
    if (ticket <= 0) return i;
  }
  return BRANCHES.length - 1;
}

function amountForSegment(rng: () => number, segment: Segment): number {
  if (segment === 'Corporate') return Math.round(80_000 + rng() * 920_000);
  if (segment === 'SME') return Math.round(8_000 + rng() * 92_000);
  return Math.round(250 + rng() * 24_750);
}

function main(): void {
  const rng = mulberry32(20270101);
  fs.mkdirSync(path.dirname(config.databasePath), { recursive: true });
  if (fs.existsSync(config.databasePath)) {
    fs.unlinkSync(config.databasePath);
  }

  const db = new Database(config.databasePath);
  db.pragma('foreign_keys = ON');
  db.pragma('journal_mode = WAL');
  db.exec(fs.readFileSync(config.schemaPath, 'utf8'));

  const insertBranch = db.prepare(
    `INSERT INTO branches (id, code, name, city, region) VALUES (@id, @code, @name, @city, @region)`,
  );
  const insertCustomer = db.prepare(
    `INSERT INTO customers (id, customer_number, full_name, segment, branch_id, onboarded_at, status)
     VALUES (@id, @customer_number, @full_name, @segment, @branch_id, @onboarded_at, @status)`,
  );
  const insertApplication = db.prepare(
    `INSERT INTO onboarding_applications
      (id, application_number, applicant_name, segment, branch_id, submitted_at, decided_at, status, rejection_reason)
     VALUES (@id, @application_number, @applicant_name, @segment, @branch_id, @submitted_at, @decided_at, @status, @rejection_reason)`,
  );
  const insertTxn = db.prepare(
    `INSERT INTO transactions
      (id, transaction_ref, customer_id, branch_id, amount, currency, txn_type, channel, occurred_at)
     VALUES (@id, @transaction_ref, @customer_id, @branch_id, @amount, 'INR', @txn_type, @channel, @occurred_at)`,
  );

  const seedAll = db.transaction(() => {
    BRANCHES.forEach((branch, index) => {
      insertBranch.run({
        id: index + 1,
        code: branch.code,
        name: branch.name,
        city: branch.city,
        region: branch.region,
      });
    });

    const months: Array<{ year: number; month: number }> = [];
    for (let year = 2025; year <= 2026; year += 1) {
      for (let month = 1; month <= 12; month += 1) {
        months.push({ year, month });
      }
    }

    let applicationId = 1;
    let customerId = 1;
    const customers: Array<{
      id: number;
      segment: Segment;
      branchId: number;
      onboardedAt: string;
    }> = [];

    for (const { year, month } of months) {
      const monthlyBase = Math.round(78 * monthSeasonality(month));
      for (let n = 0; n < monthlyBase; n += 1) {
        const branchIndex = pickBranchIndex(rng);
        const branch = BRANCHES[branchIndex];
        if (!branch) continue;
        const segment = pickSegment(rng);
        const day = 1 + Math.floor(rng() * daysInMonth(year, month));
        const submittedAt = isoDate(year, month, day);
        const pendingChance = year === 2026 && month === 12 ? 0.22 : 0.07;
        const roll = rng();
        let status: AppStatus;
        if (roll < pendingChance) {
          status = 'pending';
        } else if (
          rng() <
          branch.rejectionBias +
            (segment === 'SME' ? 0.03 : 0) +
            (segment === 'Corporate' ? 0.05 : 0)
        ) {
          status = 'rejected';
        } else {
          status = 'approved';
        }

        const rawDecided =
          status === 'pending' ? null : addDays(submittedAt, 1 + Math.floor(rng() * 12));
        const decidedAt = rawDecided && rawDecided > '2026-12-31' ? '2026-12-31' : rawDecided;
        const rejectionReason = status === 'rejected' ? pick(rng, REJECTION_REASONS) : null;
        const name = applicantName(rng, segment);

        insertApplication.run({
          id: applicationId,
          application_number: `APP-${year}${pad(month, 2)}-${pad(applicationId, 5)}`,
          applicant_name: name,
          segment,
          branch_id: branchIndex + 1,
          submitted_at: submittedAt,
          decided_at: decidedAt,
          status,
          rejection_reason: rejectionReason,
        });

        if (status === 'approved') {
          const statusRoll = rng();
          const customerStatus =
            statusRoll < 0.86 ? 'Active' : statusRoll < 0.96 ? 'Dormant' : 'Closed';
          insertCustomer.run({
            id: customerId,
            customer_number: `CUST-${pad(customerId, 6)}`,
            full_name: name,
            segment,
            branch_id: branchIndex + 1,
            onboarded_at: decidedAt ?? submittedAt,
            status: customerStatus,
          });
          customers.push({
            id: customerId,
            segment,
            branchId: branchIndex + 1,
            onboardedAt: decidedAt ?? submittedAt,
          });
          customerId += 1;
        }

        applicationId += 1;
      }
    }

    let txnId = 1;
    for (const customer of customers) {
      const activity =
        customer.segment === 'Corporate'
          ? 28 + Math.floor(rng() * 22)
          : customer.segment === 'SME'
            ? 16 + Math.floor(rng() * 14)
            : 8 + Math.floor(rng() * 10);
      // A handful of high-value relationships so "top five customers" is meaningful.
      const whale = customer.id <= 8 || (customer.segment === 'Corporate' && rng() < 0.18);
      for (let i = 0; i < activity; i += 1) {
        const monthOffset = Math.floor(rng() * 24);
        const year = monthOffset < 12 ? 2025 : 2026;
        const month = (monthOffset % 12) + 1;
        const day = 1 + Math.floor(rng() * daysInMonth(year, month));
        const occurredAt = isoDate(year, month, day);
        if (occurredAt < customer.onboardedAt) continue;
        const base = amountForSegment(rng, customer.segment);
        const amount = whale ? Math.round(base * (2.4 + rng() * 2.2)) : base;
        insertTxn.run({
          id: txnId,
          transaction_ref: `TXN-${pad(txnId, 7)}`,
          customer_id: customer.id,
          branch_id: customer.branchId,
          amount,
          txn_type: pick(rng, TXN_TYPES),
          channel: pick(rng, CHANNELS),
          occurred_at: occurredAt,
        });
        txnId += 1;
      }
    }
  });

  seedAll();

  const counts = {
    branches: db.prepare('SELECT COUNT(*) AS n FROM branches').get() as { n: number },
    customers: db.prepare('SELECT COUNT(*) AS n FROM customers').get() as { n: number },
    applications: db.prepare('SELECT COUNT(*) AS n FROM onboarding_applications').get() as {
      n: number;
    },
    transactions: db.prepare('SELECT COUNT(*) AS n FROM transactions').get() as { n: number },
  };

  db.close();

  console.log(`Seeded ${config.databasePath}`);
  console.log(
    `  branches=${counts.branches.n} customers=${counts.customers.n} applications=${counts.applications.n} transactions=${counts.transactions.n}`,
  );
}

main();
