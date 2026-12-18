import { createClient } from 'jsr:@supabase/supabase-js@2';

const MODEL = Deno.env.get('GEMINI_MODEL') || 'gemini-2.5-flash';
const MAX_IMAGE_SIZE = 10 * 1024 * 1024;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const PROMPT = `You are the waste analyst for CleanLoop, a community waste-management app in Lagos, Nigeria.
Analyze one photo of household or street waste. Return ONLY a JSON object with this exact shape:
{
  "category": "household_mixed",
  "composition": [{ "material": "organic_food", "percent": 60 }],
  "volume_rice_bags": 2,
  "confidence": 0.85,
  "hazards": ["rodent_risk"],
  "safety_notes": "A short, plain-English safety note.",
  "summary": "A short description of the visible waste.",
  "recommended_actions": ["pool_pickup"]
}

Categories: household_mixed, organic, recyclables, construction, electronic, hazardous.
Materials: organic_food, organic_garden, plastic_bottles, plastic_bags, paper_cardboard, metal, glass, textile, electronic, construction_rubble, sanitary, other.
Hazards: rodent_risk, drain_blockage_risk, fire_risk, sharp_objects, chemical_hazard, none.
Actions: pool_pickup, recycler_match, compost_guide, report_authority.
Estimate visible materials by volume; percentages must sum to 100. One rice bag is about 40 litres.
Only describe what is visible. If the photo is unclear, too dark, or does not show waste, return confidence below 0.5, an empty composition, hazards ["none"], no actions, and explain why in summary.`;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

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

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

function clampNumber(value, min, max) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : null;
}

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

