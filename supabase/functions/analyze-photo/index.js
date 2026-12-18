import { createClient } from 'jsr:@supabase/supabase-js@2';
import { normalizeAnalysis } from './analysis.js';
import { PROMPT } from './prompt.js';

const MODEL = Deno.env.get('GEMINI_MODEL') || 'gemini-3.5-flash-lite';
const MAX_IMAGE_SIZE = 10 * 1024 * 1024;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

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
