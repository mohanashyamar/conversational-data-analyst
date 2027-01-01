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
  sme: 'SME',
  'small business': 'SME',
  'small and medium': 'SME',
  msme: 'SME',
  corporate: 'Corporate',
  enterprise: 'Corporate',
  company: 'Corporate',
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

export function expandSynonyms(text: string): string {
  return text
    .replace(
      /\baccount openings?\b|\bnew accounts?\b|\bkyc applications?\b|\bkyc\b/g,
      'onboarding applications',
    )
    .replace(/\bclients?\b/g, 'customers')
    .replace(/\baccounts?\b/g, 'customers')
    .replace(/\bspend(?:ing)?\b/g, 'transaction value')
    .replace(/\bpayments?\b|\btxns?\b/g, 'transactions')
    .replace(/\bdeclined\b|\bturned down\b|\brefused\b|\bdenials?\b/g, 'rejected')
    .replace(/\bacceptance\b/g, 'approval')
    .replace(/\bbiggest\b|\blargest\b|\bleading\b|\bhighest value\b/g, 'top')
    .replace(/\boffices?\b|\blocations?\b/g, 'branches')
    .replace(/\bversus\b/g, 'vs')
    .replace(/\bsmes\b/g, 'sme');
}
