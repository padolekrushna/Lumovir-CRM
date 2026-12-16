import { isTestRuntime } from './env.js';
import {
  cachePinDirectoryEntry,
  CURATED_PIN_KEYS,
  isSameGeoEntity,
  lookupPinGeo,
  parseDataGovPinGeo,
  parseIndiaPostGeo,
  parseNominatimGeo,
  PIN_DIRECTORY,
  type PinGeoInfo,
} from './store.js';

const DEFAULT_DATA_GOV_RESOURCE_ID = '5c2f62fe-5afa-4119-a499-fec9d604d5bd';
const LEGACY_DATA_GOV_RESOURCE_ID = '6176ee09-3d56-4a3b-8115-21841576b2f6';

export interface ResolvePinOptions {
  fetchImpl?: typeof fetch;
  apiKey?: string;
  resourceId?: string;
  forceRefresh?: boolean;
  bypassTestSkip?: boolean;
  onResolved?: (pin: string, geo: PinGeoInfo) => void;
}

interface PostalLookupResult {
  geo: PinGeoInfo;
  divisionHint?: string;
  hadDistinctBlock: boolean;
}

function getDataGovApiKey(override?: string): string {
  return String(override ?? process.env.DATA_GOV_PINCODE_API_KEY ?? '').trim();
}

function getDataGovResourceIds(override?: string): string[] {
  const primary = String(
    override ?? process.env.DATA_GOV_PINCODE_RESOURCE_ID ?? DEFAULT_DATA_GOV_RESOURCE_ID
  ).trim();
  return Array.from(
    new Set([primary || DEFAULT_DATA_GOV_RESOURCE_ID, LEGACY_DATA_GOV_RESOURCE_ID].filter(Boolean))
  );
}

export function isPinCacheEntrySuspect(
  pin: string,
  entry?: Omit<PinGeoInfo, 'pin_code'> | null
): boolean {
  if (!entry) return true;
  if (!entry.city || !entry.taluka || !entry.district || !entry.state) return true;
  if (CURATED_PIN_KEYS.has(pin)) return false;

  const src = String(entry.source || '').toLowerCase();
  const alreadyVerified = src.includes('nominatim') || src.includes('data.gov.in');
  if (!alreadyVerified && isSameGeoEntity(entry.taluka, entry.district)) {
    return true;
  }
  return false;
}

function needsTalukaDisambiguation(
  geo: PinGeoInfo,
  divisionHint?: string,
  hadDistinctBlock?: boolean
): boolean {
  if (!geo.taluka) return true;
  if (isSameGeoEntity(geo.taluka, geo.district)) return true;
  if (divisionHint && isSameGeoEntity(geo.taluka, divisionHint)) return true;
  if (hadDistinctBlock === false) return true;
  return false;
}

export function mergePinGeoWithNominatim(
  base: PinGeoInfo,
  nom: PinGeoInfo | null,
  divisionHint?: string
): PinGeoInfo {
  if (!nom) return base;
  if (base.state && nom.state && !isSameGeoEntity(base.state, nom.state)) {
    return base;
  }
  if (!nom.taluka) {
    return {
      ...base,
      source: base.source ? `${base.source}+nominatim` : 'nominatim',
    };
  }

  const baseIsDistrictFallback = isSameGeoEntity(base.taluka, base.district);
  const baseIsDivisionFallback = Boolean(divisionHint && isSameGeoEntity(base.taluka, divisionHint));
  const shouldUseNomTaluka = !base.taluka || baseIsDistrictFallback || baseIsDivisionFallback;

  const nextTaluka = shouldUseNomTaluka ? nom.taluka : base.taluka || nom.taluka;
  const rawOptions = [
    nextTaluka,
    ...(base.taluka_options || []).filter((opt) => {
      if (!opt) return false;
      if (isSameGeoEntity(opt, nextTaluka)) return false;
      if (baseIsDistrictFallback && isSameGeoEntity(opt, base.district) && !isSameGeoEntity(nextTaluka, base.district)) {
        return false;
      }
      if (baseIsDivisionFallback && divisionHint && isSameGeoEntity(opt, divisionHint) && !isSameGeoEntity(nextTaluka, divisionHint)) {
        return false;
      }
      return true;
    }),
  ].filter(Boolean);

  const talukaOptions = Array.from(new Set(rawOptions));
  const sourceLabel = base.source
    ? base.source.includes('nominatim')
      ? base.source
      : `${base.source}+nominatim`
    : 'nominatim';

  return {
    ...base,
    taluka: nextTaluka,
    taluka_options: talukaOptions,
    district: base.district || nom.district,
    state: base.state || nom.state,
    city: base.city || nom.city,
    village: base.village || nom.village || base.city || nom.city,
    source: sourceLabel,
  };
}

