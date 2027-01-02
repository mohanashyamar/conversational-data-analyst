export const BRANCH_CATALOG = [
  { name: 'Mumbai Fort', aliases: ['mumbai fort', 'fort'] },
  { name: 'Mumbai Andheri', aliases: ['mumbai andheri', 'andheri'] },
  { name: 'Delhi Connaught Place', aliases: ['delhi connaught place', 'connaught', 'delhi cp'] },
  { name: 'Bengaluru MG Road', aliases: ['bengaluru mg road', 'bangalore mg road', 'mg road'] },
  { name: 'Hyderabad Banjara Hills', aliases: ['hyderabad banjara hills', 'banjara'] },
  { name: 'Chennai T Nagar', aliases: ['chennai t nagar', 't nagar'] },
  { name: 'Pune FC Road', aliases: ['pune fc road', 'fc road'] },
  { name: 'Kolkata Park Street', aliases: ['kolkata park street', 'park street'] },
  { name: 'Ahmedabad CG Road', aliases: ['ahmedabad cg road', 'cg road'] },
  { name: 'Jaipur MI Road', aliases: ['jaipur mi road', 'mi road'] },
] as const;

export const CITY_CATALOG = [
  'Mumbai',
  'Delhi',
  'Bengaluru',
  'Hyderabad',
  'Chennai',
  'Pune',
  'Kolkata',
  'Ahmedabad',
  'Jaipur',
] as const;

export const SEGMENT_ALIASES: Record<string, 'Retail' | 'SME' | 'Corporate'> = {
  retail: 'Retail',
  individual: 'Retail',
  personal: 'Retail',
  consumer: 'Retail',
  household: 'Retail',
  sme: 'SME',
  'small business': 'SME',
  'small and medium': 'SME',
  msme: 'SME',
  'mid market': 'SME',
  corporate: 'Corporate',
  enterprise: 'Corporate',
  company: 'Corporate',
  institutional: 'Corporate',
};

export const SUGGESTED_QUESTIONS = [
  'Show monthly onboarding applications by customer segment.',
  'Which branches have the highest rejection rate?',
  'Compare retail and SME onboarding volumes.',
  'Show the top five customers by transaction value.',
  'What is the approval rate by customer segment?',
  'Show monthly transaction volume.',
  'Show quarterly transaction volume.',
  'What is the average transaction value by segment?',
  'Which branches have the highest approval rate?',
  'Show customer counts by status.',
];

const TYPO_VOCABULARY = [
  'offices',
  'office',
  'branches',
  'branch',
  'locations',
  'location',
  'rejection',
  'rejected',
  'segment',
  'segments',
  'customers',
  'customer',
  'clients',
  'client',
  'transactions',
  'transaction',
  'onboarding',
  'applications',
  'application',
  'approval',
  'approved',
  'monthly',
  'quarterly',
  'yearly',
  'average',
  'highest',
  'retail',
  'details',
  'detail',
  'corporate',
  'volume',
  'compare',
  'rejections',
  'rejection',
  'approvals',
  'pending',
  'channel',
  'channels',
  'quarter',
  'percent',
  'status',
  'reason',
  'reasons',
  'trend',
  'channel',
  'channels',
  'transaction',
  'transactions',
  'total',
  'mumbai',
  'delhi',
  'bengaluru',
  'hyderabad',
  'chennai',
  'pune',
  'kolkata',
  'ahmedabad',
  'jaipur',
  'mobile',
  'online',
  'debit',
  'credit',
  'transfer',
  'dormant',
  'closed',
  'active',
  'saturday',
  'sunday',
  'weekend',
  'number',
  'region',
  'show',
  'the',
  'with',
  'status',
];

const STEM_MAP: Record<string, string> = {
  rejections: 'rejection',
  rejected: 'rejected',
  declines: 'decline',
  declined: 'declined',
  approvals: 'approval',
  approved: 'approved',
  applications: 'application',
  customers: 'customer',
  clients: 'client',
  transactions: 'transaction',
  branches: 'branch',
  segments: 'segment',
  offices: 'office',
  locations: 'location',
  reasons: 'reason',
  channels: 'channel',
  volumes: 'volume',
  rates: 'rate',
};

function editDistance(left: string, right: string): number {
  const previous = Array.from({ length: left.length + 1 }, (_, index) => index);
  for (let column = 1; column <= right.length; column += 1) {
    let diagonal = previous[0] ?? 0;
    previous[0] = column;
    for (let row = 1; row <= left.length; row += 1) {
      const current = previous[row] ?? 0;
      const substitution = left[row - 1] === right[column - 1] ? 0 : 1;
      previous[row] = Math.min(
        (previous[row] ?? 0) + 1,
        (previous[row - 1] ?? 0) + 1,
        diagonal + substitution,
      );
      diagonal = current;
    }
  }
  return previous[left.length] ?? right.length;
}

