import { createHash } from 'node:crypto';
import sharp from 'sharp';

export async function photoSignal(buffer: Buffer) {
  const image = sharp(buffer, { limitInputPixels: 25000000 });
  const { width, height } = await image.metadata();
  const pixels = await image
    .resize(9, 8, { fit: 'fill' })
    .removeAlpha()
    .greyscale()
    .raw()
    .toBuffer();
  let bits = '';
  for (let i = 0; i < pixels.length; i++)
    if (i % 9 !== 8) bits += pixels[i] > pixels[i + 1] ? '1' : '0';
  return {
    exact: createHash('sha256').update(buffer).digest('hex'),
    bits,
    blank: Math.max(...pixels) - Math.min(...pixels) < 10,
    small: Math.min(width, height) < 240,
  };
}
type Signal = Awaited<ReturnType<typeof photoSignal>>;
export function similarImage(a: Signal, b: Signal) {
  if (a.exact && a.exact === b.exact) return true;
  if (a.blank || b.blank || a.bits?.length !== 64 || b.bits?.length !== 64)
    return false;
  const ones = a.bits.split('1').length - 1;
  return (
    ones > 6 &&
    ones < 58 &&
    [...a.bits].filter((v, i) => v !== b.bits[i]).length <= 5
  );
}
export const defaults = {
  threshold: 30,
  urgent: 80,
  keywords: ['fake passport', 'stolen credit card', 'counterfeit currency'],
  weights: {
    photo: 30,
    duplicate: 20,
    keyword: 40,
    price: 25,
    scam: 30,
    spam: 15,
    quality: 10,
    burst: 15,
    repeat: 20,
  },
};
export type Rules = typeof defaults;
export function normalize(value: unknown) {
  return (
    typeof value === 'string' || typeof value === 'number' ? String(value) : ''
  )
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u200b-\u200f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
function words(t: string) {
  return new Set(normalize(t).split(' ').filter(Boolean));
}
export function overlap(a: string, b: string) {
  const x = words(a),
    y = words(b);
  const n = [...x].filter((k) => y.has(k)).length;
  return n / Math.max(1, x.size + y.size - n);
}
export type Item = {
  id: string;
  title: string;
  categoryId: string;
  price: unknown;
  currency: string;
  attributes: unknown;
  location: string;
  sellerId: string;
};
function fields(item: Item) {
  return Object.entries((item.attributes ?? {}) as Record<string, unknown>)
    .filter(([, v]) => typeof v === 'string' || typeof v === 'number')
    .map(([k, v]) => [normalize(k), normalize(v)] as const)
    .filter(([, v]) => v);
}
export function similarity(a: Item, b: Item) {
  const props = new Map(fields(b));
  const matches = fields(a).filter(([k, v]) => props.get(k) === v).length;
  const ratio =
    a.currency === b.currency
      ? Math.min(Number(a.price), Number(b.price)) /
        Math.max(1, Number(a.price), Number(b.price))
      : 0;
  return (
    (a.categoryId === b.categoryId ? 5 : 0) +
    overlap(a.title, b.title) * 5 +
    Math.min(4, matches) +
    ratio * 2 +
    (normalize(a.location) === normalize(b.location) ? 1 : 0)
  );
}
export function estimate(target: Item, rows: Item[]) {
  const mileage = Number(new Map(fields(target)).get('mileage'));
  const identity = fields(target).filter(([k]) =>
    /^(make|brand|model|year|condition|type|bedrooms|property type)$/.test(k),
  );
  const candidates = rows.filter((row) => {
    if (
      row.id === target.id ||
      row.sellerId === target.sellerId ||
      row.categoryId !== target.categoryId ||
      row.currency !== target.currency ||
      Number(row.price) <= 0
    )
      return false;
    const props = new Map(fields(row));
    if (
      Number.isFinite(mileage) &&
      (!props.has('mileage') ||
        Math.abs(Number(props.get('mileage')) - mileage) >
          Math.max(20000, mileage * 0.3))
    )
      return false;
    return (
      identity.every(([k, v]) => props.get(k) === v) &&
      (identity.some(([k]) => k === 'model') ||
        overlap(target.title, row.title) >= 0.25)
    );
  });
  const local = candidates.filter(
    (r) => normalize(r.location) === normalize(target.location),
  );
  const pool =
    local.length >= 8 && new Set(local.map((r) => r.sellerId)).size >= 4
      ? local
      : candidates;
  if (pool.length < 8) return null;
  const prices = pool.map((r) => Number(r.price)).sort((a, b) => a - b);
  function quantile(p: number[], q: number) {
    const index = (p.length - 1) * q,
      lo = Math.floor(index);
    return p[lo] + (index - lo) * (p[Math.ceil(index)] - p[lo]);
  }
  const l = quantile(prices, 0.25),
    h = quantile(prices, 0.75),
    margin = 1.5 * (h - l);
  const clean = pool.filter(
    (r) => Number(r.price) >= l - margin && Number(r.price) <= h + margin,
  );
  if (
    clean.length < 8 ||
    new Set(clean.map((r) => r.sellerId)).size < 4 ||
    h > l * 3
  )
    return null;
  const sorted = clean.map((r) => Number(r.price)).sort((a, b) => a - b);
  return {
    count: sorted.length,
    low: quantile(sorted, 0.25),
    median: quantile(sorted, 0.5),
    high: quantile(sorted, 0.75),
    currency: target.currency,
    local: pool === local,
  };
}
export type ReviewItem = Item & {
  description: string;
  images: { url: string; mediaAsset: { metadata: unknown } | null }[];
};
function signal(image: ReviewItem['images'][number]) {
  return (image.mediaAsset?.metadata as { signal?: Signal } | null)?.signal;
}
export type ComparisonItem = Pick<
  ReviewItem,
  | 'id'
  | 'title'
  | 'description'
  | 'price'
  | 'categoryId'
  | 'sellerId'
  | 'images'
>;
export function duplicateEvidence(item: ComparisonItem, other: ComparisonItem) {
  if (item.id === other.id) return null;
  const sameCategory = item.categoryId === other.categoryId;
  let matched: { photo: string; original: string; kind: string } | undefined;
  for (const a of item.images) {
    for (const b of other.images) {
      const x = signal(a),
        y = signal(b);
      const exact =
        (!!a.url && a.url === b.url) || !!(x?.exact && x.exact === y?.exact);
      if (exact || (x && y && similarImage(x, y))) {
        matched = {
          photo: a.url,
          original: b.url,
          kind: exact ? 'Exact photo' : 'Visually similar photo',
        };
        break;
      }
    }
    if (matched) break;
  }
  if (!sameCategory && !matched) return null;
  const title = overlap(item.title, other.title);
  const description = overlap(item.description, other.description);
  const text =
    sameCategory &&
    ((normalize(item.description).length >= 40 && description >= 0.84) ||
      (title >= 0.85 &&
        description >= 0.65 &&
        Number(item.price) === Number(other.price)) ||
      (title === 1 &&
        normalize(item.title).length >= 24 &&
        description >= 0.5));
  if (!text && !matched) return null;
  return {
    text,
    titlePercent: Math.round(title * 100),
    descriptionPercent: Math.round(description * 100),
    ...matched,
  };
}

export function assess(
  item: ReviewItem,
  others: Pick<
    ReviewItem,
    | 'id'
    | 'sellerId'
    | 'title'
    | 'description'
    | 'categoryId'
    | 'price'
    | 'images'
  >[],
  rules: Rules,
  market: ReturnType<typeof estimate>,
  burst: number,
  prior: number,
) {
  const flags: {
    key: keyof Rules['weights'];
    points: number;
    reason: string;
    match?: string;
    photo?: string;
    original?: string;
  }[] = [];
  function add(
    key: keyof Rules['weights'],
    reason: string,
    match?: string,
    photo?: string,
    original?: string,
  ) {
    if (rules.weights[key] > 0 && !flags.some((f) => f.key === key))
      flags.push({
        key,
        reason,
        points: rules.weights[key],
        match,
        photo,
        original,
      });
  }
  const raw = item.title + ' ' + item.description,
    text = normalize(raw);
  const compact = text.replace(/ /g, '');
  const term = rules.keywords.find(
    (k) =>
      (normalize(k) && (' ' + text + ' ').includes(' ' + normalize(k) + ' ')) ||
      (normalize(k).length >= 6 &&
        compact.includes(normalize(k).replace(/ /g, ''))),
  );
  if (term) add('keyword', 'Restricted phrase · ' + term);
  if (
    /(?:send|pay|transfer|wire)\s+(?:an? |the )?(?:deposit|advance|upfront|before|first)|(?:payment|pay|deposit).{0,35}(?:https?:\/\/|www\.)|(?:share|send).{0,18}(?:otp|verification code)/i.test(
      raw,
    )
  )
    add('scam', 'Advance payment, payment link or verification code request');
  const letters = raw.replace(/[^a-z]/gi, '');
  if (
    /(\b\w{3,}\b)(?: \1){3,}/i.test(text) ||
    /(.)\1{9}/u.test(raw) ||
    (letters.length > 35 &&
      letters.replace(/[^A-Z]/g, '').length > letters.length * 0.85) ||
    (raw.match(/https?:\/\//gi)?.length ?? 0) > 2
  )
    add('spam', 'Repeated text, excessive capitals or link spam');
  if (item.images.some((i) => signal(i)?.small || signal(i)?.blank))
    add('quality', 'Very small or nearly uniform image');
  if (
    market &&
    (Number(item.price) < market.median * 0.45 ||
      Number(item.price) > market.median * 2.5)
  )
    add(
      'price',
      'Outside typical asking prices · median ' +
        market.currency +
        ' ' +
        market.median.toFixed(2),
    );
  if (burst >= 5) add('burst', 'At least five submissions in an hour');
  if (prior >= 2) add('repeat', 'Multiple recent confirmed policy violations');
  for (const other of others) {
    const evidence = duplicateEvidence(item, other);
    if (!evidence) continue;
    if (evidence.text)
      add(
        'duplicate',
        'Similar title or description · ' + other.title,
        other.id,
      );
    if (evidence.photo)
      add(
        'photo',
        item.sellerId === other.sellerId
          ? 'Reused photo · same seller'
          : 'Reused photo · different seller',
        other.id,
        evidence.photo,
        evidence.original,
      );
  }
  const score = Math.min(
    100,
    flags.reduce((sum, f) => sum + f.points, 0),
  );
  return {
    flags,
    score,
    level:
      score >= rules.urgent
        ? 'Urgent'
        : score >= rules.threshold
          ? 'Flagged'
          : 'Standard',
  };
}
