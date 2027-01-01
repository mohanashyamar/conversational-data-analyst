import { answerQuestion, clearAnswerCache } from '../pipeline/answerQuestion.js';
import { listConfiguredModels } from '../nlu/registry.js';
import { writeQualifications, type QualificationResult } from '../nlu/qualification.js';

const GOLDEN = [
  'How many customers are there?',
  'Which branches have the highest rejection rate?',
  'What is the approval rate by customer segment?',
  'Show monthly onboarding applications by customer segment.',
  'Compare retail and SME onboarding volumes.',
  'Show the top five customers by transaction value.',
  'List branches in Mumbai.',
  'How many applications were rejected because of incomplete KYC in 2026?',
  'What is the total value of debit transactions in November 2026?',
  'How many customers are booked at branches in Ahmedabad?',
  'Show the 3 customers with the highest average transaction value in the first quarter of 2026.',
  'How many corporate customers are active in Pune, and what percentage of all Pune customers is that?',
];

async function main(): Promise<void> {
  if (process.env.RUN_QUALIFY !== '1') {
    console.log('Qualification is opt-in. Set RUN_QUALIFY=1 and provider keys to run it.');
    return;
  }
  const requested = process.env.QUALIFY_MODEL;
  const models = listConfiguredModels().filter((model) =>
    requested ? `${model.provider}:${model.model}` === requested : true,
  );
  const previous = (await import('../nlu/qualification.js')).readQualifications();
  const results: QualificationResult[] = previous.filter(
    (item) =>
      !models.some((model) => model.provider === item.provider && model.model === item.model),
  );
  for (const model of models) {
    process.env.AI_PROVIDERS = model.provider;
    let passed = 0;
    for (const question of GOLDEN) {
      clearAnswerCache();
      const { answer } = await answerQuestion(question);
      const text = answer.answerText;
      if (answer.status === 'answered' && !/\b[XxNn]\b|<n>/i.test(text)) passed += 1;
      await new Promise((resolve) => setTimeout(resolve, 1200));
    }
    results.push({
      provider: model.provider,
      model: model.model,
      passed,
      total: GOLDEN.length,
      qualified: passed >= 10,
      checkedAt: new Date().toISOString(),
    });
  }
  writeQualifications(results);
  console.log(JSON.stringify(results, null, 2));
}

void main();
