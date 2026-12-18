import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeAnalysis } from '../supabase/functions/analyze-photo/analysis.js';
import { PROMPT } from '../supabase/functions/analyze-photo/prompt.js';

const MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const API = 'https://generativelanguage.googleapis.com/v1beta/models';

if (!process.env.GEMINI_API_KEY && existsSync('.env')) {
  for (const line of readFileSync('.env', 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match && process.env[match[1]] === undefined) {
      process.env[match[1]] = match[2].trim().replace(/^["']|["']$/g, '');
    }
  }
}

if (!process.env.GEMINI_API_KEY) {
  console.error('GEMINI_API_KEY is missing. Add it to the ignored local .env or set it in your shell.');
  process.exit(1);
}

const folder = process.argv[2] || './spike-photos';
if (!existsSync(folder)) {
  console.error(`Photo folder "${folder}" does not exist. Add around 20 real waste photos and try again.`);
  process.exit(1);
}

const files = readdirSync(folder)
  .filter((file) => /\.(jpe?g|png|webp)$/i.test(file))
  .sort();

if (files.length === 0) {
  console.error(`No JPEG, PNG, or WebP images found in "${folder}".`);
  process.exit(1);
}

function mimeFor(file) {
  if (/\.png$/i.test(file)) return 'image/png';
  if (/\.webp$/i.test(file)) return 'image/webp';
  return 'image/jpeg';
}

function parseResponse(text) {
  const cleaned = String(text || '')
    .trim()
    .replace(/^```[a-z]*\s*/i, '')
    .replace(/```\s*$/, '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  return JSON.parse(cleaned.slice(start, end + 1));
}

console.log(`AI spike: ${files.length} photos -> ${MODEL}\n`);

const results = [];
for (const file of files) {
  const imagePath = join(folder, file);
  if (statSync(imagePath).size > 8 * 1024 * 1024) {
    console.log(`SKIP  ${file}  (>8 MB; compress before testing)`);
    results.push({ file, usable: false, skipped: true });
    continue;
  }

  const imageData = readFileSync(imagePath).toString('base64');
  let output = null;
  let normalizedOutput = null;
  let errorMessage = null;

  for (let attempt = 1; attempt <= 2 && !output; attempt += 1) {
    try {
      const response = await fetch(
        `${API}/${MODEL}:generateContent?key=${process.env.GEMINI_API_KEY}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{
              parts: [
                { text: PROMPT },
                { inline_data: { mime_type: mimeFor(file), data: imageData } },
              ],
            }],
            generationConfig: {
              temperature: 0.2,
              maxOutputTokens: 800,
              responseMimeType: 'application/json',
            },
          }),
        },
      );

      if ([429, 503].includes(response.status) && attempt === 1) {
        console.log(`      HTTP ${response.status}; waiting 20 seconds before retrying.`);
        await new Promise((resolve) => setTimeout(resolve, 20_000));
        continue;
      }
      if (!response.ok) {
        errorMessage = `HTTP ${response.status}: ${(await response.text()).slice(0, 200)}`;
        break;
      }

      const responseJson = await response.json();
      const text = responseJson?.candidates?.[0]?.content?.parts
        ?.find((part) => typeof part.text === 'string')?.text;
      output = parseResponse(text);
      if (!output) errorMessage = 'No parseable JSON in response.';
      if (output) normalizedOutput = normalizeAnalysis(output);
    } catch (error) {
      errorMessage = error.message || String(error);
    }
  }

  const usable = Boolean(
    normalizedOutput
    && normalizedOutput.confidence >= 0.5
    && normalizedOutput.composition.length > 0,
  );
  results.push({ file, usable, output, normalizedOutput, error: errorMessage });

  const resultSummary = normalizedOutput
    ? `category=${normalizedOutput.category} bags=${normalizedOutput.volume_rice_bags} confidence=${normalizedOutput.confidence} top=${normalizedOutput.composition?.[0]?.material || '-'} hazards=${(normalizedOutput.hazards || []).join(',') || '-'}`
    : errorMessage || 'Unknown error.';
  console.log(`${usable ? 'PASS' : 'FAIL'}  ${file}  ${resultSummary}`);

  await new Promise((resolve) => setTimeout(resolve, 4_000));
}

const usableCount = results.filter((result) => result.usable).length;
const testedCount = results.filter((result) => !result.skipped).length;
if (testedCount === 0) {
  console.error('\nNo photos under 8 MB were tested; the gate cannot pass.');
  process.exit(1);
}

const requiredCount = Math.ceil(testedCount * 0.9);
writeFileSync('spike-results.json', JSON.stringify(results, null, 2));
console.log('\nFull details saved to spike-results.json');
console.log(`GATE: ${usableCount}/${testedCount} usable (need ${requiredCount}/${testedCount})`);

if (usableCount >= requiredCount) {
  console.log('Gate PASSED; the prompt met the 90% usability target.');
} else {
  console.error('Gate FAILED; refine the prompt or image set before relying on scan results.');
  process.exitCode = 1;
}