function normalizeComposition(items) {
  if (!Array.isArray(items)) throw new Error('Analysis composition must be an array.');

  const totals = new Map();
  for (const item of items) {
    if (!item || !MATERIALS.has(item.material)) continue;
    const percent = clampNumber(item.percent, 0, 100);
    if (percent > 0) totals.set(item.material, (totals.get(item.material) || 0) + percent);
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

function normalizeAnalysis(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('The analysis provider returned invalid JSON.');
  }

  const confidence = clampNumber(raw.confidence, 0, 1);
  if (confidence === null) throw new Error('The analysis provider returned an invalid confidence score.');
  if (!CATEGORIES.has(raw.category)) throw new Error('The analysis provider returned an invalid category.');

  const composition = normalizeComposition(raw.composition);
  if (!composition.length && confidence >= 0.5) {
    throw new Error('The analysis provider returned no material estimates for a confident result.');
  }

  const inputHazards = Array.isArray(raw.hazards) ? raw.hazards.filter((value) => HAZARDS.has(value)) : [];
  const hazards = inputHazards.includes('none')
    ? ['none']
    : [...new Set(inputHazards)];
  const recommendedActions = Array.isArray(raw.recommended_actions)
    ? [...new Set(raw.recommended_actions.filter((value) => ACTIONS.has(value)))]
    : [];
  const volume = clampNumber(raw.volume_rice_bags, 0, 999);

  if (volume === null) throw new Error('The analysis provider returned an invalid volume estimate.');

  return {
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

async function removeUploadedPhoto(admin, photoPath) {
  const { error } = await admin.storage.from('photos').remove([photoPath]);
  if (error) console.error('Unable to remove the unprocessed photo:', error.message);
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (request.method !== 'POST') return jsonResponse({ ok: false, error: 'Method not allowed.' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const geminiApiKey = Deno.env.get('GEMINI_API_KEY');
  if (!supabaseUrl || !serviceRoleKey) {
    console.error('Required Supabase Edge Function environment is missing.');
    return jsonResponse({ ok: false, error: 'Analysis service is not configured.' }, 500);
  }
  if (!geminiApiKey) {
    return jsonResponse({ ok: false, error: 'Gemini analysis is not configured.' }, 503);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const authorization = request.headers.get('Authorization') || '';
  const tokenMatch = authorization.match(/^Bearer\s+(.+)$/i);
  if (!tokenMatch) return jsonResponse({ ok: false, error: 'Sign in before analyzing a photo.' }, 401);

  const { data: userData, error: authError } = await admin.auth.getUser(tokenMatch[1]);
  if (authError || !userData.user) return jsonResponse({ ok: false, error: 'Your session is invalid. Sign in again.' }, 401);
  const user = userData.user;

  let input;
  try {
    input = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Request body must be valid JSON.' }, 400);
  }

  const { photoPath, lat, lng } = input || {};
  const pathParts = typeof photoPath === 'string' ? photoPath.split('/') : [];
  if (
    pathParts.length !== 2
    || pathParts[0] !== user.id
    || !/^[A-Za-z0-9._-]+$/.test(pathParts[1])
    || pathParts[1].includes('..')
  ) {
    return jsonResponse({ ok: false, error: 'Photo path must point to a file in your own storage folder.' }, 403);
  }

  const adminDownload = await admin.storage.from('photos').download(photoPath);
  if (adminDownload.error || !adminDownload.data) {
    return jsonResponse({ ok: false, error: 'Could not retrieve the uploaded photo.' }, 404);
  }
  const image = adminDownload.data;
  if (!IMAGE_TYPES.has(image.type) || image.size > MAX_IMAGE_SIZE) {
    await removeUploadedPhoto(admin, photoPath);
    return jsonResponse({ ok: false, error: 'Photo must be JPEG, PNG, or WebP and no larger than 10 MB.' }, 415);
  }

  let geminiResponse;
  try {
    geminiResponse = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${geminiApiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{
            parts: [
              { text: PROMPT },
              { inline_data: { mime_type: image.type, data: toBase64(await image.arrayBuffer()) } },
            ],
          }],
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: 900,
            responseMimeType: 'application/json',
          },
        }),
      },
    );
  } catch (error) {
    console.error('Gemini request failed:', error);
    return jsonResponse({ ok: false, error: 'Could not contact the analysis provider.' }, 502);
  }

  if (!geminiResponse.ok) {
    const detail = (await geminiResponse.text()).slice(0, 300);
    console.error(`Gemini returned HTTP ${geminiResponse.status}:`, detail);
    return jsonResponse({ ok: false, error: 'The analysis provider could not process this photo.' }, 502);
  }

  let providerResponse;
  let analysis;
  try {
    providerResponse = await geminiResponse.json();
    const text = providerResponse?.candidates?.[0]?.content?.parts
      ?.find((part) => typeof part.text === 'string')?.text;
    if (!text) throw new Error('The analysis provider returned no text.');
    analysis = normalizeAnalysis(JSON.parse(text));
  } catch (error) {
    console.error('Gemini returned an invalid analysis:', error);
    return jsonResponse({ ok: false, error: 'The analysis provider returned an invalid result. Please try another photo.' }, 502);
  }

  const parsedLat = clampNumber(lat, -90, 90);
  const parsedLng = clampNumber(lng, -180, 180);
  const hash = await crypto.subtle.digest('SHA-256', await image.arrayBuffer());
  const sha256 = [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

  const { data: photo, error: photoError } = await admin
    .from('photos')
    .insert({
      user_id: user.id,
      storage_path: photoPath,
      lat: parsedLat,
      lng: parsedLng,
      sha256,
    })
    .select('id')
    .single();

  if (photoError) {
    console.error('Could not save photo metadata:', photoError);
    return jsonResponse({ ok: false, error: 'Could not save this scan. Please try again.' }, 500);
  }

  const { data: savedAnalysis, error: analysisError } = await admin
    .from('analyses')
    .insert({
      photo_id: photo.id,
      user_id: user.id,
      ...analysis,
      raw: providerResponse,
    })
    .select('id')
    .single();

  if (analysisError) {
    console.error('Could not save photo analysis:', analysisError);
    const { error: rollbackError } = await admin.from('photos').delete().eq('id', photo.id);
    if (rollbackError) console.error('Could not remove incomplete photo metadata:', rollbackError);
    await removeUploadedPhoto(admin, photoPath);
    return jsonResponse({ ok: false, error: 'Could not save this scan. Please try again.' }, 500);
  }

  return jsonResponse({
    ok: true,
    photoId: photo.id,
    analysisId: savedAnalysis.id,
    analysis,
  });
});