export async function fetchFromDataGov(
  pin: string,
  opts: ResolvePinOptions = {}
): Promise<PinGeoInfo | null> {
  const apiKey = getDataGovApiKey(opts.apiKey);
  if (!apiKey || !/^\d{6}$/.test(pin)) return null;
  const doFetch = opts.fetchImpl || fetch;
  const resourceIds = getDataGovResourceIds(opts.resourceId);

  for (const rid of resourceIds) {
    try {
      const url = `https://api.data.gov.in/resource/${encodeURIComponent(rid)}?api-key=${encodeURIComponent(apiKey)}&format=json&filters[pincode]=${encodeURIComponent(pin)}&limit=50`;
      const res = await doFetch(url, { signal: AbortSignal.timeout(3200) });
      if (!res.ok) continue;
      const body = (await res.json()) as any;
      const records = Array.isArray(body?.records) ? body.records : [];
      const parsed = parseDataGovPinGeo(pin, records);
      if (parsed) return parsed;
    } catch {
      // Fall through cleanly to mirror resource or Postal Pincode API
    }
  }
  return null;
}

export async function fetchFromPostalPinCodeIn(
  pin: string,
  opts: ResolvePinOptions = {}
): Promise<PostalLookupResult | null> {
  if (!/^\d{6}$/.test(pin)) return null;
  const doFetch = opts.fetchImpl || fetch;
  try {
    const res = await doFetch(`https://api.postalpincode.in/pincode/${encodeURIComponent(pin)}`, {
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as any[];
    const poList = body?.[0]?.Status === 'Success' ? body?.[0]?.PostOffice : null;
    if (!Array.isArray(poList)) return null;
    const geo = parseIndiaPostGeo(pin, poList);
    if (!geo) return null;

    const divisions = poList
      .map((po) => String(po?.Division || '').trim())
      .filter(Boolean);
    const divisionHint = divisions[0] || undefined;
    const hadDistinctBlock = poList.some((po) => {
      const blk = String(po?.Taluk || po?.taluk || po?.SubDistrict || po?.Block || '').trim();
      if (!blk || /^(na|n\/a|null|undefined|-)$/i.test(blk)) return false;
      const dist = String(po?.District || '').trim();
      const div = String(po?.Division || '').trim();
      return !isSameGeoEntity(blk, dist) && !isSameGeoEntity(blk, div);
    });

    return { geo, divisionHint, hadDistinctBlock };
  } catch {
    return null;
  }
}

export async function fetchFromNominatim(
  pin: string,
  opts: ResolvePinOptions = {}
): Promise<PinGeoInfo | null> {
  if (!/^\d{6}$/.test(pin)) return null;
  const doFetch = opts.fetchImpl || fetch;
  try {
    const url = `https://nominatim.openstreetmap.org/search?postalcode=${encodeURIComponent(pin)}&country=India&format=json&addressdetails=1`;
    const res = await doFetch(url, {
      headers: {
        'User-Agent': 'LumovirCRM/1.0 (https://lumovir.com; contact@lumovir.com)',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as any[];
    return parseNominatimGeo(pin, body);
  } catch {
    return null;
  }
}

export async function resolveIndianPincode(
  rawPin: unknown,
  opts: ResolvePinOptions = {}
): Promise<PinGeoInfo | null> {
  const pin = String(rawPin || '').trim();
  if (!/^\d{6}$/.test(pin)) return null;

  const exactCached = PIN_DIRECTORY[pin];
  const cachedHasVillages = Boolean(exactCached?.villages && exactCached.villages.length > 0);
  const cacheCompleteAndTrusted = Boolean(
    exactCached &&
      !isPinCacheEntrySuspect(pin, exactCached) &&
      (CURATED_PIN_KEYS.has(pin) || cachedHasVillages)
  );

  if (cacheCompleteAndTrusted && !opts.forceRefresh) {
    return lookupPinGeo(pin);
  }

  if (!isTestRuntime() || opts.bypassTestSkip) {
    let resolved: PinGeoInfo | null = null;
    const dataGovGeo = await fetchFromDataGov(pin, opts);

    if (dataGovGeo) {
      if (needsTalukaDisambiguation(dataGovGeo)) {
        const nomGeo = await fetchFromNominatim(pin, opts);
        resolved = mergePinGeoWithNominatim(dataGovGeo, nomGeo);
      } else {
        resolved = dataGovGeo;
      }
    } else {
      const postal = await fetchFromPostalPinCodeIn(pin, opts);
      if (postal) {
        if (needsTalukaDisambiguation(postal.geo, postal.divisionHint, postal.hadDistinctBlock)) {
          const nomGeo = await fetchFromNominatim(pin, opts);
          resolved = mergePinGeoWithNominatim(postal.geo, nomGeo, postal.divisionHint);
        } else {
          resolved = postal.geo;
        }
      } else {
        resolved = await fetchFromNominatim(pin, opts);
      }
    }

    if (resolved) {
      cachePinDirectoryEntry(pin, resolved);
      if (opts.onResolved) opts.onResolved(pin, resolved);
      return lookupPinGeo(pin) || resolved;
    }
  }

  return lookupPinGeo(pin);
}

export async function resolveManyIndianPincodes(
  rawPins: Array<string | null | undefined>,
  opts: ResolvePinOptions = {}
): Promise<void> {
  const unique = Array.from(
    new Set(
      rawPins
        .map((p) => String(p || '').trim())
        .filter((p) => /^\d{6}$/.test(p))
    )
  ).slice(0, 25);

  if (!unique.length) return;
  for (const pin of unique) {
    try {
      await resolveIndianPincode(pin, opts);
    } catch {
      // Best-effort batch enrichment
    }
  }
}
