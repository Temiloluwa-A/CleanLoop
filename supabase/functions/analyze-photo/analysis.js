const CATEGORIES = new Set([
  'household_mixed', 'organic', 'recyclables', 'construction', 'electronic', 'hazardous',
]);
const MATERIALS = new Set([
  'organic_food', 'organic_garden', 'plastic_bottles', 'plastic_bags',
  'paper_cardboard', 'metal', 'glass', 'textile', 'electronic',
  'construction_rubble', 'sanitary', 'other',
]);
const HAZARDS = new Set([
  'rodent_risk', 'drain_blockage_risk', 'fire_risk', 'sharp_objects',
  'chemical_hazard', 'none',
]);
const ACTIONS = new Set([
  'pool_pickup', 'recycler_match', 'compost_guide', 'report_authority',
]);

function clampNumber(value, min, max) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : null;
}

function normalizeComposition(items) {
  if (!Array.isArray(items)) throw new Error('Analysis composition must be an array.');

  const totals = new Map();
  for (const item of items) {
    if (!item || !MATERIALS.has(item.material)) continue;
    const percent = clampNumber(item.percent, 0, 100);
    if (percent !== null && percent > 0) {
      totals.set(item.material, (totals.get(item.material) || 0) + percent);
    }
  }

  const sum = [...totals.values()].reduce((total, value) => total + value, 0);
  if (!sum) return [];

  const scaled = [...totals.entries()].map(([material, value]) => {
    const exact = (value / sum) * 100;
    return { material, percent: Math.floor(exact), fraction: exact % 1 };
  });
  let remainder = 100 - scaled.reduce((total, item) => total + item.percent, 0);
  scaled.sort((left, right) => right.fraction - left.fraction);
  for (let index = 0; index < remainder; index += 1) {
    scaled[index % scaled.length].percent += 1;
  }
  return scaled
    .filter((item) => item.percent > 0)
    .map(({ material, percent }) => ({ material, percent }));
}

export function normalizeAnalysis(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('The analysis provider returned invalid JSON.');
  }

  if (typeof raw.is_waste !== 'boolean') {
    throw new Error('The analysis provider returned an invalid waste classification.');
  }

  const confidence = clampNumber(raw.confidence, 0, 1);
  if (confidence === null) throw new Error('The analysis provider returned an invalid confidence score.');
  if (!CATEGORIES.has(raw.category)) throw new Error('The analysis provider returned an invalid category.');

  const composition = normalizeComposition(raw.composition);

  const inputHazards = Array.isArray(raw.hazards) ? raw.hazards.filter((value) => HAZARDS.has(value)) : [];
  const hazards = inputHazards.includes('none')
    ? ['none']
    : [...new Set(inputHazards)];
  const recommendedActions = Array.isArray(raw.recommended_actions)
    ? [...new Set(raw.recommended_actions.filter((value) => ACTIONS.has(value)))]
    : [];
  const volume = clampNumber(raw.volume_rice_bags, 0, 999);

  if (volume === null) throw new Error('The analysis provider returned an invalid volume estimate.');
  if (Number(raw.volume_rice_bags) > 999) {
    throw new Error('The analysis provider returned a volume estimate outside the supported range.');
  }

  return {
    is_waste: raw.is_waste,
    category: raw.category,
    composition,
    volume_rice_bags: Math.round(volume * 100) / 100,
    confidence,
    hazards: hazards.length ? hazards : ['none'],
    summary: typeof raw.summary === 'string' ? raw.summary.trim().slice(0, 200) : '',
    safety_notes: typeof raw.safety_notes === 'string' ? raw.safety_notes.trim().slice(0, 200) : '',
    recommended_actions: recommendedActions,
  };
}