export function stemToken(token: string): string {
  return STEM_MAP[token] ?? token;
}

export function correctTypos(text: string): string {
  return text
    .split(' ')
    .map((token) => {
      const stemmed = stemToken(token);
      if (stemmed !== token) return stemmed;
      if (token.length < 5 || TYPO_VOCABULARY.includes(token) || /^\d+$/.test(token)) {
        return token;
      }
      const maxDistance = 2;
      if (
        /^(january|february|march|april|may|june|july|august|september|october|november|december|sunday|monday|tuesday|wednesday|thursday|friday|saturday|active|dormant|closed|pending|approved|rejected|retail|corporate|count|value|amount|average|total)$/.test(
          token,
        )
      ) {
        return token;
      }
      let best: string | null = null;
      let bestDistance = maxDistance + 1;
      let ties = 0;
      for (const candidate of TYPO_VOCABULARY) {
        if (Math.abs(candidate.length - token.length) > maxDistance) continue;
        const distance = editDistance(token, candidate);
        if (distance < bestDistance) {
          best = candidate;
          bestDistance = distance;
          ties = 1;
        } else if (distance === bestDistance) {
          ties += 1;
        }
      }
      const cityNames = new Set([
        'mumbai',
        'delhi',
        'bengaluru',
        'bangalore',
        'hyderabad',
        'chennai',
        'pune',
        'kolkata',
        'ahmedabad',
        'jaipur',
      ]);
      const allowed = best && cityNames.has(best) ? 2 : token.length >= 7 ? 2 : 1;
      return best && bestDistance <= allowed && ties === 1 ? best : token;
    })
    .join(' ');
}

export function expandSynonyms(text: string): string {
  return correctTypos(text)
    .replace(
      /\baccount openings?\b|\bnew accounts?\b|\bkyc applications?\b/g,
      'onboarding applications',
    )
    .replace(/\bkyc\b/g, 'kyc')
    .replace(/\bclients?\b/g, 'customers')
    .replace(/\baccounts?\b/g, 'customers')
    .replace(/\bspend(?:ing)?\b/g, 'transaction value')
    .replace(/\bpayments?\b|\btxns?\b/g, 'transactions')
    .replace(/\bdeclined\b|\bturned down\b|\brefused\b|\bdenials?\b/g, 'rejected')
    .replace(/\bacceptance\b/g, 'approval')
    .replace(/\bbiggest\b|\blargest\b|\bleading\b|\bhighest value\b/g, 'top')
    .replace(/\boffices?\b|\blocations?\b/g, 'branches')
    .replace(/\bversus\b/g, 'vs')
    .replace(/\bsmes\b/g, 'sme')
    .replace(/\bhouseholds?\b|\bconsumers?\b/g, 'retail')
    .replace(/\bmid[- ]market\b|\bmedium enterprises?\b/g, 'sme')
    .replace(/\binstitutionals?\b/g, 'corporate')
    .replace(/\bmonth[- ]over[- ]month\b|\bmom\b|\bmonthwise\b/g, 'monthly')
    .replace(/\bquarter[- ]over[- ]quarter\b|\bqoq\b/g, 'quarterly')
    .replace(/\byear[- ]over[- ]year\b|\byoy\b|\bannual(?:ly)?\b/g, 'yearly')
    .replace(/\bconversion rate\b/g, 'approval rate')
    .replace(/\bdrop[- ]?offs?\b|\bturn[- ]?downs?\b/g, 'rejection')
    .replace(/\bhow many were turned down\b/g, 'how many were rejected')
    .replace(/\binflows?\b|\boutflows?\b/g, 'transaction value')
    .replace(/\bportfolio\b/g, 'customers')
    .replace(/\bhydrabad\b/g, 'hyderabad')
    .replace(/\bbanglore\b/g, 'bangalore')
    .replace(/\bbrach\b/g, 'branch')
    .replace(/\btransaktons?\b/g, 'transactions')
    .replace(/\bavrage\b/g, 'average')
    .replace(/\bthrouogh\b/g, 'through')
    .replace(/\bshwo\b|\bshw\b/g, 'show')
    .replace(/\bteh\b/g, 'the')
    .replace(/\bnuber\b/g, 'number')
    .replace(/\breigon\b/g, 'region')
    .replace(/\bclsed\b/g, 'closed')
    .replace(/\btotla\b/g, 'total')
    .replace(/\btransactoin\b/g, 'transaction')
    .replace(/\bchannle\b/g, 'channel')
    .replace(/\bwhch\b/g, 'which')
    .replace(/\bbrnch\b/g, 'branch')
    .replace(/\bqtr\b/g, 'quarter');
}
