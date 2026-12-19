export interface NewsEdition {
  gl: string;
  hl: string;
  ceid: string;
}

const EDITIONS: Array<{ names: string[]; gl: string; hl: string; ceid: string }> = [
  { names: ['united states', 'usa', 'u s a', 'u s', 'us', 'america'], gl: 'US', hl: 'en-US', ceid: 'US:en' },
  { names: ['canada'], gl: 'CA', hl: 'en-CA', ceid: 'CA:en' },
  { names: ['united kingdom', 'uk', 'u k', 'england', 'scotland', 'wales', 'britain'], gl: 'GB', hl: 'en-GB', ceid: 'GB:en' },
  { names: ['australia'], gl: 'AU', hl: 'en-AU', ceid: 'AU:en' },
  { names: ['new zealand'], gl: 'NZ', hl: 'en-NZ', ceid: 'NZ:en' },
  { names: ['ireland'], gl: 'IE', hl: 'en-IE', ceid: 'IE:en' },
  { names: ['india'], gl: 'IN', hl: 'en-IN', ceid: 'IN:en' },
  { names: ['philippines'], gl: 'PH', hl: 'en-PH', ceid: 'PH:en' },
  { names: ['nigeria'], gl: 'NG', hl: 'en-NG', ceid: 'NG:en' },
  { names: ['south africa'], gl: 'ZA', hl: 'en-ZA', ceid: 'ZA:en' },
  { names: ['kenya'], gl: 'KE', hl: 'en-KE', ceid: 'KE:en' },
  { names: ['pakistan'], gl: 'PK', hl: 'en-PK', ceid: 'PK:en' },
  { names: ['malaysia'], gl: 'MY', hl: 'en-MY', ceid: 'MY:en' },
  { names: ['singapore'], gl: 'SG', hl: 'en-SG', ceid: 'SG:en' },
  { names: ['mexico', 'méxico'], gl: 'MX', hl: 'es-419', ceid: 'MX:es-419' },
  { names: ['argentina'], gl: 'AR', hl: 'es-419', ceid: 'AR:es-419' },
  { names: ['colombia'], gl: 'CO', hl: 'es-419', ceid: 'CO:es-419' },
  { names: ['chile'], gl: 'CL', hl: 'es-419', ceid: 'CL:es-419' },
  { names: ['peru', 'perú'], gl: 'PE', hl: 'es-419', ceid: 'PE:es-419' },
  { names: ['spain', 'españa'], gl: 'ES', hl: 'es', ceid: 'ES:es' },
  { names: ['france'], gl: 'FR', hl: 'fr', ceid: 'FR:fr' },
  { names: ['germany', 'deutschland'], gl: 'DE', hl: 'de', ceid: 'DE:de' },
  { names: ['italy', 'italia'], gl: 'IT', hl: 'it', ceid: 'IT:it' },
  { names: ['brazil', 'brasil'], gl: 'BR', hl: 'pt-419', ceid: 'BR:pt-419' },
  { names: ['portugal'], gl: 'PT', hl: 'pt-150', ceid: 'PT:pt-150' },
];

const DEFAULT_EDITION: NewsEdition = { gl: 'US', hl: 'en-US', ceid: 'US:en' };

export function resolveNewsEdition(market: string): NewsEdition {
  const padded = ` ${String(market || '')
    .toLowerCase()
    .replace(/[^\p{L}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()} `;
  for (const edition of EDITIONS) {
    if (edition.names.some((name) => padded.includes(` ${name} `))) {
      return { gl: edition.gl, hl: edition.hl, ceid: edition.ceid };
    }
  }
  return DEFAULT_EDITION;
}
